"""Live console API: scrubbed transcript, status, and the controls gate."""

import pytest
from twilio.jwt import Jwt

from app.twilio import line, live
from app.twilio.models import SmsMessage, VoiceTurn
from tests.conftest import ADMIN


@pytest.fixture(autouse=True)
def reset_cache():
    live._cache.update(at=0.0, target=None)


def seed(session):
    session.add(VoiceTurn(conversation_id="call-CA1", turn=1, caller_text="Call me at +1 949 541 6116",
                          agent_text="Sure, Maria.", latency_ms=500, gen_ms=300))
    session.add(SmsMessage(conversation_id="sms-1", direction="outbound", body="Your visit is 2026-11-20", status="sent"))


def test_transcript_is_scrubbed_and_ordered(client, session):
    seed(session)
    items = client.get("/twilio/live/transcript", headers=ADMIN).json()["items"]
    assert [(i["channel"], i["speaker"]) for i in items] == [("voice", "patient"), ("voice", "agent"), ("sms", "agent")]
    text = " ".join(i["text"] for i in items)
    assert "949" not in text and "2026-11-20" not in text and "[redacted]" in text
    assert client.get("/twilio/live/transcript", params={"since": "2999-01-01"}, headers=ADMIN).json() == {"items": []}


def test_status_without_controls(client, monkeypatch):
    monkeypatch.delenv("LIVE_CONTROLS_ENABLED", raising=False)
    monkeypatch.delenv("FRONT_DESK_CLIENT", raising=False)
    body = client.get("/twilio/live/status").json()
    assert body == {"controls": False, "target": None, "staff_client": "front_desk", "public_base_url_set": True}


def test_writes_are_404_unless_enabled(client, monkeypatch):
    monkeypatch.delenv("LIVE_CONTROLS_ENABLED", raising=False)
    assert client.post("/twilio/live/target", json={"target": "raw"}, headers=ADMIN).status_code == 404
    assert client.post("/twilio/live/staff-token", headers=ADMIN).status_code == 404


def test_target_switches_the_line_when_enabled(client, monkeypatch):
    monkeypatch.setenv("LIVE_CONTROLS_ENABLED", "1")
    calls = []
    monkeypatch.setattr(line, "point", lambda t: calls.append(t) or {"target": t, "voice_url": "u"})
    assert client.post("/twilio/live/target", json={"target": "raw"}, headers=ADMIN).json()["target"] == "raw"
    assert client.post("/twilio/live/target", json={"target": "nope"}, headers=ADMIN).status_code == 400
    assert calls == ["raw"]
    assert client.get("/twilio/live/status").json()["target"] == "raw"


def test_staff_token_is_a_voice_token_for_the_front_desk(client, monkeypatch):
    monkeypatch.setenv("LIVE_CONTROLS_ENABLED", "1")
    monkeypatch.setenv("FRONT_DESK_CLIENT", "desk1")
    monkeypatch.delenv("TWILIO_API_KEY", raising=False)
    monkeypatch.delenv("TWILIO_API_KEY_SID", raising=False)
    assert client.post("/twilio/live/staff-token", headers=ADMIN).status_code == 503  # no API key yet
    monkeypatch.setenv("TWILIO_API_KEY", "SK" + "1" * 32)
    monkeypatch.setenv("TWILIO_API_SECRET", "secret-for-tests-secret-for-tests")
    body = client.post("/twilio/live/staff-token", headers=ADMIN).json()
    assert body["identity"] == "desk1" and body["ttl"] == 600
    claims = Jwt.from_jwt(body["token"], "secret-for-tests-secret-for-tests").payload
    assert claims["grants"]["identity"] == "desk1"
    assert claims["grants"]["voice"]["incoming"]["allow"] is True


def test_live_events_include_source_level_events(tclient):
    from app import db
    from app.services.events import emit

    with db.new_session() as s:
        emit(s, "security", "security.rejected", "security", "Invalid signature on /x", {"reason": "invalid"})
        emit(s, "line", "line.pointed", "line", "Main line -> tac", {"kind": "tac"})
        s.commit()
    types = [e["type"] for e in tclient.get("/twilio/live/events", headers=ADMIN).json()["events"]]
    assert "security.rejected" in types and "line.pointed" in types
    ops_types = [e["type"] for e in tclient.get("/twilio/ops/events").json()["events"]]
    assert "security.rejected" not in ops_types


def test_handoff_context_is_gated_and_returns_the_summary(tclient, monkeypatch):
    from app import db
    from app.models import Handoff

    with db.new_session() as s:
        s.add(Handoff(conversation_id="call-CAx", reason="clinical_question", summary="Maria asks about ibuprofen."))
        s.commit()
    monkeypatch.delenv("LIVE_CONTROLS_ENABLED", raising=False)
    assert tclient.get("/twilio/live/handoff/call-CAx", headers=ADMIN).status_code == 404
    monkeypatch.setenv("LIVE_CONTROLS_ENABLED", "1")
    body = tclient.get("/twilio/live/handoff/call-CAx", headers=ADMIN).json()
    assert body["summary"] == "Maria asks about ibuprofen." and body["reason"] == "clinical_question"


# ---------- final review fixes: C1 (admin token), I6 (no visitor activity) ----------


@pytest.mark.parametrize("method,path", [
    ("get", "/twilio/live/transcript"), ("get", "/twilio/live/events"),
    ("get", "/twilio/live/handoff/call-CAx"), ("post", "/twilio/live/target"),
    ("post", "/twilio/live/staff-token"),
])  # fmt: skip
def test_console_endpoints_need_the_admin_token(client, monkeypatch, method, path):
    monkeypatch.setenv("LIVE_CONTROLS_ENABLED", "1")
    calls = []
    monkeypatch.setattr(line, "point", lambda t: calls.append(t) or {"target": t})
    kw = {"json": {"target": "raw"}} if path.endswith("target") else {}
    assert getattr(client, method)(path, **kw).status_code == 401
    assert getattr(client, method)(path, headers={"X-Admin-Token": "wrong"}, **kw).status_code == 401
    assert calls == []
    assert client.get("/twilio/live/status").status_code == 200  # the gate check stays open


def test_visitor_conversations_never_reach_the_console(client):
    from app.models import Event
    from app.services import visitors
    from app.timeutil import utcnow

    from app import db

    vid = "e" * 20
    with db.new_session() as s:
        visitors.get_or_create(s, vid, utcnow())
        visitors.link_conversation(s, vid, "call-CAvis")
        s.add(VoiceTurn(conversation_id="call-CAvis", turn=1, caller_text="visitor words",
                        agent_text="Hi visitor.", latency_ms=1, gen_ms=1))  # fmt: skip
        s.add(VoiceTurn(conversation_id="call-CApres", turn=1, caller_text="presenter words",
                        agent_text="Hi Maria.", latency_ms=1, gen_ms=1))  # fmt: skip
        for conv in ("call-CAvis", "call-CApres"):
            s.add(Event(conversation_id=conv, type="call.status", component="call",
                        label="Call status", payload={"status": "in-progress"}))  # fmt: skip
        s.commit()
    items = client.get("/twilio/live/transcript", headers=ADMIN).json()["items"]
    convs = {i["conversation_id"] for i in items}
    assert "call-CApres" in convs and "call-CAvis" not in convs
    evs = client.get("/twilio/live/events", headers=ADMIN).json()["events"]
    convs = {e["conversation_id"] for e in evs}
    assert "call-CApres" in convs and "call-CAvis" not in convs
