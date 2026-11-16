"""Twilio Verify v2: a one-time code before the AI receptionist changes a booking.

The TAC agent (tac_agent.py) calls start() and check() from two tools. Every result is a small
dict the model can act on; Twilio errors are mapped to a short code and a next step. The
approved check is recorded as a verify.checked event, and that row is what approved() reads,
so the gate survives a restart and shows up in the console.
"""

import logging
import os

from fastapi import APIRouter
from sqlmodel import Session, select

from app.db import new_session
from app.models import Event
from app.services.events import emit
from app.twilio import config

log = logging.getLogger("uvicorn.error.twilio.verify")

router = APIRouter()  # no public routes: the agent tools are the only callers

UNAVAILABLE = {
    "ok": False,
    "error": "verification_unavailable",
    "message": "Code verification is not available right now. Offer the front desk.",
}
ERRORS = {
    60202: ("max_attempts", "Too many wrong codes. Offer to connect the front desk."),
    60203: ("max_sends", "Too many codes were sent. Offer to connect the front desk."),
    20404: ("expired", "That code expired or was already used. Offer to send a new code."),
    60200: ("invalid", "That phone number or code was not valid. Ask them to read it again."),
}

_client = None  # tests install a fake REST client with set_client()


def set_client(client) -> None:
    global _client
    _client = client


def to_override() -> str | None:
    """Demo only: send and check codes at the presenter's own handset. The Dev Phone is a
    Twilio number, and Verify SMS to a Twilio number is filtered (error 30038), so the
    patient's phone on file can never receive the code in the demo."""
    return config._env("VERIFY_TO_OVERRIDE")


def default_channel() -> str:
    """VERIFY_CHANNEL: sms (default) or call."""
    value = (os.getenv("VERIFY_CHANNEL") or "sms").strip().lower()
    return value if value in ("sms", "call") else "sms"


def _service():
    sid = config.verify_service_sid()
    if not sid:
        return None
    if _client is not None:
        return _client.verify.v2.services(sid)
    from app.twilio.gateway import get_gateway

    return get_gateway().client().verify.v2.services(sid)


def _emit(conversation_id: str | None, type: str, label: str, payload: dict) -> None:
    with new_session() as session:
        emit(session, conversation_id, type, "verify", label, payload)
        session.commit()


def _error(exc: Exception) -> dict:
    code = getattr(exc, "code", None)
    log.warning("verify failed error=%s code=%s", type(exc).__name__, code)
    error, message = ERRORS.get(
        code, ("verify_error", "Verification is not working right now. Offer the front desk.")
    )
    return {"ok": False, "error": error, "message": message}


def start(to: str, channel: str | None = None, conversation_id: str | None = None) -> dict:
    """Send a code. `to` is the phone on file unless VERIFY_TO_OVERRIDE is set."""
    service = _service()
    if service is None:
        return UNAVAILABLE
    to = to_override() or to
    channel = channel or default_channel()
    try:
        verification = service.verifications.create(to=to, channel=channel)
    except Exception as exc:
        result = _error(exc)
        _emit(conversation_id, "verify.sent", "Code not sent",
              {"channel": channel, "status": "failed", "reason": result["error"]})  # fmt: skip
        return result
    _emit(conversation_id, "verify.sent", "Code sent",
          {"channel": channel, "status": verification.status})  # fmt: skip
    return {"ok": True, "status": verification.status, "sent_to": f"the phone ending in {to[-4:]}"}


def check(to: str, code: str, conversation_id: str | None = None) -> dict:
    """Check a code the patient read back. A wrong code comes back as status pending."""
    service = _service()
    if service is None:
        return UNAVAILABLE
    to = to_override() or to
    digits = "".join(ch for ch in str(code) if ch.isdigit())
    try:
        result = service.verification_checks.create(to=to, code=digits)
    except Exception as exc:
        out = _error(exc)
        _emit(conversation_id, "verify.checked", "Code check failed",
              {"status": "failed", "verified": False, "reason": out["error"]})  # fmt: skip
        return out
    ok = result.status == "approved"
    _emit(conversation_id, "verify.checked", "Code checked",
          {"status": result.status, "verified": ok})  # fmt: skip
    if ok:
        return {"ok": True, "verified": True, "status": result.status}
    return {"ok": True, "verified": False, "status": result.status,
            "message": "That code did not match. Ask them to read it again."}  # fmt: skip


def approve_for_test(to: str, conversation_id: str) -> dict:
    """AUTOMATED CALL TESTS ONLY (run by the orchestrator's scripts). A scripted caller cannot
    read an SMS, so this approves the pending verification through the API and records the
    same verify.checked event a real check would. Never exposed as an agent tool or a route."""
    service = _service()
    if service is None:
        return UNAVAILABLE
    to = to_override() or to
    verification = service.verifications(to).update(status="approved")
    _emit(conversation_id, "verify.checked", "Code approved (test)",
          {"status": verification.status, "verified": verification.status == "approved"})  # fmt: skip
    return {"ok": True, "status": verification.status}


def approved(session: Session, conversation_id: str) -> bool:
    """True once this conversation has an approved code check on record."""
    rows = session.exec(
        select(Event).where(
            Event.conversation_id == conversation_id, Event.type == "verify.checked"
        )
    ).all()
    return any((row.payload or {}).get("verified") for row in rows)
