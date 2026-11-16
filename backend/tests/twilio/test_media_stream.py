"""Media Streams echo: frames come back on the right streamSid, events are written, stop closes."""

import base64
import json

import pytest
from sqlmodel import select
from starlette.websockets import WebSocketDisconnect

from app.models import Event
from app.twilio import media_stream

SID, CALL = "MZ" + "1" * 32, "CA" + "2" * 32


def _start():
    return json.dumps(
        {
            "event": "start",
            "streamSid": SID,
            "start": {
                "streamSid": SID,
                "callSid": CALL,
                "mediaFormat": {"encoding": "audio/x-mulaw", "sampleRate": 8000, "channels": 1},
            },
        }
    )


def _frame(i: int) -> str:
    payload = base64.b64encode(bytes([i % 256]) * 160).decode()  # 160 bytes = 20 ms of mu-law
    return json.dumps({"event": "media", "streamSid": SID, "media": {"track": "inbound", "payload": payload}})


def _events(session, type_):
    return session.exec(select(Event).where(Event.type == type_)).all()


def test_twiml_connects_a_stream(tclient):
    r = tclient.post("/twilio/stream/twiml", data={"CallSid": CALL})
    assert r.status_code == 200
    assert "<Say>" in r.text
    assert 'url="wss://demo.example.test/twilio/stream/ws"' in r.text


def test_twiml_rejects_unsigned_request(client):
    assert client.post("/twilio/stream/twiml", data={}).status_code == 403


def test_frames_echo_with_mark_and_events(tclient, session, monkeypatch):
    monkeypatch.setattr(media_stream, "ECHO_DELAY", 0.0)
    with tclient.websocket_connect("/twilio/stream/ws") as ws:
        ws.send_text(json.dumps({"event": "connected", "protocol": "Call", "version": "1.0.0"}))
        ws.send_text(_start())
        for i in range(media_stream.MARK_EVERY):
            ws.send_text(_frame(i))
            out = ws.receive_json()
            assert out["event"] == "media" and out["streamSid"] == SID
            assert base64.b64decode(out["media"]["payload"]) == bytes([i]) * 160
        assert ws.receive_json() == {"event": "mark", "streamSid": SID, "mark": {"name": "echo-50"}}
        ws.send_text(json.dumps({"event": "stop", "streamSid": SID}))
        with pytest.raises(WebSocketDisconnect):
            ws.receive_text()
    started, stopped = _events(session, "stream.started"), _events(session, "stream.stopped")
    assert started[0].conversation_id == f"call-{CALL}" and started[0].payload == {"kind": "mulaw/8000"}
    assert stopped[0].payload["count"] == media_stream.MARK_EVERY


def test_default_delay_holds_frames_back(tclient, session):
    with tclient.websocket_connect("/twilio/stream/ws") as ws:
        ws.send_text(_start())
        for i in range(3):
            ws.send_text(_frame(i))
        ws.send_text(json.dumps({"event": "stop", "streamSid": SID}))
        with pytest.raises(WebSocketDisconnect):  # nothing was due yet, so the first reply is the close
            ws.receive_text()
    assert _events(session, "stream.stopped")[0].payload["count"] == 3


def test_session_is_capped(tclient, session, monkeypatch):
    monkeypatch.setattr(media_stream, "MAX_SECONDS", 0.3)
    with tclient.websocket_connect("/twilio/stream/ws") as ws:
        ws.send_text(_start())
        with pytest.raises(WebSocketDisconnect):
            ws.receive_text()
    assert _events(session, "stream.stopped")[0].payload["count"] == 0
