"""POST /bland/webhook/post-call: store the call record, classify the outcome, emit call.completed.

Payload fields: https://docs.bland.ai/tutorials/post-call-webhooks.md. Authentication accepts
either the documented `X-Webhook-Signature` (HMAC-SHA256 hex of the body, see
tutorials/webhook-signing.md; needs BLAND_WEBHOOK_SECRET) or a `token` query parameter equal to
BLAND_TOOL_SECRET. With neither configured the endpoint refuses everything.
"""

import hashlib
import hmac
import json
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import Session, select

from app.bland import settings
from app.bland.models import BlandCall
from app.db import get_session
from app.models import Event
from app.services.audit import audit
from app.services.events import emit

router = APIRouter(prefix="/webhook", tags=["bland-webhook"])

OUTCOMES = (
    "booked",
    "rescheduled",
    "cancelled",
    "answered_question",
    "transferred_urgent",
    "transferred_request",
    "abandoned",
)


def _signature_ok(secret: str, raw: bytes, header: str) -> bool:
    candidates = {raw}
    try:  # the docs example signs JSON.stringify(req.body), i.e. compact separators
        candidates.add(json.dumps(json.loads(raw), separators=(",", ":")).encode())
    except ValueError:
        pass
    return any(
        secrets.compare_digest(
            hmac.new(secret.encode(), c, hashlib.sha256).hexdigest().encode(), header.encode()
        )
        for c in candidates
    )


def authenticate(raw: bytes, signature: str | None, token: str | None) -> None:
    sig_secret, shared = settings.webhook_secret(), settings.tool_secret()
    if not sig_secret and not shared:
        raise HTTPException(503, "Bland webhook is disabled: no webhook secret configured.")
    if sig_secret and signature and _signature_ok(sig_secret, raw, signature):
        return
    if shared and token and secrets.compare_digest(token.encode(), shared.encode()):
        return
    raise HTTPException(401, "Invalid webhook credentials.")


def _event_types(session: Session, call_id: str) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for ev in session.exec(select(Event).where(Event.conversation_id == call_id)).all():
        out.setdefault(ev.type, []).append(ev.payload or {})
    return out


def classify(payload: dict, events: dict[str, list[dict]]) -> str:
    """Outcome from what actually happened in the system (events), then Bland's own signals.

    Precedence: urgent transfer, requested transfer, rescheduled, booked, cancelled,
    answered_question, abandoned.
    """
    tags = " ".join(payload.get("pathway_tags") or []).lower()
    handoffs = events.get("handoff.requested", [])
    if any("urgent" in (h.get("reason") or "").lower() for h in handoffs) or "urgent" in tags:
        return "transferred_urgent"
    if handoffs or payload.get("transferred_to"):
        return "transferred_request"
    if "appointment.rescheduled" in events:
        return "rescheduled"
    if "appointment.booked" in events:
        return "booked"
    if "appointment.cancelled" in events:
        return "cancelled"
    if "knowledge base" in tags or "question" in tags:
        return "answered_question"
    return "abandoned"


def _duration_seconds(payload: dict) -> float | None:
    corrected = payload.get("corrected_duration")  # seconds, a string per the docs example
    try:
        if corrected is not None:
            return float(corrected)
        if payload.get("call_length") is not None:
            return round(float(payload["call_length"]) * 60, 1)  # call_length is minutes
    except (TypeError, ValueError):
        pass
    return None


@router.post("/post-call")
async def post_call(
    request: Request, session: Session = Depends(get_session), token: str | None = None
):
    raw = await request.body()
    authenticate(raw, request.headers.get("x-webhook-signature"), token)
    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(400, "Body must be JSON.") from None
    call_id = payload.get("call_id")
    if not call_id:
        raise HTTPException(422, "call_id is required.")

    outcome = classify(payload, _event_types(session, call_id))
    fields = {
        "inbound": payload.get("inbound"),
        "status": payload.get("status"),
        "completed": payload.get("completed"),
        "answered_by": payload.get("answered_by"),
        "duration_s": _duration_seconds(payload),
        "disposition_tag": payload.get("disposition_tag"),
        "summary": payload.get("summary"),
        "concatenated_transcript": payload.get("concatenated_transcript"),
        "transcripts": payload.get("transcripts") or [],
        "pathway_tags": payload.get("pathway_tags") or [],
        "recording_url": payload.get("recording_url"),
        "transferred_to_present": bool(payload.get("transferred_to")),
        "call_metadata": payload.get("metadata") or {},
        "outcome": outcome,
    }
    row = session.exec(select(BlandCall).where(BlandCall.call_id == call_id)).first()
    replay = row is not None
    if row:
        for k, v in fields.items():
            setattr(row, k, v)
    else:
        row = BlandCall(call_id=call_id, **fields)
    session.add(row)
    session.flush()
    audit(session, "webhook:bland", "post_call", "Call", call_id, call_id)
    emit(
        session,
        call_id,
        "call.completed",
        "post-call",
        f"Call completed: {outcome}",
        {
            "call_id": call_id,
            "status": row.status,
            "duration_s": row.duration_s,
            "disposition_tag": row.disposition_tag,
            "outcome": outcome,
            "has_recording": bool(row.recording_url),
        },
    )
    session.commit()
    return {"ok": True, "call_id": call_id, "outcome": outcome, "updated": replay}
