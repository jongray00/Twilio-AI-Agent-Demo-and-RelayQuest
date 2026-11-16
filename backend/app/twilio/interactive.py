"""Interactive demo sessions: the presenter types as a demo patient and the real agent answers.
session, message and reset require X-Admin-Token; status is open.

Text runs the real inbound SMS handler; voice runs the Ava agent from voice.py with typed turns.
Nothing here reaches Twilio: every send in a request (the patient's reply and any waitlist offer
to another patient) goes to a throwaway CaptureGateway installed for that request only, and the
handler is called directly, so there is no public unsigned webhook. Responses carry no phone
numbers or dates of birth.
"""

import asyncio
import json
import logging
import os
import re
import time
import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.db import get_session
from app.routers.admin import require_admin
from app.llm import adapter
from app.models import Patient
from app.services import patients
from app.services.demo_state import (
    DEMO_PATIENTS,
    LimitError,
    api_error,
    disabled_response,
    enabled,
    patient_label,
    restore_demo_state,
    scrub,
    store,
)
from app.services.slots import slot_bundle
from app.twilio import sms, voice, waitlist_sms
from app.twilio.fakes import FakeGateway
from app.twilio.gateway import override_gateway
from app.twilio.models import SmsConversation

log = logging.getLogger(__name__)
VENDOR = "twilio"
router = APIRouter(prefix="/interactive", tags=["twilio-interactive"])
# No public page drives the seeded demo patients any more (visitors use /twilio/visitor/*), and the
# reset also purges every visitor's clone: these routes are the presenter's, behind the admin token.
ADMIN = [Depends(require_admin)]

NO_KEY = "The AI voice agent has no language model key configured."
UNREACHABLE = "The AI voice agent could not reach its language model."
CLOSING = re.compile(
    r"\b(goodbye|bye now|bye|take care|have a (great|good|nice|wonderful|lovely) "
    r"(day|one|evening|afternoon|night))\W{0,3}$",
    re.I,
)


def says_goodbye(reply: str) -> bool:
    """The reply ends with a closing phrase and asks nothing: Ava has finished the call."""
    reply = reply.strip()
    return "?" not in reply and bool(CLOSING.search(reply))


class SessionRequest(BaseModel):
    channel: Literal["text", "voice"]
    patient: Literal["maria", "james"]


class MessageRequest(BaseModel):
    session_id: str
    text: str = Field(min_length=1, max_length=500)


class CaptureGateway(FakeGateway):
    """Captures every send in memory; ids are unique across requests (the base counter restarts)."""

    def _next(self, prefix: str) -> str:
        return f"{prefix}{uuid.uuid4().hex}"


class _Socket:
    """Stands in for the Conversation Relay WebSocket; keeps what the agent would have spoken."""

    def __init__(self) -> None:
        self.sent: list[dict] = []

    async def send_text(self, data: str) -> None:
        self.sent.append(json.loads(data))


OK_TTL = 600.0  # a good probe or turn is trusted this long
RETRY_TTL = 60.0  # after a failure, probe again this soon
_health: dict = {"at": 0.0, "ok": None, "reason": None}


def _mark_voice(ok: bool, reason: str | None = None) -> None:
    _health.update(at=time.monotonic(), ok=ok, reason=None if ok else reason)


async def _probe_llm() -> None:
    """One cheap authenticated call (a models list, no tokens generated)."""
    await asyncio.wait_for(adapter.get_client().models.list(limit=1), 8)


async def _voice_health() -> tuple[bool, str | None]:
    if voice.llm_stream is not adapter.stream_chat:  # a scripted agent (tests)
        return True, None
    if not os.getenv("ANTHROPIC_API_KEY"):
        return False, NO_KEY
    age = time.monotonic() - _health["at"]
    if _health["ok"] is None or age > (OK_TTL if _health["ok"] else RETRY_TTL):
        try:
            await _probe_llm()
            _mark_voice(True)
        except Exception:
            _mark_voice(False, UNREACHABLE)
    return bool(_health["ok"]), _health["reason"]


@router.get("/status")
async def status():
    if not enabled():
        return {"enabled": False, "text": "unavailable", "voice": "unavailable",
                "reason": "Interactive mode is turned off."}  # fmt: skip
    ok, reason = await _voice_health()
    if not ok:
        return {"enabled": True, "text": "ok", "voice": "unavailable", "reason": reason}
    return {"enabled": True, "text": "ok", "voice": "ok"}


def _start_text(session: Session, sess, patient: Patient, compose=sms.reminder_text) -> str | None:
    """Point the patient's SMS state at this session and return the message they 'received'."""
    state = sms.get_state(session, patient.id)
    state.conversation_id = sess.conversation_id
    pending = (state.context or {}).get("pending_offer") if state.state == "offered" else None
    if pending:  # James holds a waitlist offer from an earlier session: show that text
        session.commit()
        return waitlist_sms.OFFER_TEXT.format(display=pending["display"])
    state.state = "idle"
    state.context = {}
    # The record lookup that starts every reminder thread, before the text goes out.
    appts = sms.reminder_lookup(session, patient.id, sess.conversation_id)
    if not appts:
        session.commit()
        return None
    slot, provider, _clinic = slot_bundle(session, appts[0]["slot_id"])
    sms.save_state(session, state, appointment_id=appts[0]["appointment_id"])
    session.commit()
    body = compose(patient, slot, provider)
    # The same send path as a real reminder (consent check, then "SMS sent"), into the capture.
    with override_gateway(gw := CaptureGateway()):
        sms.send_outbound(session, gw, patient, body, sess.conversation_id, "reminder:48h")
    return body


@router.post("/session", dependencies=ADMIN)
def create_session(req: SessionRequest, session: Session = Depends(get_session)):
    if off := disabled_response():
        return off
    patient = session.get(Patient, DEMO_PATIENTS[req.patient])
    if patient is None:
        return api_error(404, "patient_not_found", "The demo patients are not seeded.")
    session.commit()  # release the write lock before the voice path opens its own sessions
    sess = store.create(VENDOR, req.channel, req.patient)
    greeting = None
    if req.channel == "text":
        greeting = _start_text(session, sess, patient)
    else:
        vs = _WebVoice(_Socket())
        vs.conversation_id, vs.call_sid = sess.conversation_id, f"web-{sess.id[:12]}"
        sess.extra.update(vs=vs, lock=asyncio.Lock())
        voice._sync_emit(
            sess.conversation_id,
            "call.started",
            "Call started",
            {"direction": "inbound", "channel": "web"},
        )
        greeting, context = voice.sign_in(session, patient, sess.conversation_id, "inbound")
        session.commit()
        vs.set_signed_in(patient.id, context)
    return {
        "session_id": sess.id,
        "conversation_id": sess.conversation_id,
        "channel": sess.channel,
        "patient_label": patient_label(patient),
        "greeting": greeting,
    }


class _WebVoice(voice.VoiceSession):
    """Ava for a web session. A turn that fails because the model failed leaves nothing behind:
    no voice.error, no front-desk handoff record, no voice.turn (the 503 tells the visitor)."""

    def failed(self) -> bool:
        return (self.handoff or {}).get("reason") in ("agent_error", "llm_timeout")

    def _record_failure(self, exc, reason) -> None:
        log.warning("interactive voice turn failed: %s", type(exc).__name__)

    def _record_turn(self, *args) -> None:
        if not self.failed():
            super()._record_turn(*args)


def _reply(sess, texts: list[str], ended: bool = False) -> dict:
    return {"conversation_id": sess.conversation_id,
            "replies": [{"text": scrub(t)} for t in texts if t], "ended": ended}  # fmt: skip


async def _text_turn(session: Session, sess, text: str) -> dict:
    fake = CaptureGateway()
    from app.twilio import visitor  # visitor imports this module

    def prepare() -> tuple[dict, bool]:
        # Every read happens before the commit: with BEGIN IMMEDIATE even a SELECT holds the
        # write lock, so no transaction may stay open across an await back on the event loop.
        patient = session.get(Patient, sess.extra.get("patient_id") or DEMO_PATIENTS[sess.patient])
        state = sms.get_state(session, patient.id)
        if state.conversation_id != sess.conversation_id:  # another session used this patient
            state.conversation_id = sess.conversation_id
            session.add(state)
        mine = visitor.is_visitor_conversation(session, sess.conversation_id)
        session.commit()
        params = {"MessageSid": f"WEB{uuid.uuid4().hex}", "From": patient.phone, "Body": text}
        return params, mine

    with override_gateway(fake):
        params, mine = await run_in_threadpool(prepare)
        if mine:
            await run_in_threadpool(_chat_event, session, sess, "visitor", text)
        reply = await sms.handle_inbound_async(session, fake, params)
        if mine and reply:
            await run_in_threadpool(_chat_event, session, sess, "ava", scrub(reply))
    return _reply(sess, [reply] if reply else [])


def _chat_event(session: Session, sess, role: str, text: str) -> None:
    """One chat line on a visitor conversation, so the diagram and Task 5's voice start can read it."""
    from app.services.events import emit

    emit(session, sess.conversation_id, "chat.message", "conversations",
         "Visitor message" if role == "visitor" else "Ava reply", {"role": role, "text": text[:500]})
    session.commit()


async def _voice_turn(sess, text: str):
    vs: voice.VoiceSession = sess.extra["vs"]
    async with sess.extra["lock"]:
        if vs.ended:
            return _reply(sess, [], True)
        vs.ws.sent.clear()
        before = len(vs.history)
        with override_gateway(CaptureGateway()):
            await vs.on_prompt(text)
            if vs.task:
                await vs.task
        said = "".join(
            m["token"] for m in vs.ws.sent if m.get("type") == "text" and not m.get("last")
        )
        if vs.failed():
            del vs.history[before:]  # the failed turn leaves no trace, so the visitor can retry
            vs.handoff, vs.ended = None, False
            _mark_voice(False, UNREACHABLE)
            return api_error(503, "agent_unavailable", "The voice agent could not answer.")
        _mark_voice(True)
        if not vs.ended and says_goodbye(said):  # Ava said goodbye: the call is over
            vs.ended = True
        return _reply(sess, [said.strip()], vs.ended)


@router.post("/message", dependencies=ADMIN)
async def message(req: MessageRequest, session: Session = Depends(get_session)):
    if off := disabled_response():
        return off
    sess = store.get(VENDOR, req.session_id)
    if sess is None:
        return api_error(404, "session_not_found", "That session has ended. Start a new one.")
    try:
        store.count_message(sess)
    except LimitError as exc:
        return api_error(429, "limit", str(exc))
    if sess.channel == "text":
        return await _text_turn(session, sess, req.text)
    return await _voice_turn(sess, req.text)


@router.post("/reset", dependencies=ADMIN)
def reset(session: Session = Depends(get_session)):
    if off := disabled_response():
        return off
    mine = {s.conversation_id for s in store.sessions.values() if s.vendor == VENDOR}
    restore_demo_state(session, mine)
    for pid in DEMO_PATIENTS.values():
        state = sms.get_state(session, pid)
        state.state, state.context = "idle", {}
        session.add(state)
    # an offer a web session left pending on anyone else expires too
    for state in session.exec(select(SmsConversation).where(SmsConversation.state == "offered")):
        offer = (state.context or {}).get("pending_offer") or {}
        if str(offer.get("source_conversation_id", "")).startswith("web-"):
            state.state, state.context = "idle", {}
            session.add(state)
    session.commit()
    for sess in list(store.sessions.values()):
        vs = sess.extra.get("vs")
        if sess.vendor == VENDOR and vs:  # the agent must not remember a schedule that is gone
            vs.history, vs.handoff, vs.ended = [], None, False
            patient = session.get(Patient, sess.extra.get("patient_id") or DEMO_PATIENTS[sess.patient])
            if patient is None:  # the reset purged this visitor's clone: end the session
                vs.ended = True
                store.sessions.pop(sess.id, None)
                continue
            appts = patients.list_appointments(session, patient.id).body.get("appointments", [])
            vs.set_signed_in(patient.id, voice.signed_in_context(patient, appts))
    return {"ok": True}
