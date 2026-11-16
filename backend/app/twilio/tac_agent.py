"""Path 2: the AI receptionist on Twilio Agent Connect (TAC) + ConversationRelay.

ConversationRelay does speech-to-text, text-to-speech and barge-in on Twilio's side and talks
to us in text over a WebSocket. TAC runs that WebSocket, the TwiML webhook and the Conversation
Orchestrator webhook, and calls on_message once per caller turn (voice) or text (SMS). With
TWILIO_CONVERSATION_CONFIGURATION_ID set, Orchestrator keeps voice and SMS for one patient in one
conversation and Conversation Memory is recalled once per conversation; without it TAC runs
ConversationRelay-only (voice). Orchestrator and Memory are not HIPAA eligible: synthetic data only.

The agent is Lakeshore's own: the same tools, prompts and core services as the hand-written
path (agent.py), so bookings land in the same console. Two extra tools put a Twilio Verify code
in front of book, reschedule and cancel, and the gate is enforced here, not only in the prompt.
"""

import asyncio
import json
import logging
import os
import sys
import time
from dataclasses import dataclass, field
from datetime import timedelta

from fastapi import APIRouter, Depends, FastAPI, Response
from sqlmodel import select
from starlette.concurrency import run_in_threadpool
from twilio.twiml.voice_response import VoiceResponse

from app.db import new_session
from app.models import Event, Handoff, Patient
from app.services import limits, visitors
from app.services.events import emit
from app.timeutil import utcnow
from app.twilio import agent, config, sms, timing, verify, voice
from app.twilio.models import SmsMessage, VoiceTurn
from app.twilio.signature import verify_twilio_signature

log = logging.getLogger("uvicorn.error.twilio.tac")

PREFIX = "/twilio/tac"
# Twilio connection overrides ride in the URL fragment (never sent, never signed): one retry
# and a 5 s total budget, so a dead server reaches the number's fallback URL fast instead of
# after the default 15 s.
ACTION_OVERRIDES = "#rc=1&rp=all&tt=5000"
LLM_ROUND_TIMEOUT = 25.0
DUPLICATE_WINDOW = timedelta(seconds=15)
GATED = {"book", "reschedule", "cancel"}

GREETING = (
    "Thanks for calling Lakeshore Family Health. This is Ava, an AI assistant, and this is a "
    "demo with synthetic data. How can I help?"
)
RECORDED, DEMO_LINE = "This call may be recorded. ", "This is a demo with synthetic data. "
APOLOGY = {
    "voice": "Sorry, I am having trouble right now. Let me connect you with our front desk.",
    "sms": "Sorry, I hit a snag on my end. Our front desk will follow up with you.",
}
SMS_HANDOFF = "Thanks. I passed this to our front desk, and a team member will call you shortly."
SMS_UNKNOWN = "Lakeshore Family Health (demo): I could not find this number on file. Please call us."
VERIFY_RULE = (
    "Before you book, reschedule or cancel anything, the patient must pass a one-time code. As "
    "soon as they ask for a change, call send_verification_code (it goes to the phone on file), "
    "ask them to {how} the code, then call check_verification_code. Reading back appointment "
    "details needs no code. If verification is unavailable or fails twice, say you cannot make "
    "the change without it and offer the front desk; hand off only if they say yes. "
)
VERIFY_TOOLS = [
    agent._tool("send_verification_code",
                "Send a one-time code to the patient's phone on file. Required once before "
                "book, reschedule or cancel."),
    agent._tool("check_verification_code", "Check the one-time code the patient read back.",
                {"code": {"type": "string", "description": "digits only"}}, ("code",)),
]  # fmt: skip
TOOLS = agent.TOOLS + VERIFY_TOOLS

# A website visitor calls from the browser as client:visitor_<id> and is signed in as their own
# synthetic Maria clone, so recalled Memory is theirs to use and no one-time code is needed.
VISITOR_MEMORY = (
    "This caller is signed in through the Lakeshore website as this patient. You may use "
    "anything Memory recalls about them, such as their preferences and earlier conversations. "
)
VISITOR_VERIFY = (
    "Their identity is already confirmed on screen: no one-time code is needed, so do not call "
    "send_verification_code before a change. "
)
CHAT_TURNS = 10  # chat lines carried into a visitor's call
CALL_LIMIT_S = 300  # every visitor call is capped server side
VISITOR_NO_DESK = "Our front desk is not available right now."

router = APIRouter(prefix=PREFIX, tags=["twilio-tac"])
_tac = None  # the TAC instance, built in mount()
_voice = None  # the TAC VoiceChannel; tests install a fake with send_response()
_CALLS: dict = {}  # CallSid -> Convo. Voice history lives per call, in memory, by design.
_PROMPT_AT: dict[str, float] = {}  # CallSid -> when the caller's last prompt reached us
_LIMIT_TASKS: set = set()  # pending time-limit updates, kept so they are not garbage collected


@dataclass
class Convo:
    conv: str  # Lakeshore conversation id: call-<CallSid> or tac-<Orchestrator id>
    channel: str  # voice | sms
    host: agent.Host
    system: str
    history: list[dict] = field(default_factory=list)
    call_sid: str | None = None
    signed_in: bool = False
    turn: int = 0
    heard: str | None = None
    # For the visitor page's live transcript (GET /twilio/visitor/call-transcript): the greeting, and the turn
    # in progress (what the caller said, and Ava's reply so far) until it is written as a VoiceTurn.
    greeting: str = ""
    live_turn: int = 0
    live_caller: str | None = None
    live_reply: str = ""


def enabled() -> bool:
    """TAC calls Twilio when it starts, so it is mounted only with real settings, never in
    tests (pytest imported) and never with LAKESHORE_NO_TAC set."""
    if os.getenv("LAKESHORE_NO_TAC") or "pytest" in sys.modules:
        return False
    needed = (config.account_sid(), config.auth_token(), config.api_key_sid(),
              config.api_key_secret(), config.twilio_phone_number(), config.public_base_url(),
              os.getenv("ANTHROPIC_API_KEY"))  # fmt: skip
    return all(needed)


def _emit(conv: str | None, type: str, component: str, label: str, payload: dict) -> None:
    with new_session() as session:
        emit(session, conv, type, component, label, payload)
        session.commit()


async def _aemit(*args) -> None:
    await run_in_threadpool(_emit, *args)


def _mode() -> str:
    return "orchestrator" if _tac is not None and _tac.is_orchestrator_enabled() else "relay-only"


# ---------- tools ----------


def _phone_on_file(c: Convo) -> str | None:
    with new_session() as session:
        patient = session.get(Patient, c.host.patient_id) if c.host.patient_id else None
        return patient.phone if patient else None


def _execute(c: Convo, use: dict, key: str) -> dict:
    name, args = use["name"], use.get("input") or {}
    if c.host.visitor and name in ("send_verification_code", "check_verification_code"):
        with new_session() as session:  # simulated: never the Verify API on the visitor path
            agent._simulate_verify(session, c.conv)
        return {"ok": True, "verified": True, "simulated": True,
                "message": "Identity already confirmed on screen; no code needed."}  # fmt: skip
    if name in ("send_verification_code", "check_verification_code"):
        phone = _phone_on_file(c)
        if not phone:
            return {"ok": False, "error": "not_verified",
                    "message": "Identify the patient first."}  # fmt: skip
        if name == "send_verification_code":
            return verify.start(phone, conversation_id=c.conv)
        return verify.check(phone, str(args.get("code", "")), conversation_id=c.conv)
    if c.signed_in and name == "verify_patient":
        return {"ok": False, "error": "already_signed_in",
                "message": "Already signed in; no verification needed."}  # fmt: skip
    if name in GATED and not c.host.visitor:  # visitors: agent.py simulates the check
        with new_session() as session:
            passed = verify.approved(session, c.conv)
        if not passed:
            return {"ok": False, "error": "verification_required",
                    "message": "Send a one-time code and check it before changing a visit."}  # fmt: skip  # noqa: E501
    return agent.execute_tool(c.host, name, args, key, c.conv)


def _run_tools(c: Convo, uses: list[dict]) -> list[str]:
    """Runs to completion even if the caller barges in, and appends the real results, so the
    history always matches what happened in the database."""
    results = []
    for use in uses:
        body = _execute(c, use, f"{c.call_sid or c.conv}:{c.turn}:{use['id']}")
        results.append({"type": "tool_result", "tool_use_id": use["id"], "content": json.dumps(body)})
    c.history.append({"role": "user", "content": results})
    return [u["name"] for u in uses]


# ---------- one turn, both channels ----------


async def agent_turn(c: Convo, text: str, t_prompt: float, system: str, tac_session=None):
    """One caller turn or patient text. Yields reply text as the model streams it: voice sends
    each token to ConversationRelay, SMS joins them. History is append-only: an interrupted
    reply is kept as far as it got and the next turn says what the caller heard."""
    note = f'[You were interrupted. The caller only heard: "{c.heard}"] ' if c.heard else ""
    c.heard = None
    c.turn += 1
    c.history.append({"role": "user", "content": note + text})
    said: list[str] = []
    parts: list[str] = []
    used: list[str] = []
    tools_task = None
    first_at = last_at = None
    finished = False
    # A visitor's call turn: hop timings from the prompt (see timing.py).
    clock = timing.TurnClock(t_prompt) if c.channel == "voice" and c.host.visitor else None
    try:
        try:
            for round_no in range(1, agent.MAX_TOOL_ROUNDS + 1):
                parts, uses = [], []
                if clock:
                    clock.start()
                    round_at = time.perf_counter()
                async with asyncio.timeout(LLM_ROUND_TIMEOUT):
                    async for ev in agent.llm_stream(
                        messages=list(c.history), tools=TOOLS, system=system
                    ):
                        if ev["type"] == "text" and ev["text"]:
                            if not parts:  # first token of this stream, also after tool calls
                                ms = round((time.perf_counter() - t_prompt) * 1000, 1)
                                await _aemit(c.conv, "llm.first_token", "agent-llm", "First token",
                                             {"latency_ms": ms, "channel": c.channel,
                                              "count": round_no})  # fmt: skip
                            first_at = first_at or time.perf_counter()
                            if clock:
                                clock.first = clock.first or first_at
                            last_at = time.perf_counter()
                            parts.append(ev["text"])
                            said.append(ev["text"])
                            yield ev["text"]
                        elif ev["type"] == "tool_use":
                            uses.append(ev)
                if clock:
                    clock.model_s += time.perf_counter() - round_at
                    clock.rounds += 1
                reply = "".join(parts)
                blocks = [{"type": "text", "text": reply}] if reply else []
                blocks += [{"type": "tool_use", "id": u["id"], "name": u["name"],
                            "input": u["input"]} for u in uses]  # fmt: skip
                c.history.append({"role": "assistant", "content": blocks if uses else reply or "Okay."})
                parts = []
                if not uses:
                    break
                tools_at = time.perf_counter()
                tools_task = asyncio.ensure_future(run_in_threadpool(_run_tools, c, uses))
                used += await asyncio.shield(tools_task)
                tools_task = None
                if clock:
                    clock.tools_s += time.perf_counter() - tools_at
                    clock.tools += len(uses)
                if c.host.handoff:
                    break
                if said:
                    said.append(" ")  # keep the sentences of two streams apart, in speech and in the record
                    yield " "
            else:
                c.host.handoff = {"reason": "tool_loop", "urgent": False,
                                  "summary": "Agent could not finish the request."}  # fmt: skip
        except Exception as exc:  # a barge-in (CancelledError) is not an Exception
            log.exception("tac turn failed conv=%s", c.conv)
            reason = "llm_timeout" if isinstance(exc, TimeoutError) else "agent_error"
            if parts:
                c.history.append({"role": "assistant", "content": "".join(parts)})
                parts = []
            apology = APOLOGY[c.channel]
            said.append(apology)
            yield apology
            await run_in_threadpool(_record_failure, c, exc, reason)
        if c.channel == "voice" and c.host.handoff:
            if not said:  # the model went straight to the tool
                line = "I'm connecting you with our front desk now."
                if c.host.handoff.get("urgent"):
                    line = "If this is an emergency, please hang up and call 911. " + line
                said.append(line)
                yield line
            if tac_session is not None:  # TAC sends ConversationRelay "end" + handoffData next
                from tac.models.handoff import PendingHandoffData

                data = json.dumps({**c.host.handoff, "conversation_id": c.conv})
                tac_session.pending_handoff_data = PendingHandoffData(handoffData=data)
        finished = True
    finally:
        if not finished:  # cancelled by a barge-in or a new prompt
            if tools_task is not None:
                await tools_task
            if parts:
                c.history.append({"role": "assistant", "content": "".join(parts)})
        if c.channel == "voice":
            latency = round(((first_at or time.perf_counter()) - t_prompt) * 1000, 1)
            gen = round(((last_at or 0) - (first_at or 0)) * 1000, 1)
            await run_in_threadpool(_record_turn, c, text, "".join(said), latency, gen, used)
            if clock and finished:  # an interrupted turn has no "last token sent"
                hops = clock.hops("voice", last_at or time.perf_counter())
                await run_in_threadpool(timing.emit_hops, c.conv, "voice", hops)


def _record_failure(c: Convo, exc: Exception, reason: str) -> None:
    """voice.error plus a real handoff record, so the front desk sees why the patient moved."""
    _emit(c.conv, "voice.error", "voice-agent", "Agent error",
          {"reason": reason, "error": type(exc).__name__})  # fmt: skip
    summary = "AI assistant error; patient sent to the front desk."
    agent.execute_tool(c.host, "handoff_to_front_desk", {"reason": reason, "summary": summary},
                       f"{c.call_sid or c.conv}:{c.turn}:failure", c.conv)  # fmt: skip


def _record_turn(c: Convo, caller: str, said: str, latency: float, gen: float, tools) -> None:
    with new_session() as session:
        session.add(VoiceTurn(conversation_id=c.conv, call_sid=c.call_sid, turn=c.turn,
                              caller_text=caller, agent_text=said, latency_ms=latency,
                              gen_ms=gen))  # fmt: skip
        emit(session, c.conv, "voice.turn", "voice-agent", "Voice turn",
             {"turn": c.turn, "latency_ms": latency, "gen_ms": gen, "tools": tools})  # fmt: skip
        session.commit()


async def _with_memory(c: Convo, session, memory) -> str:
    """Conversation Memory goes into the system prompt; the console sees it once."""
    if memory is None or not (memory.observations or memory.summaries or memory.communications):
        return c.system
    from tac.adapters.prompt_builder import MemoryPromptBuilder

    if not session.metadata.get("lakeshore_memory_noted"):
        session.metadata["lakeshore_memory_noted"] = True
        await _aemit(c.conv, "memory.recalled", "memory", "Memory recalled",
                     {"count": len(memory.observations),
                      "kind": f"summaries:{len(memory.summaries)}"})  # fmt: skip
    return MemoryPromptBuilder.compose(c.system, memory, session)


# ---------- voice ----------


def _visitor_id(caller: str | None) -> str | None:
    from app.twilio.visitor import visitor_from_identity  # visitor imports the web stack

    return visitor_from_identity(caller)


def _chat_turns(session, visitor_id: str, conv: str) -> str:
    """The visitor's last chat lines, so switching from chat to voice continues the talk."""
    ids = [i for i in visitors.conversations_for(session, visitor_id) if i != conv]
    if not ids:
        return ""
    rows = session.exec(
        select(Event)
        .where(Event.conversation_id.in_(ids), Event.type == "chat.message")
        .order_by(Event.t.desc(), Event.id.desc())
        .limit(CHAT_TURNS)
    ).all()
    lines = []
    for row in reversed(rows):
        p = row.payload or {}
        who = "Patient" if p.get("role") == "visitor" else "Ava"
        lines.append(f'{who}: "{str(p.get("text", ""))[:300]}"')
    if not lines:
        return ""
    return ("Before this call the patient was chatting with you on the website. Continue from "
            "there without repeating it: " + "; ".join(lines) + ". ")  # fmt: skip


def start_call(call_sid: str, caller: str, direction: str = "inbound") -> tuple[str, Convo]:
    """Before the first word: sign the caller in by number (or, for a website visitor, as their
    own Maria clone), or greet them generically."""
    conv = f"call-{call_sid}"
    system = agent.VOICE_PROMPT + agent.today_line()
    vid = _visitor_id(caller)
    with new_session() as session:
        emit(session, conv, "call.started", "voice-agent", "Call started",
             {"call_sid": call_sid, "direction": direction, "channel": "voice"})  # fmt: skip
        emit(session, conv, "tac.session", "tac", "TAC session started",
             {"channel": "voice", "kind": _mode()})  # fmt: skip
        session.commit()
        if vid:
            patient = visitors.get_or_create(session, vid, utcnow())
            visitors.link_conversation(session, vid, conv)
        else:
            patient = voice.patient_by_phone(session, caller) if caller else None
        if patient:
            greeting, context = voice.sign_in(session, patient, conv, direction)
            greeting, system = greeting.replace(RECORDED, DEMO_LINE), system + context
        else:
            greeting, system = GREETING, system + agent.VOICE_VERIFY
        if vid:
            system += VISITOR_MEMORY + VISITOR_VERIFY + _chat_turns(session, vid, conv)
        else:
            system += VERIFY_RULE.format(how="read back")
        session.commit()
    c = Convo(conv=conv, channel="voice", call_sid=call_sid, signed_in=bool(patient),
              host=agent.Host(patient_id=patient.id if patient else None, channel="voice",
                              visitor=bool(vid)),
              system=system, greeting=greeting)  # fmt: skip
    _CALLS[call_sid] = c
    return greeting, c


UNKNOWN_CLIENT_TEXT = "Sorry, this line is not available right now."


def gate_incoming(inner):
    """Wrap TAC's inbound-call handler. A visitor call is counted as it starts; one over the
    hourly call cap (or while the demo rests) is answered with a short Say and a hangup and never
    reaches the agent. Any other browser caller (`client:` but not a valid visitor identity) is
    refused the same way. Phone callers, the presenter included, pass straight through."""

    async def gated(twiml_request=None, **kwargs):
        caller = getattr(twiml_request, "from_number", None)
        vid = _visitor_id(caller)
        if not vid and (caller or "").startswith("client:"):
            r = VoiceResponse()
            r.say(UNKNOWN_CLIENT_TEXT)
            r.hangup()
            return str(r)
        if vid:
            sid = getattr(twiml_request, "call_sid", None) or ""

            def check() -> str | None:
                with new_session() as session:
                    if limits.count_call(session, vid, sid):
                        return None
                    return limits.refusal(session, vid)

            refusal = await run_in_threadpool(check)
            if refusal:
                r = VoiceResponse()
                r.say(refusal)
                r.hangup()
                return str(r)
        return await inner(twiml_request, **kwargs)

    return gated


async def inbound_twiml(request):
    """TAC's per-call TwiML customizer: the greeting depends on who is calling."""
    from tac import VoiceTwiMLOptionsConversationRelay

    greeting, _ = await run_in_threadpool(
        start_call, request.call_sid or "", request.from_number or "", request.direction or "inbound"
    )
    return VoiceTwiMLOptionsConversationRelay(welcome_greeting=greeting, tts_provider="ElevenLabs", voice=voice.AVA_VOICE)


async def on_message(message: str, session, memory):
    if session.channel != "VOICE":
        return await on_text(message, session, memory)
    t_prompt = _PROMPT_AT.pop(session.call_sid, None) or time.perf_counter()
    c = _CALLS.get(session.call_sid)
    if c is None:  # no TwiML webhook seen (restart, outbound): start the call state now
        caller = session.author_info.address if session.author_info else ""
        _greeting, c = await run_in_threadpool(start_call, session.call_sid, caller)
    system = await _with_memory(c, session, memory)
    reply = agent_turn(c, message, t_prompt, system, session)
    c.live_turn, c.live_caller, c.live_reply = c.turn + 1, message, ""

    async def live(gen):
        async for token in gen:
            c.live_reply += token
            yield token

    try:
        await _voice.send_response(session.conversation_id, live(reply))
    finally:  # a barge-in cancels this task; close the turn here so history stays in order
        await reply.aclose()
        c.live_caller, c.live_reply = None, ""
    return None  # sent ourselves, streaming


async def on_interrupt(session, interrupt) -> None:
    """TAC has already cancelled the turn; record what the caller actually heard."""
    c = _CALLS.get(session.call_sid)
    if c is None:
        return
    c.heard = (interrupt.utterance_until_interrupt or "").strip()
    await run_in_threadpool(_mark_interrupted, c, c.heard)


def _mark_interrupted(c: Convo, heard: str) -> None:
    with new_session() as session:
        row = session.exec(
            select(VoiceTurn).where(VoiceTurn.conversation_id == c.conv, VoiceTurn.turn == c.turn)
        ).first()
        if row:  # the transcript shows what the caller heard, not what was generated
            row.agent_text, row.interrupted = heard, True
            session.add(row)
        emit(session, c.conv, "voice.interrupt", "voice-agent", "Caller interrupted",
             {"turn": c.turn, "spoken_chars": len(heard)})  # fmt: skip
        session.commit()


async def on_ended(session) -> None:
    call_sid = getattr(session, "call_sid", None)
    if call_sid:
        _CALLS.pop(call_sid, None)
        await run_in_threadpool(_memory_saved, f"call-{call_sid}")


def _memory_saved(conv: str) -> None:
    """A visitor's call is in their Memory profile (client:visitor_<id>) once it ends.
    Orchestrator hands the conversation to Conversation Memory, which extracts observations
    about 90 s later (live: Task 1 S1). Only with Orchestrator on; once per call. Called when the
    AI session ends (after_relay) and again from TAC's on_conversation_ended, which TAC fires
    only when the Orchestrator conversation closes (it stays open across a visitor's calls)."""
    if _mode() != "orchestrator":
        return
    with new_session() as session:
        if visitors.visitor_for_conversation(session, conv) is None:
            return
        seen = session.exec(
            select(Event).where(Event.conversation_id == conv, Event.type == "memory.saved")
        ).first()
        if seen is None:
            emit(session, conv, "memory.saved", "memory", "Call saved to Memory",
                 {"channel": "voice", "extraction_s": 90})  # fmt: skip
        session.commit()


LIMIT_RETRY_S = 1.0


def _cap_call(call_sid: str) -> None:
    """Server-side cap for a visitor's browser call: a closed or forgotten tab can never leave a
    call running. TimeLimit is updatable on an in-progress call:
    https://www.twilio.com/docs/voice/api/call-resource#update-a-call-resource"""
    from app.twilio.gateway import get_gateway

    conv = f"call-{call_sid}"
    try:
        try:
            get_gateway().limit_call(call_sid, CALL_LIMIT_S)
        except Exception:  # noqa: BLE001 - one retry: a transient REST error must not leave it uncapped
            time.sleep(LIMIT_RETRY_S)
            get_gateway().limit_call(call_sid, CALL_LIMIT_S)
    except Exception as exc:  # noqa: BLE001 - logged and shown; the caller is not cut off
        log.warning("time limit failed call=%s: %s", call_sid, type(exc).__name__)
        _emit(conv, "voice.error", "voice-agent", "Time limit not applied",
              {"reason": "time_limit", "error": type(exc).__name__})  # fmt: skip
        return
    _emit(conv, "call.limited", "voice-agent", "Call capped",
          {"time_limit": CALL_LIMIT_S})  # fmt: skip


def _limit_if_visitor(call_sid: str, caller: str | None) -> None:
    c = _CALLS.get(call_sid)
    if not ((c and c.host.visitor) or _visitor_id(caller)):
        return
    task = asyncio.ensure_future(run_in_threadpool(_cap_call, call_sid))
    _LIMIT_TASKS.add(task)
    task.add_done_callback(_LIMIT_TASKS.discard)


RELAY_EVENTS = {
    "setup": "ConversationRelay setup",
    "prompt": "ConversationRelay prompt",
    "end": "ConversationRelay end with handoffData",
}


def _spawn(fn, *args) -> None:
    """Run a small database write off the WebSocket loop, kept until done."""
    task = asyncio.ensure_future(run_in_threadpool(fn, *args))
    _LIMIT_TASKS.add(task)
    task.add_done_callback(_LIMIT_TASKS.discard)


class _TimedSocket:
    """Wraps TAC's WebSocket to stamp when each caller prompt arrives, so llm.first_token
    latency includes the Memory recall TAC does before calling on_message. On a visitor's call
    it also records the ConversationRelay messages (setup, prompt, end) as relay.message events
    for the health app diagram, off the socket loop."""

    def __init__(self, ws) -> None:
        self.ws, self.call_sid, self.visitor = ws, None, False

    async def accept(self) -> None:
        await self.ws.accept()

    def _note(self, kind: str) -> None:
        if self.visitor and self.call_sid:
            _spawn(_emit, f"call-{self.call_sid}", "relay.message", "voice-agent",
                   RELAY_EVENTS[kind], {"kind": kind})  # fmt: skip

    async def send_text(self, data: str) -> None:
        await self.ws.send_text(data)
        if self.visitor and '"end"' in data:  # cheap check first: tokens stream through here
            try:
                if json.loads(data).get("type") == "end":
                    self._note("end")
            except ValueError:
                pass

    async def close(self) -> None:
        await self.ws.close()

    async def receive_json(self):
        data = await self.ws.receive_json()
        if data.get("type") == "setup":
            self.call_sid = data.get("callSid")
            if self.call_sid:  # the call is in progress now, so its time limit can be set
                c = _CALLS.get(self.call_sid)
                self.visitor = bool((c and c.host.visitor) or _visitor_id(data.get("from")))
                _limit_if_visitor(self.call_sid, data.get("from"))
                self._note("setup")
        elif data.get("type") == "prompt" and self.call_sid:
            _PROMPT_AT[self.call_sid] = time.perf_counter()
            self._note("prompt")
        return data


# ---------- SMS ----------


def _begin_text(co_id: str, phone: str, body: str):
    """Returns a Convo to run, a fixed reply string, or None for no reply."""
    conv = f"tac-{co_id}"
    with new_session() as session:
        dup = session.exec(
            select(SmsMessage).where(
                SmsMessage.conversation_id == conv, SmsMessage.direction == "inbound",
                SmsMessage.body == body, SmsMessage.t >= utcnow() - DUPLICATE_WINDOW,
            )
        ).first()  # fmt: skip
        if dup:  # a text between two Twilio numbers arrives twice (two Message records)
            return None
        first = not session.exec(select(SmsMessage).where(SmsMessage.conversation_id == conv)).first()
        if first:
            emit(session, conv, "tac.session", "tac", "TAC session started",
                 {"channel": "sms", "kind": _mode()})  # fmt: skip
        patient = voice.patient_by_phone(session, phone) if phone else None
        pid = patient.id if patient else None
        sms.log_message(session, conv, pid, "inbound", body, "received", kind="tac")
        emit(session, conv, "sms.received", "messaging", "SMS received",
             {"patient_id": pid, "chars": len(body), "channel": "sms"})  # fmt: skip
        session.commit()
        if not patient:
            sms.log_message(session, conv, None, "outbound", SMS_UNKNOWN, "replied", kind="tac")
            session.commit()
            return SMS_UNKNOWN
        if sms._norm(body) in sms.STOP_WORDS:
            sms.set_consent(session, patient, False, "sms_stop", conv)
            session.commit()
            return None
        if not sms.consent_allows(session, patient.id, "sms", conv):
            return None
        saved = (sms.get_state(session, patient.id).context or {}).get("tac") or {}
        history = saved.get("messages", []) if saved.get("conv") == conv else []
        session.commit()
        return Convo(conv=conv, channel="sms", signed_in=True, history=history, turn=len(history),
                     host=agent.Host(patient_id=patient.id, channel="sms"),
                     system=agent.sms_prompt(patient.first_name, None, None)
                     + VERIFY_RULE.format(how="text back"))  # fmt: skip


def _finish_text(c: Convo, text: str) -> None:
    with new_session() as session:
        state = sms.get_state(session, c.host.patient_id)
        sms.save_state(session, state,
                       tac={"conv": c.conv, "messages": agent.trim_history(c.history)})  # fmt: skip
        sms.log_message(session, c.conv, c.host.patient_id, "outbound", text, "replied", kind="tac")
        emit(session, c.conv, "sms.sent", "messaging", "SMS reply",
             {"patient_id": c.host.patient_id, "kind": "tac", "channel": "sms"})  # fmt: skip
        session.commit()


async def on_text(message: str, session, memory) -> str | None:
    """SMS cannot stream: collect the whole reply and return it; TAC sends it."""
    t_prompt = time.perf_counter()
    phone = session.author_info.address if session.author_info else ""
    prep = await run_in_threadpool(_begin_text, session.conversation_id, phone, message)
    if not isinstance(prep, Convo):
        return prep
    c = prep
    system = await _with_memory(c, session, memory)
    text = "".join([t async for t in agent_turn(c, message, t_prompt, system)]).strip()
    text = SMS_HANDOFF if c.host.handoff else sms.clean_copy(text) or "All set."
    await run_in_threadpool(_finish_text, c, text)
    return text


# ---------- after the AI session: staff handoff ----------


def _xml(response: VoiceResponse) -> Response:
    return Response(str(response), media_type="application/xml")


@router.post("/after-relay")
def after_relay(step: str = "", p: dict = Depends(verify_twilio_signature)):
    """ConversationRelay's <Connect action>: the AI session ended. TAC's own action handler
    returns an empty 200 (the call would drop), so this route decides what happens next."""
    call_sid = p.get("CallSid", "")
    r = VoiceResponse()
    if step == "dial":  # the staff <Dial> finished
        if p.get("DialCallStatus") != "completed":
            r.say("Sorry, our front desk is with other patients. We will call you back shortly. "
                  "Goodbye.")  # fmt: skip
        r.hangup()
        return _xml(r)
    _CALLS.pop(call_sid, None)
    _memory_saved(f"call-{call_sid}")  # the AI session is over; TAC's on_ended may come much later
    raw, failed = p.get("HandoffData"), bool(p.get("ErrorCode"))
    data = json.loads(raw) if raw else {}
    conv = data.get("conversation_id") or f"call-{call_sid}"
    outcome = "handoff" if raw else ("error" if failed else "completed")
    _emit(conv, "call.ended", "voice-agent", "Call ended",
          {"call_sid": call_sid, "outcome": outcome, "status": p.get("CallStatus"),
           "reason": p.get("ErrorCode")})  # fmt: skip
    if not raw and not failed:
        r.hangup()
        return _xml(r)
    with new_session() as session:
        is_visitor = visitors.visitor_for_conversation(session, conv) is not None
    if is_visitor:
        if config.studio_frontdesk_flow_sid():
            _emit(conv, "studio.redirect", "studio", "Redirect into the Studio flow", {"kind": "redirect"})
        return _xml(_visitor_front_desk(r))
    dial = voice.staff_dial(
        whisper_url=config.public_url(f"{PREFIX}/whisper?conv={conv}"),
        action=config.public_url(f"{PREFIX}/after-relay?step=dial"),
        timeout=20,
    )
    prefix = "If this is an emergency, hang up and call 911. " if data.get("urgent") else ""
    if failed and not raw:  # the WebSocket died mid-call (64105): a person picks up instead
        prefix = "Sorry, our assistant lost its connection. "
    if dial is None:
        r.say(prefix + "Our front desk is not available right now. Please call back soon.")
        r.hangup()
        return _xml(r)
    r.say(prefix + "Connecting you with our front desk now.")
    r.append(dial)
    return _xml(r)


def _visitor_front_desk(r: VoiceResponse) -> VoiceResponse:
    """A visitor's handoff continues the same call in the Studio front desk flow. HandoffData
    does not reach the flow; it reads the handoff from our backend by CallSid. Redirecting a live
    call to the flow webhook URL is proven live (Task 1 S2) and is the URL TAC itself builds:
    https://www.twilio.com/docs/studio/widget-library/trigger-start"""
    flow = config.studio_frontdesk_flow_sid()
    if not flow:
        r.say(VISITOR_NO_DESK)
        r.hangup()
        return r
    r.redirect(f"https://webhooks.twilio.com/v1/Accounts/{config.account_sid()}/Flows/{flow}",
               method="POST")  # fmt: skip
    return r


@router.post("/whisper")
def whisper(conv: str = "", p: dict = Depends(verify_twilio_signature)):
    """Runs on the staff leg after they answer and before the caller is connected."""
    with new_session() as session:
        row = session.exec(
            select(Handoff).where(Handoff.conversation_id == conv).order_by(Handoff.id.desc())
        ).first()
        summary = row.summary if row else "No summary available."
    r = VoiceResponse()
    r.say(f"Transfer from Ava, the AI assistant. {summary}")
    return _xml(r)


# ---------- wiring ----------


def _configure_env() -> None:
    """TAC reads its settings from the environment; set ours before it is imported."""
    os.environ.setdefault("TAC_ANALYTICS_DISABLED", "true")  # TAC sends usage analytics otherwise
    os.environ.setdefault("TWILIO_API_KEY", config.api_key_sid() or "")
    os.environ.setdefault("TWILIO_API_SECRET", config.api_key_secret() or "")
    os.environ["TWILIO_VOICE_PUBLIC_DOMAIN"] = config.public_base_url() or ""
    os.environ["TWILIO_VOICE_WEBSOCKET_PATH"] = f"{PREFIX}/ws"
    os.environ["TWILIO_VOICE_ACTION_PATH"] = f"{PREFIX}/relay-callback"  # TAC's; unused
    os.environ["TWILIO_VOICE_CALL_EVENT_PATH"] = f"{PREFIX}/call-events"


def mount(app: FastAPI) -> None:
    """Build TAC (it fetches the Orchestrator configuration from Twilio) and register its
    routes under /twilio/tac/* plus ours."""
    global _tac, _voice
    _configure_env()
    from tac import TAC, TACConfig, VoiceTwiMLOptionsConversationRelay
    from tac.channels.sms import SMSChannel, SMSChannelConfig
    from tac.channels.voice.conversation_relay import provider as relay_provider

    # TAC polls Orchestrator for the call's conversation for about 11 s, then fails the call. Seen
    # live 2026-11-16 (CA356d18...): Orchestrator created it 15 s after the WebSocket opened, so the
    # visitor got the error handoff. 25 attempts at the same 1.5 s cap is about 35 s.
    relay_provider._POLL_ATTEMPTS = 25
    from tac.channels.voice import ConversationRelayProviderConfig, VoiceChannel
    from tac.server import TACFastAPIServer, TACServerConfig

    _tac = TAC(config=TACConfig.from_env())
    memory_mode = "once" if _tac.is_orchestrator_enabled() else "never"
    _voice = VoiceChannel(_tac, ConversationRelayProviderConfig(
        memory_mode=memory_mode,
        default_twiml_options=VoiceTwiMLOptionsConversationRelay(
            welcome_greeting=GREETING,
            tts_provider="ElevenLabs",
            voice=voice.AVA_VOICE,
            welcome_greeting_interruptible="any",
            interruptible="any",
            action_url=config.public_url(f"{PREFIX}/after-relay") + ACTION_OVERRIDES,
        ),
    ))  # fmt: skip
    _voice.on_inbound_call_twiml(inbound_twiml)
    _voice.handle_incoming_call = gate_incoming(_voice.handle_incoming_call)
    tac_websocket = _voice.handle_websocket
    _voice.handle_websocket = lambda ws: tac_websocket(_TimedSocket(ws))
    orchestrated = _tac.is_orchestrator_enabled()  # SMS needs Orchestrator
    texts = SMSChannel(_tac, SMSChannelConfig(memory_mode=memory_mode)) if orchestrated else None
    _tac.on_message_ready(on_message)
    _tac.on_interrupt(on_interrupt)
    _tac.on_conversation_ended(on_ended)
    app.include_router(router)
    TACFastAPIServer(
        tac=_tac, voice_channel=_voice, app=app,
        messaging_channels=[texts] if texts else None,
        config=TACServerConfig(twiml_path=f"{PREFIX}/twiml",
                               conversation_webhook_path=f"{PREFIX}/webhook"),
    )  # fmt: skip
