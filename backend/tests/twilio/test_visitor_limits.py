"""Task 16: daily ceiling and resting mode, per-visitor call cap, UTC-midnight reset, the
over-cap TwiML, and the Task 3 review tests (token grants, start 429, link-later events)."""

import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace

import jwt
import pytest
from app.models import DemoUsage
from app.services import demo_state, limits, visitors
from app.twilio import tac_agent, web
from tests.twilio.test_visitor_api import A, B, ENV, add_event, hook, start  # noqa: F401
from tests.twilio.test_visitor_api import on  # noqa: F401  (autouse fixture)

CALL = "CA" + "9" * 32


@pytest.fixture
def now(monkeypatch):
    box = {"t": datetime(2026, 11, 15, 10, 0, 0)}
    monkeypatch.setattr(limits, "clock", lambda: box["t"])
    return box


def test_token_has_voice_and_chat_grants(client, gw):
    out = start(client)
    grants = jwt.decode(out["token"], options={"verify_signature": False})["grants"]
    assert grants["voice"]["outgoing"]["application_sid"] == ENV["TWILIO_TWIML_APP_SID"]
    assert grants["chat"]["service_sid"] == ENV["TWILIO_CONVERSATIONS_SERVICE_SID"]


def test_start_429_when_session_cap_trips(client, gw, monkeypatch):
    start(client, A)
    monkeypatch.setattr(demo_state, "HOURLY_MESSAGE_CAP", 1)
    r = client.post("/twilio/visitor/start", json={"visitor_id": B})
    assert r.status_code == 429 and r.json()["error"] == "limit"


def test_events_linked_after_written_become_visible(client, gw, session):
    out = start(client, A)
    add_event(session, "call-late", "written-first")
    get = lambda: {  # noqa: E731
        e["label"] for e in client.get("/twilio/visitor/events", params={"visitor_id": A}).json()["events"]
    }
    assert "written-first" not in get()
    from app import db

    with db.new_session() as s:
        visitors.link_conversation(s, A, "call-late")
    assert "written-first" in get()
    assert out["conversation_id"]


def test_ceiling_trips_resting(client, gw, monkeypatch, now):
    monkeypatch.setenv("VISITOR_DAILY_CEILING", "3")
    out = start(client)
    st = client.get("/twilio/visitor/status", params={"visitor_id": A}).json()
    assert st["resting"] is False and st["voice_allowed"] is True
    for i in range(3):
        assert hook(client, out["conversation_sid"], f"visitor_{A}", "hi", sid=f"IM{i}").status_code == 200
    st = client.get("/twilio/visitor/status", params={"visitor_id": A}).json()
    assert st["resting"] is True and st["voice_allowed"] is False
    r = client.post("/twilio/visitor/start", json={"visitor_id": B})
    assert r.status_code == 429 and r.json()["error"] == "resting"


def test_resting_chat_posts_recorded_run_once(client, gw, monkeypatch, now):
    out = start(client)
    monkeypatch.setenv("VISITOR_DAILY_CEILING", "1")
    from app import db

    with db.new_session() as s:
        limits.count_turn(s)
    for i in range(3):
        hook(client, out["conversation_sid"], f"visitor_{A}", "hello", sid=f"IMR{i}")
    notes = [m for m in gw.conversation_messages if m["body"] == limits.REST_TEXT]
    assert len(notes) == 1


def test_counters_survive_restart_and_reset_at_utc_midnight(client, gw, monkeypatch, now, session):
    from app import db

    monkeypatch.setenv("VISITOR_DAILY_CEILING", "2")
    with db.new_session() as s:
        limits.count_turn(s)
        limits.count_turn(s)
    db.reset_engine()  # a restart: nothing in memory
    with db.new_session() as s:
        assert limits.resting(s)
    now["t"] = datetime(2026, 11, 15, 23, 59, 59)
    with db.new_session() as s:
        assert limits.resting(s)
    now["t"] = datetime(2026, 11, 16, 0, 0, 1)
    with db.new_session() as s:
        assert not limits.resting(s)
        assert s.get(DemoUsage, "2026-11-15").turns == 2


def test_three_calls_per_hour_per_visitor(client, gw, now, session):
    from app import db

    with db.new_session() as s:
        for i in range(3):
            assert limits.count_call(s, A, f"CA{i}")
        assert limits.count_call(s, A, "CA0")  # a retry of the same call is not a new one
        assert not limits.count_call(s, A, "CA3")
        assert limits.count_call(s, B, "CAB")  # another visitor is unaffected
        assert not limits.voice_allowed(s, A) and limits.voice_allowed(s, B)
    st = client.get("/twilio/visitor/status", params={"visitor_id": A}).json()
    assert st["voice_allowed"] is False
    assert client.get("/twilio/visitor/status", params={"visitor_id": B}).json()["voice_allowed"]
    now["t"] += timedelta(minutes=61)
    with db.new_session() as s:
        assert limits.voice_allowed(s, A)


def test_start_reports_voice_allowed(client, gw, now):
    from app import db

    assert start(client, A)["voice_allowed"] is True
    with db.new_session() as s:
        for i in range(3):
            limits.count_call(s, A, f"CAS{i}")
    assert start(client, A)["voice_allowed"] is False


def _gate(caller, call=CALL):
    seen = []

    async def inner(twiml_request=None, **kw):
        seen.append(twiml_request)
        return "<Response><Connect/></Response>"

    gated = tac_agent.gate_incoming(inner)
    req = SimpleNamespace(from_number=caller, call_sid=call)
    return asyncio.run(gated(req)), seen


def test_over_cap_visitor_call_gets_say_and_hangup_without_agent(client, gw, now, session):
    from app import db

    with db.new_session() as s:
        for i in range(3):
            limits.count_call(s, A, f"CAG{i}")
    xml, seen = _gate(f"client:visitor_{A}")
    assert seen == []
    assert limits.CALL_LIMIT_TEXT in xml and "<Hangup" in xml and "Connect" not in xml


def test_under_cap_visitor_call_counts_and_reaches_agent(client, gw, now, session):
    from app import db

    xml, seen = _gate(f"client:visitor_{A}")
    assert len(seen) == 1 and "Connect" in xml
    with db.new_session() as s:
        assert limits.calls_last_hour(s, A) == 1
        assert s.get(DemoUsage, "2026-11-15").calls == 1


def test_resting_refuses_visitor_call_but_not_presenter(client, gw, monkeypatch, now, session):
    monkeypatch.setenv("VISITOR_DAILY_CEILING", "0")
    xml, seen = _gate(f"client:visitor_{A}")
    assert seen == [] and limits.REST_CALL_TEXT in xml
    xml, seen = _gate("+15550100100", call="CAP")
    assert len(seen) == 1  # the presenter path never rests



# ---------- final review fixes: C2 (non-visitor browser callers), I4 (limits and wording) ----------


@pytest.mark.parametrize("who", ["client:patient_1", "client:front_desk", "client:visitor_nope"])
def test_browser_caller_that_is_not_a_visitor_is_refused(client, gw, now, who):
    xml, seen = _gate(who)
    assert seen == [] and tac_agent.UNKNOWN_CLIENT_TEXT in xml and "<Hangup" in xml


def test_phone_caller_still_reaches_the_agent(client, gw, now):
    xml, seen = _gate("+15550100100", call="CAPH")
    assert len(seen) == 1 and "Connect" in xml


def test_defaults_are_1000_turns_150_calls_600_messages(monkeypatch):
    monkeypatch.delenv("VISITOR_DAILY_CEILING", raising=False)
    monkeypatch.delenv("VISITOR_DAILY_CALL_CEILING", raising=False)
    assert limits.ceiling() == 1000 and limits.call_ceiling() == 150
    assert demo_state.HOURLY_MESSAGE_CAP == 600


def test_daily_call_ceiling_stops_calls_but_not_chat(client, gw, monkeypatch, now, session):
    from app import db

    monkeypatch.setenv("VISITOR_DAILY_CALL_CEILING", "2")
    start(client, A)
    with db.new_session() as s:
        assert limits.count_call(s, A, "CAD1") and limits.count_call(s, B, "CAD2")
    st = client.get("/twilio/visitor/status", params={"visitor_id": "d" * 20}).json()
    assert st["resting"] is False and st["voice_allowed"] is False
    xml, seen = _gate(f"client:visitor_{'d' * 20}", call="CAD3")
    assert seen == [] and limits.CALLS_FULL_TEXT in xml and "your" not in xml.lower()


def test_shared_hourly_cap_says_busy_not_your_limit(client, gw, monkeypatch):
    out = start(client, A)
    monkeypatch.setattr(demo_state, "HOURLY_MESSAGE_CAP", 0)
    before = len(gw.conversation_messages)
    assert hook(client, out["conversation_sid"], f"visitor_{A}", "hi", "IMB").json()["limited"]
    posted = gw.conversation_messages[before:]
    assert [m["body"] for m in posted] == [web.BUSY_TEXT]
    r = client.post("/twilio/visitor/start", json={"visitor_id": B})
    assert r.status_code == 429 and "busy" in r.json()["message"] and "your" not in r.json()["message"].lower()


def test_session_cap_says_this_chat(client, gw, monkeypatch):
    out = start(client, A)
    monkeypatch.setattr(demo_state, "SESSION_MESSAGE_CAP", 1)
    before = len(gw.conversation_messages)
    hook(client, out["conversation_sid"], f"visitor_{A}", "hi", "IMS")
    assert [m["body"] for m in gw.conversation_messages[before:]] == [web.LIMIT_TEXT]
