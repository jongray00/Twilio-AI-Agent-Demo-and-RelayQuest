"""Visitor API, mounted at /twilio/visitor.

An anonymous browser keeps a random visitor id. Each id owns a cloned synthetic Maria (see
app.services.visitors) and a Conversations identity `visitor_<id>`. Everything a visitor reads
(events, handoff) is limited to the conversations linked to that id. The identity is a server
decision: the webhook maps the Conversations author back to the visitor, never a parameter.
No texting anywhere in this module.
"""

import logging
import time

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlmodel import Session, select

from app.db import get_session
from app.models import Event, Handoff
from app.services import limits, visitors
from app.services.demo_state import (
    DEMO_PATIENTS,
    LimitError,
    api_error,
    disabled_response,
    enabled,
    patient_label,
    store,
)
from app.services.metrics import display_events, scrub
from app.timeutil import parse_when, utcnow
from app.twilio import config, interactive, web
from app.twilio.crm import ACCOUNT_BASE
from app.twilio.gateway import get_gateway

log = logging.getLogger(__name__)

router = APIRouter(prefix="/visitor", tags=["twilio-visitor"])

PREFIX = "visitor_"
MAX_EVENTS = 500
PURGE_EVERY_S = 300.0  # expired clones are swept at most this often, from /start
_purge: dict = {"at": None}


def _purge_expired(session: Session) -> None:
    """Remove visitor clones idle for more than a day, at most once per PURGE_EVERY_S."""
    now = time.monotonic()
    if _purge["at"] is not None and now - _purge["at"] < PURGE_EVERY_S:
        return
    _purge["at"] = now
    try:
        removed = visitors.purge_expired(session, utcnow())
        if removed:
            log.info("purged %d expired visitor clones", removed)
    except Exception as exc:  # noqa: BLE001 - a failed sweep must never block a visitor
        log.warning("visitor purge failed: %s", type(exc).__name__)
        session.rollback()


def visitor_identity(visitor_id: str) -> str:
    return f"{PREFIX}{visitor_id}"


def visitor_from_identity(identity: str | None) -> str | None:
    """The visitor id inside `visitor_<id>` or `client:visitor_<id>`, else None."""
    value = (identity or "").removeprefix("client:")
    if not value.startswith(PREFIX):
        return None
    vid = value[len(PREFIX) :]
    return vid if visitors.VISITOR_ID.fullmatch(vid) else None


def is_visitor_conversation(session: Session, conversation_id: str | None) -> bool:
    """True when the conversation was opened for a visitor (the one predicate chat code asks)."""
    return bool(conversation_id) and visitors.visitor_for_conversation(session, conversation_id) is not None


def _bad_visitor():
    return api_error(400, "bad_visitor", "That visitor id is not valid.")


def _valid(visitor_id: str | None) -> bool:
    return isinstance(visitor_id, str) and visitors.VISITOR_ID.fullmatch(visitor_id) is not None


class StartRequest(BaseModel):
    visitor_id: str


@router.post("/start")
def start(req: StartRequest, session: Session = Depends(get_session)):
    """Sign the visitor in: their own Maria, a token, and a Conversation Ava greets them in."""
    if not _valid(req.visitor_id):
        return _bad_visitor()
    if off := disabled_response():
        return off
    if missing := web.missing_config():
        return api_error(503, "not_configured", "Missing settings: " + ", ".join(missing) + ".")
    _purge_expired(session)
    if limits.resting(session):  # the daily ceiling: no new tokens for anyone
        session.commit()
        return api_error(429, "resting", limits.REST_TEXT)
    patient = visitors.get_or_create(session, req.visitor_id, utcnow())
    visitors.touch(session, req.visitor_id, utcnow())  # an active visitor is never purged mid-visit
    session.commit()  # release the write lock before the Twilio REST calls below
    identity = visitor_identity(req.visitor_id)
    sess = store.create(
        web.VENDOR, "web", "maria", patient_id=patient.id, identity=identity,
        visitor_id=req.visitor_id,
    )  # fmt: skip
    try:
        store.count_message(sess)  # a start counts against the shared hourly budget
    except LimitError as exc:
        store.sessions.pop(sess.id, None)
        return api_error(429, "limit", str(exc))
    gateway = get_gateway()
    try:
        conversation_sid = gateway.open_conversation(
            identity, web.webhook_url(), f"Lakeshore visitor {sess.conversation_id}"
        )
        sess.extra["conversation_sid"] = conversation_sid
        greeting = interactive._start_text(session, sess, patient, web.web_greeting)
        if greeting:
            gateway.post_conversation_message(conversation_sid, web.BOT, greeting)
    except Exception as exc:  # noqa: BLE001 - any vendor failure reads as unavailable
        log.warning("visitor start failed: %s", type(exc).__name__)
        store.sessions.pop(sess.id, None)
        return api_error(503, "agent_unavailable", "The chat service is not available right now.")
    visitors.link_conversation(session, req.visitor_id, sess.conversation_id)
    visits = web._visits(session, patient)
    session.commit()
    return {
        "token": web.mint_token(identity),
        "identity": identity,
        "conversation_sid": conversation_sid,
        "conversation_id": sess.conversation_id,
        "patient_label": patient_label(patient),
        "account_number": str(ACCOUNT_BASE + DEMO_PATIENTS["maria"]),
        "visits": visits,
        "voice_allowed": limits.voice_allowed(session, req.visitor_id),
    }


@router.get("/events")
def events(visitor_id: str = "", since: str | None = None, session: Session = Depends(get_session)):
    """The visitor's own events, oldest first, in the same display-safe shape as /live/events."""
    if not _valid(visitor_id):
        return _bad_visitor()
    ids = visitors.conversations_for(session, visitor_id)
    if not ids:
        return {"events": []}
    q = select(Event).where(Event.conversation_id.in_(ids))
    if since:
        try:
            after = parse_when(since)
        except ValueError:
            return api_error(400, "bad_since", "since must be an ISO 8601 time.")
        q = q.where(Event.t > after)
    rows = list(session.exec(q.order_by(Event.t, Event.id)).all())[-MAX_EVENTS:]
    return {"events": display_events(session, rows)}


@router.get("/handoff")
def handoff(visitor_id: str = "", session: Session = Depends(get_session)):
    """The latest handoff reason and summary for this visitor, scrubbed."""
    if not _valid(visitor_id):
        return _bad_visitor()
    ids = visitors.conversations_for(session, visitor_id)
    row = (
        session.exec(
            select(Handoff).where(Handoff.conversation_id.in_(ids)).order_by(Handoff.id.desc())
        ).first()
        if ids
        else None
    )
    if row is None:
        return api_error(404, "no_handoff", "No handoff for this visitor yet.")
    return {"reason": row.reason, "summary": scrub(row.summary)}


CALL_LIMIT_S = 300  # matches tac_agent.CALL_LIMIT_S, the server-side cap on every visitor call
CALL_TERMINAL = {"completed", "busy", "failed", "no-answer", "canceled"}


@router.get("/call-status")
def call_status(visitor_id: str = "", session: Session = Depends(get_session)):
    """Is this visitor in a call? Ended when Twilio's status callback (set with the time limit)
    reports a final status, when the AI session ended without a handoff, or when the call is
    older than the 300 s cap, so a closed tab never leaves the next visit stuck "in call"."""
    if not _valid(visitor_id):
        return _bad_visitor()
    ids = visitors.conversations_for(session, visitor_id)
    started = (
        session.exec(
            select(Event)
            .where(Event.conversation_id.in_(ids), Event.type == "call.started")
            .order_by(Event.t.desc(), Event.id.desc())
        ).first()
        if ids
        else None
    )
    if started is None:
        return {"in_call": False, "call_sid": None, "ended_reason": None}
    call_sid = (started.payload or {}).get("call_sid")
    later = session.exec(
        select(Event).where(
            Event.conversation_id == started.conversation_id,
            Event.type.in_(("call.status", "call.ended")),
        )
    ).all()
    for ev in later:
        p = ev.payload or {}
        if ev.type == "call.status" and p.get("status") in CALL_TERMINAL:
            return {"in_call": False, "call_sid": call_sid, "ended_reason": p["status"]}
        if ev.type == "call.ended" and p.get("outcome") != "handoff":
            return {"in_call": False, "call_sid": call_sid, "ended_reason": "completed"}
    if (utcnow() - started.t).total_seconds() > CALL_LIMIT_S:
        return {"in_call": False, "call_sid": call_sid, "ended_reason": "time_limit"}
    return {"in_call": True, "call_sid": call_sid, "ended_reason": None}


@router.get("/call-transcript")
def call_transcript(visitor_id: str = "", session: Session = Depends(get_session)):
    """The visitor's latest call as transcript lines: Ava's greeting, the finished turns, and the turn in
    progress (the caller's words and Ava's reply as it streams). The page polls this during a call."""
    from app.twilio import tac_agent  # tac_agent imports this module's helpers lazily too
    from app.twilio.models import VoiceTurn

    if not _valid(visitor_id):
        return _bad_visitor()
    ids = visitors.conversations_for(session, visitor_id)
    started = (
        session.exec(
            select(Event)
            .where(Event.conversation_id.in_(ids), Event.type == "call.started")
            .order_by(Event.t.desc(), Event.id.desc())
        ).first()
        if ids
        else None
    )
    if started is None:
        return {"call_sid": None, "greeting": "", "turns": [], "live": None}
    call_sid = (started.payload or {}).get("call_sid")
    rows = session.exec(
        select(VoiceTurn).where(VoiceTurn.conversation_id == started.conversation_id).order_by(VoiceTurn.turn)
    ).all()
    turns = [{"turn": r.turn, "caller": r.caller_text, "ava": r.agent_text} for r in rows]
    c = tac_agent._CALLS.get(call_sid) if call_sid else None
    done = {t["turn"] for t in turns}
    live = (
        {"turn": c.live_turn, "caller": c.live_caller, "ava": c.live_reply}
        if c is not None and c.live_caller is not None and c.live_turn not in done
        else None
    )
    return {"call_sid": call_sid, "greeting": c.greeting if c else "", "turns": turns, "live": live}


@router.get("/status")
def status(visitor_id: str = "", session: Session = Depends(get_session)):
    """live: the demo can take visitors now. resting: the daily ceiling is reached. voice_allowed:
    false when resting or (with a visitor id) that visitor used their calls for the hour."""
    return {
        "live": enabled() and not web.missing_config(),
        "resting": limits.resting(session),
        "voice_allowed": limits.voice_allowed(session, visitor_id if _valid(visitor_id) else None),
    }
