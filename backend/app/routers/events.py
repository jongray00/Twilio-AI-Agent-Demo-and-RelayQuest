import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from app.db import get_session, new_session
from app.services.events import broker, event_to_dict, list_events
from app.timeutil import parse_when

router = APIRouter(tags=["events"])
KEEPALIVE_SECONDS = 15


@router.get("/events")
def get_events(
    conversation_id: str | None = None,
    since: str | None = None,
    session: Session = Depends(get_session),
):
    try:
        since_dt = parse_when(since) if since else None
    except ValueError as exc:
        raise HTTPException(400, "since must be an ISO 8601 timestamp") from exc
    events = [event_to_dict(e) for e in list_events(session, conversation_id, since_dt)]
    session.commit()
    return {"conversation_id": conversation_id, "count": len(events), "events": events}


def _backlog(conversation_id: str | None) -> list[dict]:
    with new_session() as s:
        rows = [event_to_dict(e) for e in list_events(s, conversation_id)]
        s.commit()
        return rows


def _sse(ev: dict) -> str:
    return f"id: {ev['id']}\nevent: {ev['type']}\ndata: {json.dumps(ev)}\n\n"


@router.get("/events/stream")
async def stream_events(request: Request, conversation_id: str | None = None, replay: bool = False):
    """Server-Sent Events. replay=true first sends the conversation's existing events."""
    queue = broker.subscribe(conversation_id)

    async def gen():
        last_id = 0
        try:
            yield ": connected\n\n"
            if replay:
                for ev in await run_in_threadpool(_backlog, conversation_id):
                    last_id = max(last_id, ev["id"])
                    yield _sse(ev)
            while True:
                if await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=KEEPALIVE_SECONDS)
                except TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                if ev["id"] <= last_id:
                    continue
                yield _sse(ev)
        finally:
            broker.unsubscribe(queue)

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
