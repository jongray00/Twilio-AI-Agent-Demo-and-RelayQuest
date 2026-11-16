"""Read-only operations endpoints, built per front end from an OpsScope.

A vendor module calls `make_ops_router(scope)` and mounts the result under its own prefix, so each
front end sees only its own conversations. These endpoints never trigger a send or a call, and they
return display-safe fields only (see app.services.metrics).
"""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import datetime, time

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from app.config import CLINIC_TZ
from app.db import get_session, new_session
from app.models import Event
from app.services.events import broker
from app.services.metrics import OpsScope, display_events, scoped_events, summary
from app.timeutil import local_to_utc, parse_when, to_local, utcnow

KEEPALIVE_SECONDS = 15
MAX_EVENTS = 500


def start_of_today() -> datetime:
    """Midnight of the current clinic day, as naive UTC."""
    day = to_local(utcnow()).date()
    return local_to_utc(datetime.combine(day, time(0), CLINIC_TZ))


def _since(value: str | None) -> datetime:
    if not value:
        return start_of_today()
    try:
        return parse_when(value)
    except ValueError as exc:
        raise HTTPException(400, "since must be an ISO 8601 timestamp") from exc


def _sse(ev: dict) -> str:
    # No `event:` line, so a browser EventSource delivers every frame to onmessage.
    return f"id: {ev['id']}\ndata: {json.dumps(ev)}\n\n"


def _display_one(scope: OpsScope, ev: dict, known: set[str]) -> dict | None:
    """Worker-thread step for the stream: scope check, then the display-safe form of one event."""
    with new_session() as s:
        if not scope.accepts(ev, known, s):
            return None
        row = s.get(Event, ev["id"])
        return display_events(s, [row])[0] if row else None


Aliases = Callable[[], dict[str, str]]  # stored conversation id -> id shown to clients


async def event_stream(
    scope: OpsScope,
    queue: asyncio.Queue,
    disconnected: Callable[[], Awaitable[bool]],
    keepalive: float = KEEPALIVE_SECONDS,
    conversation_id: str | None = None,
    aliases: Aliases | None = None,
) -> AsyncIterator[str]:
    """SSE frames for each event the queue delivers that belongs to the scope (and, when given,
    to one conversation, named by its displayed id)."""
    known: set[str] = set()
    yield ": connected\n\n"
    while True:
        if await disconnected():
            break
        try:
            ev = await asyncio.wait_for(queue.get(), timeout=keepalive)
        except TimeoutError:
            yield ": keepalive\n\n"
            continue
        safe = await run_in_threadpool(_display_one, scope, ev, known)
        if safe:
            _rename(safe, aliases() if aliases else {})
            if conversation_id and safe["conversation_id"] != conversation_id:
                continue
            yield _sse(safe)


def _rename(ev: dict, mapping: dict[str, str]) -> dict:
    ev["conversation_id"] = mapping.get(ev["conversation_id"], ev["conversation_id"])
    return ev


def make_ops_router(scope: OpsScope, aliases: Aliases | None = None) -> APIRouter:
    """`aliases` maps a stored conversation id to the id clients see and filter by (an
    interactive session's own id), so one session can be followed under a single name."""
    router = APIRouter(prefix="/ops", tags=[f"{scope.name}-ops"])

    def stored_id(conversation_id: str | None) -> str | None:
        if conversation_id and aliases:
            reverse = {shown: stored for stored, shown in aliases().items()}
            return reverse.get(conversation_id, conversation_id)
        return conversation_id

    @router.get("/summary")
    def get_summary(
        since: str | None = None,
        conversation_id: str | None = None,
        session: Session = Depends(get_session),
    ):
        """Counts since `since` (default: the start of today, clinic time), optionally for one
        conversation."""
        if conversation_id:
            stored = stored_id(conversation_id)
            ids = {stored} & scope.member_ids(session)
            return {"scope": scope.name, **summary(session, ids, _since(since))}
        return {"scope": scope.name, **summary(session, scope, _since(since))}

    @router.get("/events")
    def get_events(
        since: str | None = None,
        conversation_id: str | None = None,
        limit: int = 200,
        session: Session = Depends(get_session),
    ):
        """Display-safe events of this front end, oldest first (the newest `limit`)."""
        rows = scoped_events(
            session,
            scope,
            _since(since),
            stored_id(conversation_id),
            max(1, min(limit, MAX_EVENTS)),
        )
        mapping = aliases() if aliases else {}
        events = [_rename(e, mapping) for e in display_events(session, rows)]
        return {"scope": scope.name, "count": len(events), "events": events}

    @router.get("/stream")
    async def stream(request: Request, conversation_id: str | None = None):
        """Server-Sent Events: each new event of this front end, display-safe. With
        `conversation_id`, only that conversation's events."""
        queue = broker.subscribe(None)

        async def gen():
            try:
                async for frame in event_stream(
                    scope,
                    queue,
                    request.is_disconnected,
                    conversation_id=conversation_id,
                    aliases=aliases,
                ):
                    yield frame
            finally:
                broker.unsubscribe(queue)

        return StreamingResponse(
            gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router
