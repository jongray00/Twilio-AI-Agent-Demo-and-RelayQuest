"""Visitor usage limits, vendor-neutral: a daily ceiling (chat turns plus calls per UTC day) that
puts the demo to rest for everyone, a separate daily ceiling on calls alone (a call costs far more
than a chat turn), and a per-visitor hourly call cap. Counters live in the
database so a restart does not reset them; they reset when the UTC date changes.
"""

import os
from datetime import datetime, timedelta

from sqlmodel import Session, func, select

from app.models import DemoUsage, VisitorCall
from app.timeutil import utcnow

DEFAULT_CEILING = 1000
DEFAULT_CALL_CEILING = 150
CALLS_PER_HOUR = 3
REST_TEXT = "The live demo is resting. Here is a recorded run."
CALL_LIMIT_TEXT = "You've reached the call limit for this demo. Please try again later."
REST_CALL_TEXT = "The live demo is resting. Please try again later."
CALLS_FULL_TEXT = "The live demo has used its calls for today. You can still chat with Ava."

clock = utcnow  # tests replace this to move time


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


def ceiling() -> int:
    return _env_int("VISITOR_DAILY_CEILING", DEFAULT_CEILING)


def call_ceiling() -> int:
    return _env_int("VISITOR_DAILY_CALL_CEILING", DEFAULT_CALL_CEILING)


def today(now: datetime | None = None) -> str:
    return (now or clock()).date().isoformat()


def _row(session: Session) -> DemoUsage:
    day = today()
    row = session.get(DemoUsage, day)
    if row is None:
        row = DemoUsage(day=day)
        session.add(row)
        session.flush()
    return row


def used_today(session: Session) -> int:
    row = session.get(DemoUsage, today())
    return (row.turns + row.calls) if row else 0


def resting(session: Session) -> bool:
    return used_today(session) >= ceiling()


def calls_full(session: Session) -> bool:
    """Every visitor's calls today reached the daily call ceiling (chat keeps working)."""
    row = session.get(DemoUsage, today())
    return (row.calls if row else 0) >= call_ceiling()


def count_turn(session: Session) -> None:
    row = _row(session)
    row.turns += 1
    session.add(row)
    session.commit()


def calls_last_hour(session: Session, visitor_id: str) -> int:
    since = clock() - timedelta(hours=1)
    return session.exec(
        select(func.count())
        .select_from(VisitorCall)
        .where(VisitorCall.visitor_id == visitor_id, VisitorCall.at > since)
    ).one()


def voice_allowed(session: Session, visitor_id: str | None) -> bool:
    if resting(session) or calls_full(session):
        return False
    return visitor_id is None or calls_last_hour(session, visitor_id) < CALLS_PER_HOUR


def refusal(session: Session, visitor_id: str) -> str:
    """Why a visitor call is refused, worded for who tripped it: only the per-visitor cap says "you"."""
    if resting(session):
        return REST_CALL_TEXT
    if calls_full(session):
        return CALLS_FULL_TEXT
    return CALL_LIMIT_TEXT


def count_call(session: Session, visitor_id: str, call_sid: str) -> bool:
    """Count a visitor call as it starts. False (and nothing counted) when it is over a cap. A
    repeated call sid is the same call and passes."""
    if session.exec(select(VisitorCall).where(VisitorCall.call_sid == call_sid)).first():
        return True
    if not voice_allowed(session, visitor_id):
        return False
    session.add(VisitorCall(visitor_id=visitor_id, call_sid=call_sid, at=clock()))
    row = _row(session)
    row.calls += 1
    session.add(row)
    session.commit()
    return True
