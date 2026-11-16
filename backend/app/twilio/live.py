"""Live console API: the running transcript, and (when switched on) the controls.

Everything except /status requires the X-Admin-Token header (the console asks for it once). The
writes, switching the main line and minting a softphone token, and the handoff screen pop also
answer 404 unless LIVE_CONTROLS_ENABLED=1. Website visitors' conversations are never shown here:
the console is the presenter's view of their own calls and texts.
"""

import time
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select
from twilio.jwt.access_token import AccessToken
from twilio.jwt.access_token.grants import VoiceGrant

from app.db import get_session
from app.models import Event, Handoff, VisitorConversation
from app.routers.admin import require_admin
from app.services.metrics import display_events, scrub
from app.timeutil import iso_utc_ms, parse_when
from app.twilio import config, line
from app.twilio.models import SmsMessage, VoiceTurn
from app.twilio.ops import NON_CONVERSATIONS, SCOPE

router = APIRouter(prefix="/live", tags=["twilio-live"])
ADMIN = [Depends(require_admin)]

TOKEN_TTL = 600
MAX_ITEMS = 200
_STATUS_TTL = 10.0
_cache: dict = {"at": 0.0, "target": None}


def _require_controls() -> None:
    if not config.live_controls_enabled():
        raise HTTPException(404, "Live controls are not enabled.")


def _visitor_ids(session: Session) -> set[str]:
    return set(session.exec(select(VisitorConversation.conversation_id)).all())


@router.get("/transcript", dependencies=ADMIN)
def transcript(since: str | None = None, session: Session = Depends(get_session)):
    """Voice turns and texts, oldest first. Each voice turn is two lines (caller, agent).
    Visitor conversations are left out."""
    after = parse_when(since) if since else None
    hidden = _visitor_ids(session)
    items: list[tuple[datetime, int, dict]] = []

    def add(t, conv, channel, speaker, text):
        if text and conv not in hidden:
            item = {
                "t": iso_utc_ms(t), "conversation_id": conv, "channel": channel,
                "speaker": speaker, "text": scrub(text),
            }  # fmt: skip
            items.append((t, len(items), item))

    turns = select(VoiceTurn)
    texts = select(SmsMessage)
    if after:
        turns, texts = turns.where(VoiceTurn.t > after), texts.where(SmsMessage.t > after)
    for row in session.exec(turns).all():
        add(row.t, row.conversation_id, "voice", "patient", row.caller_text)
        add(row.t, row.conversation_id, "voice", "agent", row.agent_text)
    for row in session.exec(texts).all():
        speaker = "patient" if row.direction == "inbound" else "agent"
        add(row.t, row.conversation_id, "sms", speaker, row.body)
    items.sort(key=lambda x: (x[0], x[1]))
    return {"items": [i[2] for i in items][-MAX_ITEMS:]}


@router.get("/events", dependencies=ADMIN)
def events(since: str | None = None, limit: int = 500, session: Session = Depends(get_session)):
    """Everything the Live page shows, oldest first: the scope's conversations plus the source-level
    events (rejected signatures, line switches, CRM lookups with no call) that the operations KPIs
    leave out on purpose. Same display-safe form as /twilio/ops/events. Visitor conversations are
    left out."""
    ids = (SCOPE.member_ids(session) - _visitor_ids(session)) | NON_CONVERSATIONS
    q = select(Event).where(Event.conversation_id.in_(ids))
    if since:
        q = q.where(Event.t > parse_when(since))
    rows = list(session.exec(q.order_by(Event.t, Event.id)).all())[-max(1, min(limit, 1000)) :]
    out = display_events(session, rows)
    return {"count": len(out), "events": out}


@router.get("/status")
def status():
    controls = config.live_controls_enabled()
    target = None
    if controls:
        # One REST read per poll would be wasteful; the answer only changes when we change it.
        if time.monotonic() - _cache["at"] > _STATUS_TTL:
            try:
                _cache["target"] = line.current()
            except Exception:
                _cache["target"] = None
            _cache["at"] = time.monotonic()
        target = _cache["target"]
    return {
        "controls": controls,
        "target": target,
        "staff_client": config.front_desk_client(),
        "public_base_url_set": bool(config.public_base_url()),
    }


class TargetBody(BaseModel):
    target: str


@router.post("/target", dependencies=ADMIN)
def set_target(body: TargetBody):
    _require_controls()
    if body.target not in line.TARGETS:
        raise HTTPException(400, f"target must be one of {', '.join(line.TARGETS)}")
    try:
        result = line.point(body.target)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    _cache.update(at=time.monotonic(), target=body.target)
    return result


@router.post("/staff-token", dependencies=ADMIN)
def staff_token():
    """A short-lived Voice SDK token so the browser can ring as the front desk."""
    _require_controls()
    key, secret, account = config.api_key_sid(), config.api_key_secret(), config.account_sid()
    if not (key and secret and account):
        raise HTTPException(503, "TWILIO_API_KEY and TWILIO_API_SECRET are not configured.")
    identity = config.front_desk_client()
    token = AccessToken(account, key, secret, identity=identity, ttl=TOKEN_TTL)
    token.add_grant(VoiceGrant(incoming_allow=True))
    return {"token": token.to_jwt(), "identity": identity, "ttl": TOKEN_TTL}


@router.get("/handoff/{conversation_id}", dependencies=ADMIN)
def handoff(conversation_id: str, session: Session = Depends(get_session)):
    """The context the front desk sees when a call is handed to them (the agent desktop's screen pop).
    Gated like the softphone token, and never part of the public event feed."""
    _require_controls()
    row = session.exec(
        select(Handoff).where(Handoff.conversation_id == conversation_id).order_by(Handoff.id.desc())
    ).first()
    if row is None:
        raise HTTPException(404, "No handoff for that conversation.")
    return {"conversation_id": conversation_id, "reason": row.reason, "summary": scrub(row.summary),
            "at": iso_utc_ms(row.created_at)}  # fmt: skip
