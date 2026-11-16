"""Visitor chat: simulated Verify before the first gated tool, on-screen confirmation, no SMS,
and chat.message events. The presenter text path keeps its behavior. The model is scripted."""

import json

import pytest
from sqlmodel import select

from app import db
from app.models import Appointment, Event
from app.services import demo_state, visitors
from app.timeutil import utcnow
from app.twilio import agent, sms, visitor, web
from tests.twilio.test_agent import results
from tests.twilio.test_visitor_api import ENV, A, B, hook, start  # noqa: F401
from tests.twilio.test_voice import script, text, use


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)
    demo_state.store.clear()
    yield
    demo_state.store.clear()


@pytest.fixture
def no_sms(monkeypatch):
    calls = []
    monkeypatch.setattr(sms, "send_outbound", lambda *a, **k: calls.append(a) or {"sent": True})
    return calls


def types(session, conv):
    session.expire_all()
    rows = session.exec(select(Event).where(Event.conversation_id == conv).order_by(Event.id))
    return [(e.type, e) for e in rows]


def appt_id(session, vid):
    with db.new_session() as s:
        patient = visitors.get_or_create(s, vid, utcnow())
        return s.exec(select(Appointment).where(Appointment.patient_id == patient.id)).first().id


def test_is_visitor_conversation(client, gw, session):
    out = start(client)
    assert visitor.is_visitor_conversation(session, out["conversation_id"]) is True
    assert visitor.is_visitor_conversation(session, "web-nope") is False


def test_gated_tool_emits_verify_simulated_once_then_runs(client, gw, session, monkeypatch, no_sms):
    out = start(client)
    no_sms.clear()  # start() captures a reminder text into the widget, not a send
    aid = appt_id(session, A)
    fake = script(
        [use("send_confirmation", appointment_id=aid)],
        [{**use("cancel", appointment_id=aid), "id": "c1"}],
        text("Done, that visit is cancelled."),
        [{**use("cancel", appointment_id=aid), "id": "c2"}],
        text("Already done."),
    )
    monkeypatch.setattr(agent, "llm_stream", fake)
    hook(client, out["conversation_sid"], f"visitor_{A}", "cancel my visit", "IM1")
    hook(client, out["conversation_sid"], f"visitor_{A}", "and again", "IM2")
    evs = types(session, out["conversation_id"])
    sim = [e for t, e in evs if t == "verify.simulated"]
    assert len(sim) == 1
    assert sim[0].component == "verify" and sim[0].label == "Identity check (simulated)"
    assert sim[0].payload == {"simulated": True}
    names = [t for t, _ in evs]
    assert names.index("verify.simulated") < [
        i for i, (t, e) in enumerate(evs) if t == "tool.called" and e.label == "cancel"
    ][0]
    assert not any(t.startswith("verify.") and t != "verify.simulated" for t in names)
    session.expire_all()
    assert session.get(Appointment, aid).status == "cancelled"


def test_send_confirmation_is_on_screen_and_never_sms(client, gw, session, monkeypatch, no_sms):
    out = start(client)
    no_sms.clear()  # start() captures a reminder text into the widget, not a send
    aid = appt_id(session, A)
    fake = script([use("send_confirmation", appointment_id=aid)], text("You are confirmed."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    hook(client, out["conversation_sid"], f"visitor_{A}", "confirm it", "IM1")
    evs = types(session, out["conversation_id"])
    booked = [e for t, e in evs if t == "booking.confirmed"]
    assert len(booked) == 1 and booked[0].component == "tools"
    assert booked[0].payload.get("display")
    assert not any(t == "verify.simulated" for t, _ in evs)
    assert no_sms == [] and gw.sms == []


def test_chat_messages_are_events(client, gw, session, monkeypatch, no_sms):
    out = start(client)
    no_sms.clear()
    monkeypatch.setattr(agent, "llm_stream", script(text("Hello there.")))
    hook(client, out["conversation_sid"], f"visitor_{A}", "hi Ava", "IM1")
    msgs = [e for t, e in types(session, out["conversation_id"]) if t == "chat.message"]
    assert [(m.payload["role"], m.payload["text"]) for m in msgs] == [
        ("visitor", "hi Ava"), ("ava", "Hello there.")]
    assert all(m.component == "conversations" for m in msgs)
    assert no_sms == []


def test_other_visitor_sees_no_simulated_event(client, gw, session, monkeypatch, no_sms):
    a, b = start(client, A), start(client, B)
    aid = appt_id(session, A)
    monkeypatch.setattr(agent, "llm_stream", script(
        [use("cancel", appointment_id=aid)], text("ok")))
    hook(client, a["conversation_sid"], f"visitor_{A}", "cancel", "IM1")
    assert not [t for t, _ in types(session, b["conversation_id"]) if t == "verify.simulated"]


def test_presenter_chat_has_no_simulated_verify(tclient, session, gw, monkeypatch):
    from tests.twilio.conftest import MARIA, inbound, maria_appointment
    from tests.twilio.test_sms import conv_of
    appt = maria_appointment(session)
    monkeypatch.setattr(agent, "llm_stream", script(
        [use("send_confirmation", appointment_id=appt.id)], text("ok")))
    inbound(tclient, session, MARIA, "confirm")
    assert "verify.simulated" not in {e.type for e in session.exec(select(Event)).all()}


def ava_posts(gw, conversation_sid):
    return [m["body"] for m in gw.conversation_messages
            if m["conversation_sid"] == conversation_sid and m["author"] == web.BOT]  # fmt: skip


def test_visitor_handoff_gets_a_clear_reply_not_the_sms_fallback(client, gw, session, monkeypatch, no_sms):
    out = start(client)
    fake = script([use("handoff_to_front_desk", reason="medication_question",
                       summary="Asked about ibuprofen with blood pressure medicine.")])  # fmt: skip
    monkeypatch.setattr(agent, "llm_stream", fake)
    before = len(ava_posts(gw, out["conversation_sid"]))
    hook(client, out["conversation_sid"], f"visitor_{A}", "Can I take ibuprofen?", "IM1")
    replies = ava_posts(gw, out["conversation_sid"])[before:]
    assert replies == [agent.VISITOR_HANDOFF_TEXT]
    assert "Text me" not in replies[0] and "front desk" in replies[0]
    assert "handoff.requested" in [t for t, _ in types(session, out["conversation_id"])]


def test_visitor_confirmation_never_mentions_text_or_phone(client, gw, session, monkeypatch, no_sms):
    out = start(client)
    aid = appt_id(session, A)
    fake = script([use("send_confirmation", appointment_id=aid)], text("You are confirmed."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    hook(client, out["conversation_sid"], f"visitor_{A}", "confirm it", "IM1")
    # The visitor chat prompt tells the model the confirmation is on screen and never texted.
    assert fake.systems and agent.VISITOR_CHAT in fake.systems[0]
    result = json.loads(fake.seen[1][-1]["content"][0]["content"])
    assert "screen" in result["message"]
    said = result["message"].lower().replace("nothing was texted or sent to their phone", "")
    assert "text" not in said and "phone" not in said
    assert "sms" not in json.dumps(result).lower()


def test_presenter_text_path_keeps_its_prompt_and_fallback(tclient, session, gw, monkeypatch):
    from tests.twilio.conftest import MARIA, inbound
    fake = script([use("handoff_to_front_desk", reason="other", summary="Needs a person.")])
    monkeypatch.setattr(agent, "llm_stream", fake)
    from tests.twilio.test_sms import reply_text
    r = inbound(tclient, session, MARIA, "I need to talk to someone")
    assert fake.systems and agent.VISITOR_CHAT not in fake.systems[0]
    assert reply_text(r) == "All set. Text me any time if you need anything else."
