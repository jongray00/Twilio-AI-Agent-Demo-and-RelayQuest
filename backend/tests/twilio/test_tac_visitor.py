"""Task 5: a website visitor's browser call through the TAC agent.

The caller arrives as `client:visitor_<id>` (Voice SDK through the visitor TwiML App). They are
signed in as their own Maria clone, chat turns carry into the call, Verify is simulated, nothing
is texted, a handoff goes to the Studio front desk flow, and every call is capped at 300 s.
"""

import asyncio
import json
from datetime import timedelta
from types import SimpleNamespace
from xml.etree import ElementTree

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import select

from app import db
from app.models import Appointment, Event, Patient
from app.services import visitors
from app.services.events import emit
from app.timeutil import utcnow
from app.twilio import agent, interactive, tac_agent, verify
from app.twilio.signature import form_params, verify_twilio_signature
from tests.conftest import ADMIN
from tests.twilio.conftest import MARIA, phone_of
from tests.twilio.test_sms import event_types
from tests.twilio.test_tac_agent import FakeVoice, tac_session
from tests.twilio.test_verify import FakeService
from tests.twilio.test_voice import last_result, script, text, use

VID = "visitortest00000001"
CALLER = f"client:visitor_{VID}"
CALL = "CA" + "5" * 32
CONV = f"call-{CALL}"
FLOW = "FW" + "1" * 32


@pytest.fixture
def tac(session, monkeypatch):
    tac_agent._CALLS.clear()
    fake = FakeVoice()
    monkeypatch.setattr(tac_agent, "_voice", fake)
    yield fake
    tac_agent._CALLS.clear()


@pytest.fixture
def clone(session):
    with db.new_session() as s:
        patient = visitors.get_or_create(s, VID, utcnow())
        return patient.id


@pytest.fixture
def svc():
    fake = FakeService()
    verify.set_client(SimpleNamespace(verify=SimpleNamespace(v2=SimpleNamespace(
        services=lambda sid: fake))))  # fmt: skip
    yield fake
    verify.set_client(None)


def start(call_sid=CALL, caller=CALLER):
    greeting, c = tac_agent.start_call(call_sid, caller)
    sess = tac_session(caller)
    sess.call_sid = call_sid
    return greeting, c, sess


def relay_app(monkeypatch):
    app = FastAPI()
    app.include_router(tac_agent.router)
    app.dependency_overrides[verify_twilio_signature] = form_params
    monkeypatch.setenv("FRONT_DESK_CLIENT", "front_desk")
    return TestClient(app)


# ---------- sign-in, link, continuity ----------


def test_visitor_caller_is_greeted_as_maria_and_linked(tac, session, clone):
    greeting, c, _ = start()
    assert greeting.startswith("Hi Maria") and "demo with synthetic data" in greeting
    assert c.signed_in and c.host.patient_id == clone and c.host.visitor
    assert c.host.patient_id != MARIA  # their own clone, never the seeded patient
    with db.new_session() as s:
        assert visitors.visitor_for_conversation(s, CONV) == VID
    assert "caller.identified" in event_types(session, CONV)


def test_visitor_never_seen_before_gets_a_clone_on_the_call(tac, session):
    greeting, c, _ = start()
    assert greeting.startswith("Hi Maria") and c.host.visitor and c.host.patient_id != MARIA


def test_prior_chat_turns_are_in_the_call_system_prompt(tac, session, clone, monkeypatch):
    chat = "web-twilio-web-abc12345"
    with db.new_session() as s:
        visitors.link_conversation(s, VID, chat)
        for i in range(12):
            role = "visitor" if i % 2 == 0 else "ava"
            emit(s, chat, "chat.message", "conversations", "x", {"role": role, "text": f"line {i}"})
        s.commit()
    _, c, sess = start()
    assert '"line 11"' in c.system and '"line 2"' in c.system
    assert '"line 1"' not in c.system and '"line 0"' not in c.system  # only the last 10 turns
    fake = script(text("Sure."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    asyncio.run(tac_agent.on_message("Hi again", sess, None))
    assert "line 11" in fake.systems[0]


def test_visitor_may_use_recalled_memory_and_unknown_callers_may_not(tac, session, clone):
    _, c, _ = start()
    assert tac_agent.VISITOR_MEMORY in c.system
    assert tac_agent.VERIFY_RULE.format(how="read back") not in c.system
    _, other = tac_agent.start_call("CA" + "6" * 32, "+15550999999")
    assert tac_agent.VISITOR_MEMORY not in other.system
    assert agent.VOICE_VERIFY in other.system
    _, presenter = tac_agent.start_call("CA" + "7" * 32, phone_of(session, MARIA))
    assert tac_agent.VISITOR_MEMORY not in presenter.system and not presenter.host.visitor


# ---------- simulated Verify, no SMS ----------


def test_visitor_gated_tool_is_simulated_and_never_calls_verify(tac, session, clone, svc, monkeypatch):
    appt = session.exec(select(Appointment).where(Appointment.patient_id == clone)).first()
    fake = script([use("send_verification_code")],
                  [use("reschedule", appointment_id=appt.id, new_slot_id=appt.slot_id + 1)],
                  text("Done."))  # fmt: skip
    monkeypatch.setattr(agent, "llm_stream", fake)
    _, _, sess = start()
    asyncio.run(tac_agent.on_message("Move my visit", sess, None))
    assert last_result(fake.seen[1]).get("simulated") is True
    assert last_result(fake.seen[2]).get("error") != "verification_required"
    assert svc.calls == []  # zero Verify API calls
    assert event_types(session, CONV).count("verify.simulated") == 1


def test_confirmation_on_a_visitor_call_never_texts(tac, session, clone, gw, monkeypatch):
    sent = []
    monkeypatch.setattr("app.twilio.sms.send_outbound", lambda *a, **k: sent.append(a) or {"sent": True})
    appt = session.exec(select(Appointment).where(Appointment.patient_id == clone)).first()
    fake = script([use("send_confirmation", appointment_id=appt.id, channel="sms")], text("Done."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    _, c, sess = start()
    assert c.host.channel == "voice" and c.host.visitor
    asyncio.run(tac_agent.on_message("Send me a confirmation", sess, None))
    body = last_result(fake.seen[1])
    assert body["ok"] and "texted" not in body
    assert sent == [] and gw.sms == []
    assert "booking.confirmed" in event_types(session, CONV)


def test_a_visitor_cancel_never_dispatches_waitlist_offers(tac, session, clone, gw, monkeypatch):
    offered = []
    monkeypatch.setattr("app.twilio.waitlist_sms.dispatch_offers", lambda *a, **k: offered.append(a) or [])
    monkeypatch.setenv("WAITLIST_OFFERS", "1")
    appt = session.exec(select(Appointment).where(Appointment.patient_id == clone)).first()
    fake = script([use("send_verification_code")], [use("cancel", appointment_id=appt.id)],
                  text("Done."))  # fmt: skip
    monkeypatch.setattr(agent, "llm_stream", fake)
    _, _, sess = start()
    asyncio.run(tac_agent.on_message("Cancel my visit", sess, None))
    assert last_result(fake.seen[2]).get("ok") is True
    assert offered == [] and gw.sms == []


def test_a_presenter_cancel_still_dispatches_waitlist_offers(session, monkeypatch):
    offered = []
    monkeypatch.setattr(agent, "_offer_freed_slot", lambda s, conv: offered.append(conv))
    host = agent.Host(patient_id=MARIA, channel="voice")
    appt = session.exec(select(Appointment).where(Appointment.patient_id == MARIA)).first()
    with db.new_session() as s:
        body = agent.run_agent_tool(host, s, "cancel", {"appointment_id": appt.id}, "k-pres", "conv-pres")
    assert body.get("ok") is True
    assert offered == ["conv-pres"]


# ---------- handoff ----------


def handoff_xml(monkeypatch, conv=CONV, call=CALL):
    data = json.dumps({"reason": "person", "summary": "Wants a person.", "urgent": False,
                       "conversation_id": conv})  # fmt: skip
    return relay_app(monkeypatch).post(
        "/twilio/tac/after-relay", data={"CallSid": call, "HandoffData": data}
    ).text


def test_visitor_handoff_redirects_to_the_front_desk_flow(tac, session, clone, monkeypatch):
    monkeypatch.setenv("STUDIO_FLOW_FRONTDESK_SID", FLOW)
    start()
    root = ElementTree.fromstring(handoff_xml(monkeypatch))
    assert root.find("Dial") is None
    redirect = root.find("Redirect")
    assert redirect.get("method") == "POST"
    assert redirect.text == f"https://webhooks.twilio.com/v1/Accounts/{'AC' + '0' * 32}/Flows/{FLOW}"


def test_visitor_handoff_without_a_flow_says_unavailable_and_hangs_up(tac, session, clone, monkeypatch):
    monkeypatch.delenv("STUDIO_FLOW_FRONTDESK_SID", raising=False)
    start()
    root = ElementTree.fromstring(handoff_xml(monkeypatch))
    assert root.find("Dial") is None and root.find("Redirect") is None
    assert root.find("Say").text == "Our front desk is not available right now."
    assert root.find("Hangup") is not None


def test_presenter_handoff_still_dials_the_front_desk(tac, session, monkeypatch):
    monkeypatch.setenv("STUDIO_FLOW_FRONTDESK_SID", FLOW)
    call = "CA" + "7" * 32
    tac_agent.start_call(call, phone_of(session, MARIA))
    root = ElementTree.fromstring(handoff_xml(monkeypatch, f"call-{call}", call))
    assert root.find("Redirect") is None
    assert root.find("Dial").find("Client").text == "front_desk"


# ---------- call end: Memory, time limit, status ----------


def orchestrated(monkeypatch):
    monkeypatch.setattr(tac_agent, "_tac", SimpleNamespace(is_orchestrator_enabled=lambda: True))


def test_on_ended_for_a_visitor_emits_memory_saved_once(tac, session, clone, monkeypatch):
    orchestrated(monkeypatch)
    _, _, sess = start()
    asyncio.run(tac_agent.on_ended(sess))
    asyncio.run(tac_agent.on_ended(sess))
    assert event_types(session, CONV).count("memory.saved") == 1
    other = "CA" + "7" * 32
    tac_agent.start_call(other, phone_of(session, MARIA))
    asyncio.run(tac_agent.on_ended(SimpleNamespace(call_sid=other)))
    assert "memory.saved" not in event_types(session, f"call-{other}")


def test_after_relay_for_a_visitor_emits_memory_saved(tac, session, clone, monkeypatch):
    orchestrated(monkeypatch)
    start()
    relay_app(monkeypatch).post("/twilio/tac/after-relay", data={"CallSid": CALL, "CallStatus": "completed"})
    assert event_types(session, CONV).count("memory.saved") == 1


def test_on_ended_without_memory_saves_nothing(tac, session, clone):
    _, _, sess = start()  # relay-only: no Orchestrator, no Memory
    asyncio.run(tac_agent.on_ended(sess))
    assert "memory.saved" not in event_types(session, CONV)


class FakeWs:
    def __init__(self, messages):
        self.messages = list(messages)

    async def receive_json(self):
        return self.messages.pop(0)


def test_every_visitor_call_is_capped_at_300_seconds(tac, session, clone, gw):
    start()
    tac_agent.start_call("CA" + "7" * 32, phone_of(session, MARIA))

    async def run():
        for sid in (CALL, "CA" + "7" * 32):
            await tac_agent._TimedSocket(FakeWs([{"type": "setup", "callSid": sid}])).receive_json()
        await asyncio.gather(*tac_agent._LIMIT_TASKS)

    asyncio.run(run())
    assert gw.limits == [{"call_sid": CALL, "time_limit": 300}]
    assert "call.limited" in event_types(session, CONV)


def test_call_status_feed_reports_a_stale_visitor_call_ended(tclient, session, clone):
    def status():
        return tclient.get(f"/twilio/visitor/call-status?visitor_id={VID}").json()

    assert status() == {"in_call": False, "call_sid": None, "ended_reason": None}
    with db.new_session() as s:
        visitors.link_conversation(s, VID, CONV)
        ev = emit(s, CONV, "call.started", "voice-agent", "Call started", {"call_sid": CALL})
        ev.t = utcnow() - timedelta(seconds=301)  # tab closed, no status ever arrived
        s.commit()
    assert status() == {"in_call": False, "call_sid": CALL, "ended_reason": "time_limit"}
    with db.new_session() as s:
        row = s.exec(select(Event).where(Event.conversation_id == CONV)).first()
        row.t = utcnow() - timedelta(seconds=20)
        s.add(row)
        s.commit()
    assert status() == {"in_call": True, "call_sid": CALL, "ended_reason": None}
    tclient.post("/twilio/feed/call-status", data={"CallSid": CALL, "CallStatus": "completed"})
    assert status() == {"in_call": False, "call_sid": CALL, "ended_reason": "completed"}
    assert tclient.get("/twilio/visitor/call-status?visitor_id=BAD").status_code == 400


# ---------- presenter reset path (folded in from Task 3 review) ----------


def test_reset_never_signs_a_visitor_session_in_as_the_seeded_maria(tclient, session, clone):
    """The reset purges visitor clones; a session that pointed at one ends instead of falling
    back to DEMO_PATIENTS (the presenter's Maria)."""
    seen = []
    vs = SimpleNamespace(history=[1], handoff=None, ended=False,
                         set_signed_in=lambda pid, ctx: seen.append(pid))  # fmt: skip
    sess = interactive.store.create(interactive.VENDOR, "voice", "maria", patient_id=clone, vs=vs)
    try:
        assert tclient.post("/twilio/interactive/reset", json={}, headers=ADMIN).json() == {"ok": True}
    finally:
        interactive.store.sessions.pop(sess.id, None)
    assert MARIA not in seen and seen == [] and vs.ended and vs.history == []
    assert session.get(Patient, clone) is None


def test_call_cap_retries_once_after_a_failure(tac, session, clone, gw, monkeypatch):
    monkeypatch.setattr(tac_agent, "LIMIT_RETRY_S", 0)
    tries = []

    def flaky(call_sid, time_limit):
        tries.append(call_sid)
        if len(tries) == 1:
            raise RuntimeError("transient")
        gw.limits.append({"call_sid": call_sid, "time_limit": time_limit})

    monkeypatch.setattr(gw, "limit_call", flaky)
    start()
    tac_agent._cap_call(CALL)
    assert len(tries) == 2 and gw.limits == [{"call_sid": CALL, "time_limit": 300}]
    assert "call.limited" in event_types(session, CONV)


# ---------- live transcript for the visitor page ----------


def test_call_transcript_has_greeting_finished_turns_and_the_live_turn(tac, session, clone, monkeypatch):
    from app.twilio import visitor as visitor_mod

    greeting, c, sess = start()
    monkeypatch.setattr(agent, "llm_stream", script(text("Sure, let me look.")))
    asyncio.run(tac_agent.on_message("Can I move my appointment?", sess, None))
    with db.new_session() as s:
        out = visitor_mod.call_transcript(VID, s)
    assert out["call_sid"] == CALL and out["greeting"] == greeting
    assert out["turns"] == [{"turn": 1, "caller": "Can I move my appointment?", "ava": "Sure, let me look."}]
    assert out["live"] is None  # the finished turn is not repeated as live
    c.live_turn, c.live_caller, c.live_reply = 2, "Tomorrow afternoon", "Let me"
    with db.new_session() as s:
        assert visitor_mod.call_transcript(VID, s)["live"] == {"turn": 2, "caller": "Tomorrow afternoon", "ava": "Let me"}


def test_call_transcript_rejects_a_bad_visitor_id(session):
    from app.twilio import visitor as visitor_mod

    with db.new_session() as s:
        assert visitor_mod.call_transcript("../x", s).status_code == 400
