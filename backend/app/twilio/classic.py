"""Path 1 in raw code: the webhook -> TwiML loop, written by hand.

Twilio POSTs form params to these URLs and runs whatever TwiML comes back. Each <Gather action>
is one more round trip to this server. The Studio flow and the Function do the same job
without a server; this is the version where we own every line.
"""

import logging
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from sqlmodel import Session, select
from twilio.twiml.voice_response import Dial, Gather, VoiceResponse

from app.db import get_session, new_session
from app.models import Event, Patient
from app.services.events import emit
from app.twilio import config, crm, sms
from app.twilio.gateway import get_gateway
from app.twilio.signature import verify_twilio_signature

log = logging.getLogger(__name__)
router = APIRouter()

VOICE = "Polly.Joanna-Neural"
MAX_TRIES = 3
XML = "application/xml"
WHY = {
    "urgent": "a care flag is on the account",
    "vip": "a priority account",
    "crm_down": "the account lookup is down",
}


def _twiml(resp: VoiceResponse) -> Response:
    return Response(str(resp), media_type=XML)


def _conv(params: dict) -> str:
    return f"call-{params['CallSid']}" if params.get("CallSid") else "classic"


def _webhook(session: Session, conv: str, path: str, kind: str) -> None:
    emit(session, conv, "ivr.webhook", "ivr", f"POST {path}", {"kind": kind})
    session.commit()


def _routed(session: Session, conv: str, label: str, tier: str, patient_id: int | None) -> None:
    emit(session, conv, "ivr.routed", "ivr", label, {"kind": tier, "patient_id": patient_id})
    session.commit()


@router.post("/classic/voice")
def voice(
    tries: int = Query(0),
    params: dict = Depends(verify_twilio_signature),
    session: Session = Depends(get_session),
):
    """First webhook: ask for the 4-digit account number and send it to /account."""
    conv = _conv(params)
    _webhook(session, conv, "/twilio/classic/voice", "gather")
    resp = VoiceResponse()
    if tries >= MAX_TRIES:
        resp.say("Sorry, we could not find your account. Please call back or ask the front "
                 "desk for help. Goodbye.", voice=VOICE)  # fmt: skip
        resp.hangup()
        return _twiml(resp)
    # Say inside Gather so the first keypress cuts the prompt short.
    gather = Gather(
        input="dtmf", num_digits=4, timeout=6, method="POST",
        action=f"/twilio/classic/account?tries={tries}",
    )  # fmt: skip
    gather.say(
        "Thanks for calling Lakeshore Family Health. This is a demo with synthetic patient data. "
        "Please enter your four digit account number.",
        voice=VOICE,
    )
    resp.append(gather)
    # Only reached when the Gather timed out with no digits.
    resp.say("Sorry, I did not get that.", voice=VOICE)
    resp.redirect(f"/twilio/classic/voice?tries={tries + 1}", method="POST")
    return _twiml(resp)


def _staff(resp: VoiceResponse, conv: str) -> None:
    """Dial the front desk with a whisper; when nobody answers, Twilio runs the Say below."""
    resp.say("One moment, I am connecting you to our care team.", voice=VOICE)
    whisper = f"/twilio/classic/whisper?conv={quote(conv)}"
    dial = Dial(timeout=20, caller_id=config.twilio_phone_number())
    if config.front_desk_client_env() or not config.front_desk_phone():
        dial.client(config.front_desk_client(), url=whisper, method="POST")
    else:
        dial.number(config.front_desk_phone(), url=whisper, method="POST")
    resp.append(dial)
    resp.say("Sorry, nobody is free right now. Please call back shortly. Goodbye.", voice=VOICE)
    resp.hangup()


def _send_link(caller: str, patient_id: int, url: str, conv: str) -> None:
    """Background task: the SMS must not hold the TwiML response while Twilio's REST API answers."""
    try:
        with new_session() as session:
            patient = session.get(Patient, patient_id)
            # Send to the number that called; consent is still the patient's.
            to_caller = patient.model_copy(update={"phone": caller})
            body = f"Lakeshore Family Health (demo): manage your visit here {url}"
            sms.send_outbound(session, get_gateway(), to_caller, body, conv, "self_service")
    except Exception:
        log.warning("self-service link send failed", exc_info=True)


@router.post("/classic/account")
def account(
    background: BackgroundTasks,
    tries: int = Query(0),
    params: dict = Depends(verify_twilio_signature),
    session: Session = Depends(get_session),
):
    """Gather's action: look the digits up, then route by tier."""
    conv = _conv(params)
    _webhook(session, conv, "/twilio/classic/account", "account")
    resp = VoiceResponse()
    try:
        facts = crm.lookup_account(session, params.get("Digits", ""), params.get("CallSid"))
    except Exception:
        log.warning("crm lookup failed", exc_info=True)
        session.rollback()
        _routed(session, conv, "Routed to staff", "crm_down", None)
        _staff(resp, conv)
        return _twiml(resp)

    if facts is None:
        _routed(session, conv, "Unknown account", "unknown", None)
        resp.say("I could not find that account number.", voice=VOICE)
        resp.redirect(f"/twilio/classic/voice?tries={tries + 1}", method="POST")
        return _twiml(resp)

    tier = crm.tier_of(facts)
    patient_id = facts["account_no"] - crm.ACCOUNT_BASE
    if tier == "standard":
        _routed(session, conv, "Self-service link texted", tier, patient_id)
        background.add_task(
            _send_link, params.get("From", ""), patient_id, facts["self_service_url"], conv
        )
        resp.say(f"Thanks, {facts['first_name']}. I am texting you a link to manage your visit "
                 "online. Goodbye.", voice=VOICE)  # fmt: skip
        resp.hangup()
        return _twiml(resp)

    _routed(session, conv, "Routed to staff", tier, patient_id)
    _staff(resp, conv)
    return _twiml(resp)


@router.post("/classic/whisper")
def whisper(
    conv: str = Query(""),
    params: dict = Depends(verify_twilio_signature),
    session: Session = Depends(get_session),
):
    """Played to the staff member only, before the caller is bridged: who and why."""
    routed = session.exec(
        select(Event)
        .where(Event.conversation_id == conv, Event.type == "ivr.routed")
        .order_by(Event.id.desc())
    ).first()
    payload = routed.payload if routed else {}
    patient = session.get(Patient, payload["patient_id"]) if payload.get("patient_id") else None
    who = f"{patient.first_name} {patient.last_name[:1]}" if patient else "A caller"
    why = WHY.get(payload.get("kind", ""), "an account lookup")
    resp = VoiceResponse()
    resp.say(f"Lakeshore call. {who}, because {why}.", voice=VOICE)
    return _twiml(resp)
