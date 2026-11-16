"""Media Streams sample (Capstone B, Path 1 version): a one-second echo over a raw audio WebSocket.

`<Connect><Stream>` forks the call audio to this server as an ordered WebSocket of 20 ms frames,
base64 mu-law, 8 kHz, mono. The handler sends the same frames back one second later on the same
streamSid, so the caller hears themselves. That proves bidirectional raw audio with no STT or TTS.

What Twilio abstracts here: PSTN connectivity, carrier codecs and transcoding (whatever the
carrier leg used, we only see mu-law 8 kHz), and jitter buffering. The app never sees packets,
RTP or SIP, only JSON messages in order.

What you still own in this model, which ConversationRelay would take over: speech-to-text, text-to-
speech, turn detection, barge-in (clearing queued outbound audio when the caller talks), and the
latency budget end to end. The echo is the smallest honest example of that boundary.

Protocol: connected, start (streamSid, callSid, mediaFormat), media (payload), mark, stop.
"""

import asyncio
import base64
import json
import logging
import time
from collections import deque

from fastapi import APIRouter, Depends, Response, WebSocket
from starlette.concurrency import run_in_threadpool
from starlette.websockets import WebSocketDisconnect
from twilio.twiml.voice_response import VoiceResponse

from app.db import new_session
from app.services.events import emit
from app.twilio import config
from app.twilio.signature import verify_twilio_signature, verify_ws_signature

log = logging.getLogger(__name__)

router = APIRouter(prefix="/stream")

ECHO_DELAY = 1.0  # seconds between hearing a frame and playing it back
MAX_SECONDS = 60.0  # hard cap on one stream session
MARK_EVERY = 50  # one mark per second of echoed audio (50 frames of 20 ms)
FORMAT = "mulaw/8000"
INTRO = "This is the Lakeshore Family Health media stream demo. Speak, and you will hear yourself one second later."


@router.post("/twiml")
async def stream_twiml(_params: dict = Depends(verify_twilio_signature)) -> Response:
    resp = VoiceResponse()
    resp.say(INTRO)
    resp.connect().stream(url=config.public_ws_url("/twilio/stream/ws"))
    return Response(str(resp), media_type="application/xml")


def _emit(call_sid: str, type_: str, label: str, payload: dict) -> None:
    with new_session() as session:
        emit(session, f"call-{call_sid}", type_, "media-stream", label, payload)
        session.commit()


@router.websocket("/ws")
async def stream_ws(websocket: WebSocket, _=Depends(verify_ws_signature)) -> None:
    await websocket.accept()
    deadline = time.monotonic() + MAX_SECONDS
    stream_sid = call_sid = None
    frames = echoed = 0
    pending: deque[tuple[float, str]] = deque()  # (arrival time, base64 payload)
    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            try:
                raw = await asyncio.wait_for(websocket.receive_text(), remaining)
            except TimeoutError:
                break
            msg = json.loads(raw)
            kind = msg.get("event")
            if kind == "start":
                stream_sid = msg["start"]["streamSid"]
                call_sid = msg["start"].get("callSid") or stream_sid
                fmt = msg["start"].get("mediaFormat", {})
                log.info("stream %s started: %s", stream_sid, fmt)
                await run_in_threadpool(
                    _emit, call_sid, "stream.started", "Media stream started", {"kind": FORMAT}
                )
            elif kind == "media" and stream_sid:
                frames += 1
                now = time.monotonic()
                pending.append((now, msg["media"]["payload"]))
                while pending and pending[0][0] + ECHO_DELAY <= now:
                    _, payload = pending.popleft()
                    base64.b64decode(payload)  # a frame that is not base64 is a protocol error
                    await websocket.send_json(
                        {"event": "media", "streamSid": stream_sid, "media": {"payload": payload}}
                    )
                    echoed += 1
                    if echoed % MARK_EVERY == 0:
                        await websocket.send_json(
                            {"event": "mark", "streamSid": stream_sid, "mark": {"name": f"echo-{echoed}"}}
                        )
            elif kind == "mark":
                log.info("mark reached: %s", msg.get("mark", {}).get("name"))
            elif kind == "stop":
                break
            # "connected" needs no reply
    except WebSocketDisconnect:
        pass
    finally:
        if call_sid:
            await run_in_threadpool(
                _emit, call_sid, "stream.stopped", "Media stream stopped",
                {"count": frames, "kind": FORMAT},
            )  # fmt: skip
        try:
            await websocket.close()
        except RuntimeError:  # already closed by the peer
            pass
