"""Per-turn hop timings and ConversationRelay message events for the health app diagram.

Only a website visitor's own conversations get turn.hop, relay.message and studio.redirect
events; a phone caller (the presenter's Maria) gets none. The model is scripted."""

import asyncio
import json

import pytest
from sqlmodel import select

from app.models import Event
from app.services import demo_state
from app.twilio import agent, tac_agent, timing
from tests.twilio.conftest import MARIA, phone_of
from tests.twilio.test_tac_visitor import CALL, CALLER, CONV, FLOW, FakeWs, clone, handoff_xml, start, tac  # noqa: F401
from tests.twilio.test_visitor_api import ENV, A, hook
from tests.twilio.test_visitor_api import start as vstart
from tests.twilio.test_voice import script, text, use


def rows(session, conv, type_):
    session.expire_all()
    q = select(Event).where(Event.conversation_id == conv, Event.type == type_).order_by(Event.id)
    return list(session.exec(q).all())


def hops(session, conv):
    return {e.payload["kind"]: e for e in rows(session, conv, timing.HOP)}


# ---------- the clock itself ----------


def test_clock_reports_only_what_it_measured():
    c = timing.TurnClock(t0=10.0)
    assert c.hops("chat", 10.5) == [("total", 500.0, None)]
    c.started, c.first, c.model_s, c.rounds, c.tools_s, c.tools = 10.01, 10.8, 1.2, 2, 0.05, 3
    assert c.hops("chat", 12.0, 0.25) == [
        ("agent_start", 10.0, None), ("first_token", 800.0, None), ("model", 1200.0, 2),
        ("tools", 50.0, 3), ("post", 250.0, None), ("total", 2000.0, None),
    ]  # fmt: skip
    c.start(), c.first_output()  # later marks never move the first ones
    assert (c.started, c.first) == (10.01, 10.8)


# ---------- chat ----------


@pytest.fixture
def chat_on(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)
    demo_state.store.clear()
    monkeypatch.setattr("app.twilio.sms.send_outbound", lambda *a, **k: {"sent": True})
    yield
    demo_state.store.clear()


def test_visitor_chat_turn_emits_every_hop(chat_on, client, gw, session, monkeypatch):
    out = vstart(client)
    monkeypatch.setattr(agent, "llm_stream", script([use("list_appointments")], text("You see Dr. Okafor.")))
    hook(client, out["conversation_sid"], f"visitor_{A}", "when is my visit?", "IM1")
    got = hops(session, out["conversation_id"])
    assert list(got) == ["agent_start", "first_token", "model", "tools", "post", "total"]
    assert got["model"].payload["count"] == 2 and got["tools"].payload["count"] == 1
    assert all(e.payload["channel"] == "chat" and e.payload["latency_ms"] >= 0 for e in got.values())
    assert got["total"].payload["latency_ms"] >= got["first_token"].payload["latency_ms"]
    assert got["post"].label == "Reply posted with messages.create"
    # the visitor's event feed carries the hop fields
    feed = client.get(f"/twilio/visitor/events?visitor_id={A}").json()["events"]
    shown = [e for e in feed if e["type"] == timing.HOP]
    assert {e["payload"]["kind"] for e in shown} == set(got)
    assert set(shown[0]["payload"]) >= {"kind", "latency_ms", "channel"}


def test_chat_clock_is_unset_after_the_turn(chat_on, client, gw, session, monkeypatch):
    out = vstart(client)
    monkeypatch.setattr(agent, "llm_stream", script(text("Hi.")))
    hook(client, out["conversation_sid"], f"visitor_{A}", "hi", "IM1")
    assert timing.CLOCK.get() is None


# ---------- voice ----------


def test_visitor_call_turn_emits_hops_and_a_phone_call_does_not(tac, session, clone, monkeypatch):  # noqa: F811
    monkeypatch.setattr(agent, "llm_stream", script([use("list_appointments")], text("Monday works.")))
    _, _, sess = start()
    tac_agent._PROMPT_AT[CALL] = __import__("time").perf_counter()
    asyncio.run(tac_agent.on_message("When is my visit?", sess, None))
    got = hops(session, CONV)
    assert list(got) == ["agent_start", "first_token", "model", "tools", "total"]
    assert got["first_token"].label == "Prompt to first token"
    assert all(e.payload["channel"] == "voice" for e in got.values())

    other = "CA" + "7" * 32
    monkeypatch.setattr(agent, "llm_stream", script(text("Sure.")))
    tac_agent.start_call(other, phone_of(session, MARIA))
    sess.call_sid = other
    asyncio.run(tac_agent.on_message("Hello", sess, None))
    assert rows(session, f"call-{other}", timing.HOP) == []


def test_relay_messages_are_recorded_for_visitors_only(tac, session, clone, gw):  # noqa: F811
    start()
    other = "CA" + "7" * 32
    tac_agent.start_call(other, phone_of(session, MARIA))

    class Sent:
        def __init__(self, msgs):
            self.inner, self.out = FakeWs(msgs), []

        async def receive_json(self):
            return await self.inner.receive_json()

        async def send_text(self, data):
            self.out.append(data)

    async def run():
        for sid, frm in ((CALL, CALLER), (other, "+15550000000")):
            ws = tac_agent._TimedSocket(Sent([{"type": "setup", "callSid": sid, "from": frm},
                                              {"type": "prompt", "voicePrompt": "hi"}]))  # fmt: skip
            await ws.receive_json()
            await ws.receive_json()
            await ws.send_text(json.dumps({"type": "text", "token": "end of", "last": False}))
            await ws.send_text(json.dumps({"type": "end", "handoffData": "{}"}))
        await asyncio.gather(*tac_agent._LIMIT_TASKS)

    asyncio.run(run())
    kinds = [e.payload["kind"] for e in rows(session, CONV, "relay.message")]
    assert sorted(kinds) == ["end", "prompt", "setup"]  # written off the socket loop, any order
    assert rows(session, f"call-{other}", "relay.message") == []


def test_visitor_handoff_records_the_redirect_into_studio(tac, session, clone, monkeypatch):  # noqa: F811
    monkeypatch.setenv("STUDIO_FLOW_FRONTDESK_SID", FLOW)
    start()
    handoff_xml(monkeypatch)
    assert [e.label for e in rows(session, CONV, "studio.redirect")] == ["Redirect into the Studio flow"]


def test_no_redirect_event_without_a_flow(tac, session, clone, monkeypatch):  # noqa: F811
    monkeypatch.delenv("STUDIO_FLOW_FRONTDESK_SID", raising=False)
    start()
    handoff_xml(monkeypatch)
    assert rows(session, CONV, "studio.redirect") == []
