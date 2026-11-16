"""Live event feed: what Twilio itself reports, alongside what our webhooks emit.

Two sources:
  - the main number's StatusCallback (signed form POST)        -> POST /twilio/feed/call-status
  - Event Streams webhook sink (signed JSON array of CloudEvents) -> POST /twilio/feed/event-stream

Event Streams delivers late and out of order, so Event.t is the CloudEvent's own time, not the
arrival time. Field names come from payloads captured on the real account.
"""

import json
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request
from sqlmodel import Session, select
from twilio.request_validator import RequestValidator

from app.db import get_session
from app.models import Event
from app.services.events import _PENDING, emit
from app.timeutil import iso_utc_ms
from app.twilio import config
from app.twilio.models import SmsMessage
from app.twilio.signature import reject, signed_url, verify_twilio_signature

router = APIRouter()


def _event_time(ce: dict) -> datetime | None:
    """CloudEvent time as naive UTC (how Event.t is stored), or None when absent or malformed."""
    try:
        dt = datetime.fromisoformat(ce["time"].replace("Z", "+00:00"))
    except (KeyError, ValueError, AttributeError):
        return None
    return dt.astimezone(UTC).replace(tzinfo=None)


def emit_at(session: Session, t: datetime | None, *args, **kwargs) -> Event:
    """emit() with an explicit event time. emit() stamps now, so fix the row and the copy it
    queued for subscribers; both are written before the caller commits."""
    ev = emit(session, *args, **kwargs)
    if t is not None:
        ev.t = t
        session.flush()
        session.info[_PENDING][-1]["t"] = iso_utc_ms(t)
    return ev


def _status_label(status: str, duration: str | None) -> str:
    return f"{status} {duration} s" if duration else status


# ---------- number StatusCallback ----------


@router.post("/feed/call-status")
def call_status(
    params: dict = Depends(verify_twilio_signature), session: Session = Depends(get_session)
):
    status = params.get("CallStatus", "unknown")
    sid = params.get("CallSid")
    emit(
        session, f"call-{sid}" if sid else "feed-call", "call.status", "call",
        _status_label(status, params.get("CallDuration")),
        {"status": status, "channel": "status-callback"},
    )  # fmt: skip
    session.commit()
    return {"ok": True}


# ---------- Event Streams ----------


async def verify_event_stream(request: Request) -> list:
    """Twilio signs JSON bodies as URL + ?bodySHA256=<hash of the raw body>, with no params.
    RequestValidator checks the hash and the signature given the raw body string."""
    raw = (await request.body()).decode("utf-8")
    signature = request.headers.get("X-Twilio-Signature")
    token = config.auth_token()
    url = signed_url(request.url.path, request.url.query)
    if not (token and signature and RequestValidator(token).validate(url, raw, signature)):
        raise reject(request.url.path, signature)
    events = json.loads(raw)
    return events if isinstance(events, list) else [events]


def _call_for_execution(session: Session, execution_sid: str) -> str | None:
    """A Studio execution started by a call is recorded under that call; step and end events
    carry only the execution sid, so find the started event that named it."""
    rows = session.exec(
        select(Event).where(Event.type == "studio.started").order_by(Event.id.desc()).limit(100)
    ).all()
    for row in rows:
        if (row.payload or {}).get("execution_sid") == execution_sid:
            return row.conversation_id
    return None


def _studio_conv(session: Session, d: dict) -> str:
    sid = d.get("execution_sid", "")
    started_by = d.get("started_by") or ""
    if started_by.startswith("CA"):
        return f"call-{started_by}"
    return _call_for_execution(session, sid) or f"studio-{sid}"


def _record(session: Session, ce: dict) -> bool:
    kind, d, t = ce.get("type", ""), ce.get("data") or {}, _event_time(ce)
    if kind == "com.twilio.studio.flow.execution.started":
        emit_at(
            session, t, _studio_conv(session, d), "studio.started", "studio", "Flow started",
            {"status": d.get("status"), "execution_sid": d.get("execution_sid")},
        )  # fmt: skip
    elif kind == "com.twilio.studio.flow.execution.ended":
        emit_at(
            session, t, _studio_conv(session, d), "studio.ended", "studio",
            f"Flow ended ({d.get('ended_reason', 'unknown')})", {"status": d.get("status")},
        )  # fmt: skip
    elif kind == "com.twilio.studio.flow.step.ended":
        emit_at(
            session, t, _studio_conv(session, d), "studio.step", "studio",
            f"{d.get('transitioned_from')} -> {d.get('transitioned_to')}",
            {"kind": d.get("name"), "status": "transitioned"},
        )  # fmt: skip
    elif kind.startswith("com.twilio.voice.status-callback.call"):
        p = (d.get("request") or {}).get("parameters") or {}
        sid = p.get("CallSid")
        status = p.get("CallStatus") or kind.rsplit(".", 1)[-1]
        emit_at(
            session, t, f"call-{sid}" if sid else "feed-call", "call.status", "call",
            _status_label(status, p.get("CallDuration")),
            {"status": status, "channel": "event-streams"},
        )  # fmt: skip
    elif kind.startswith("com.twilio.messaging.message"):
        status = str(d.get("messageStatus") or kind.rsplit(".", 1)[-1]).lower()
        sid = d.get("messageSid")
        known = session.exec(select(SmsMessage).where(SmsMessage.sid == sid)).first()
        conv = known.conversation_id if known and known.conversation_id else f"sms-{sid}"
        emit_at(session, t, conv, "sms.status", "messaging", status, {"status": status})
    else:
        return False
    return True


@router.post("/feed/event-stream")
def event_stream(events: list = Depends(verify_event_stream), session: Session = Depends(get_session)):
    recorded = sum(_record(session, ce) for ce in events if isinstance(ce, dict))
    session.commit()
    return {"ok": True, "received": len(events), "recorded": recorded}
