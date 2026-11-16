"""Event emission plus a small in-process pub/sub used by the SSE stream.

Events are written in the caller's transaction and published only after it commits,
so subscribers never see events from rolled-back work.
"""

import asyncio
import threading

from sqlalchemy import event as sa_event
from sqlalchemy.orm import Session as SASession
from sqlmodel import Session, select

from app.models import Event
from app.timeutil import iso_utc_ms, utcnow

_PENDING = "pending_events"


def event_to_dict(ev: Event) -> dict:
    return {
        "id": ev.id,
        "conversation_id": ev.conversation_id,
        "t": iso_utc_ms(ev.t),
        "type": ev.type,
        "component": ev.component,
        "label": ev.label,
        "payload": ev.payload or {},
    }


def emit(
    session: Session,
    conversation_id: str | None,
    type: str,
    component: str,
    label: str,
    payload: dict | None = None,
) -> Event:
    ev = Event(
        conversation_id=conversation_id,
        t=utcnow(),
        type=type,
        component=component,
        label=label,
        payload=payload or {},
    )
    session.add(ev)
    session.flush()
    session.info.setdefault(_PENDING, []).append(event_to_dict(ev))
    return ev


def list_events(session: Session, conversation_id: str | None, since=None) -> list[Event]:
    q = select(Event)
    if conversation_id:
        q = q.where(Event.conversation_id == conversation_id)
    if since is not None:
        q = q.where(Event.t > since)
    return list(session.exec(q.order_by(Event.t, Event.id)).all())


class Broker:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subs: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue, str | None]] = []

    def subscribe(self, conversation_id: str | None) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        with self._lock:
            self._subs.append((asyncio.get_running_loop(), q, conversation_id))
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        with self._lock:
            self._subs = [s for s in self._subs if s[1] is not q]

    def publish(self, ev: dict) -> None:
        with self._lock:
            subs = list(self._subs)
        for loop, q, conv in subs:
            if conv is None or conv == ev["conversation_id"]:
                try:
                    loop.call_soon_threadsafe(q.put_nowait, ev)
                except RuntimeError:  # loop already closed
                    self.unsubscribe(q)


broker = Broker()


@sa_event.listens_for(SASession, "after_commit")
def _publish_after_commit(session):
    for ev in session.info.pop(_PENDING, []):
        broker.publish(ev)


@sa_event.listens_for(SASession, "after_rollback")
def _drop_after_rollback(session):
    session.info.pop(_PENDING, None)
