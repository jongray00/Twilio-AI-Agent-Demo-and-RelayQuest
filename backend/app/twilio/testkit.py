"""Answering machine for AUTOMATED CALL TESTS ONLY (scripts/test_calls.py ai-verify / ai-book).

The scripted caller is the Dev Phone number. Verify SMS to a Twilio number is filtered (error 30038), so
the test sends the code by Verify voice call instead (VERIFY_CHANNEL=call), points the Dev Phone number
at /twilio/testkit/answer for the length of the test, and this route listens to Verify reading the code
out. The heard digits land in a `testkit.heard` event; the test script reads them and makes the
scripted caller speak them to the agent. It proves the real Verify path end to end with no human.

Answers 404 unless LIVE_CONTROLS_ENABLED=1. Every request is signature-checked like any webhook.
"""

import re

from fastapi import APIRouter, Depends, HTTPException, Response
from twilio.twiml.voice_response import Gather, VoiceResponse

from app.db import new_session
from app.services.events import emit
from app.twilio import config
from app.twilio.signature import verify_twilio_signature

router = APIRouter(prefix="/testkit", tags=["twilio-testkit"])
CONVERSATION = "testkit"
CODE_LENGTH = 6  # the Verify service's code_length
_heard: dict[str, str] = {}  # CallSid -> digits so far (Verify reads one digit at a time, with pauses)
_WORDS = {"zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
          "six": "6", "seven": "7", "eight": "8", "nine": "9"}  # fmt: skip


def _require_enabled() -> None:
    if not config.live_controls_enabled():
        raise HTTPException(404, "Not found.")


def digits_in(speech: str) -> str:
    """'Your code is 1 2 3, four five six.' -> '123456'."""
    out = []
    for token in re.findall(r"[a-z]+|\d", speech.lower()):
        if token.isdigit():
            out.append(token)
        elif token in _WORDS:
            out.append(_WORDS[token])
    return "".join(out)


def _listen(r: VoiceResponse) -> None:
    r.append(Gather(input="speech", action="/twilio/testkit/heard", method="POST", speech_timeout="4",
                    timeout=15, speech_model="numbers_and_commands", hints="$OOV_CLASS_DIGIT_SEQUENCE"))


@router.post("/answer")
def answer(p: dict = Depends(verify_twilio_signature)):
    """Verify's voice channel first says "press N to hear your code" (N changes per call, so an
    answering machine does not capture the code). Listen for that, press N, then listen for the code."""
    _require_enabled()
    r = VoiceResponse()
    _listen(r)
    r.hangup()
    return Response(str(r), media_type="application/xml")


@router.post("/heard")
def heard(p: dict = Depends(verify_twilio_signature)):
    _require_enabled()
    call, speech = p.get("CallSid", ""), p.get("SpeechResult", "")
    press = re.search(r"press (\d|[a-z]+)", speech.lower())
    r = VoiceResponse()
    if press:
        digit = digits_in(press.group(1))
        if digit:
            r.play(digits=digit)
        _heard[call] = ""
    else:
        _heard[call] = (_heard.get(call, "") + digits_in(speech))[:CODE_LENGTH]
    code = _heard[call]
    with new_session() as s:
        emit(s, CONVERSATION, "testkit.heard", "testkit", f"Test line heard: {speech[:120]}",
             {"display": code, "count": len(code)})
        s.commit()
    if len(code) < CODE_LENGTH:  # keep listening until the whole code is in
        _listen(r)
    r.hangup()
    return Response(str(r), media_type="application/xml")
