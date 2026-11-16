import asyncio
import json
import sys
from types import SimpleNamespace
from xml.etree import ElementTree

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import select

from app.models import Handoff
from app.twilio import agent, config, tac_agent, verify
from app.twilio.models import SmsConversation, SmsMessage, VoiceTurn
from app.twilio.signature import form_params, verify_twilio_signature
from tests.twilio.conftest import MARIA, maria_appointment, phone_of
from tests.twilio.test_sms import event_types
from tests.twilio.test_verify import FakeService
from tests.twilio.test_voice import last_result, script, text, use

CALL = "CA" + "7" * 32
CONV = f"call-{CALL}"


class FakeVoice:
    """Stands in for TAC's VoiceChannel: consumes the reply stream like send_response does."""

    def __init__(self):
        self.tokens: list[str] = []
        self.started = asyncio.Event()

    async def send_response(self, conversation_id, response):
        async for token in response:
            self.tokens.append(token)
            self.started.set()


def tac_session(phone, channel="VOICE", conversation_id="conv_conversation_test"):
    return SimpleNamespace(channel=channel, call_sid=CALL if channel == "VOICE" else None,
                           conversation_id=conversation_id, metadata={},
                           author_info=SimpleNamespace(address=phone),
                           pending_handoff_data=None)  # fmt: skip


@pytest.fixture
def tac(session, monkeypatch):
    tac_agent._CALLS.clear()
    fake = FakeVoice()
    monkeypatch.setattr(tac_agent, "_voice", fake)
    yield fake
    tac_agent._CALLS.clear()


def call(session):
    greeting, _ = tac_agent.start_call(CALL, phone_of(session, MARIA))
    return greeting, tac_session(phone_of(session, MARIA))


def test_enabled_is_false_under_pytest_and_with_the_opt_out(monkeypatch):
    assert not tac_agent.enabled()
    monkeypatch.delitem(sys.modules, "pytest")
    for name in ("TWILIO_API_KEY", "TWILIO_API_SECRET", "TWILIO_PHONE_NUMBER",
                 "ANTHROPIC_API_KEY"):  # fmt: skip
        monkeypatch.setenv(name, "set")
    monkeypatch.delenv("LAKESHORE_NO_TAC", raising=False)
    assert tac_agent.enabled()
    monkeypatch.setenv("LAKESHORE_NO_TAC", "1")
    assert not tac_agent.enabled()
    monkeypatch.delenv("LAKESHORE_NO_TAC")
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://your-tunnel.example")
    assert not tac_agent.enabled()


def test_action_url_overrides_survive_tac_twiml():
    from tac import VoiceTwiMLOptionsConversationRelay
    from tac.channels.voice import generate_twiml

    action = config.public_url("/twilio/tac/after-relay") + tac_agent.ACTION_OVERRIDES
    xml = generate_twiml("wss://demo.example.test/twilio/tac/ws",
                         VoiceTwiMLOptionsConversationRelay(action_url=action))  # fmt: skip
    connect = ElementTree.fromstring(xml).find("Connect")
    assert connect.get("action") == "https://demo.example.test/twilio/tac/after-relay#rc=1&rp=all&tt=5000"


def test_known_caller_is_signed_in_and_unknown_gets_generic_greeting(tac, session):
    greeting, _ = call(session)
    assert greeting.startswith("Hi Maria") and "AI assistant" in greeting
    assert "demo with synthetic data" in greeting and "recorded" not in greeting
    assert tac_agent._CALLS[CALL].signed_in
    assert {"call.started", "tac.session", "caller.identified"} <= set(event_types(session, CONV))
    other, _ = tac_agent.start_call("CA" + "8" * 32, "+15550999999")
    assert other == tac_agent.GREETING


def test_voice_turn_with_tool_streams_and_records(tac, session, monkeypatch):
    fake = script(text("Let me check. ") + [use("list_appointments")], text("You're all set."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    _, sess = call(session)
    assert asyncio.run(tac_agent.on_message("When is my visit?", sess, None)) is None
    assert "".join(tac.tokens) == "Let me check.  You're all set."
    assert last_result(fake.seen[1])["appointments"]
    row = session.exec(select(VoiceTurn).where(VoiceTurn.conversation_id == CONV)).first()
    assert row.caller_text == "When is my visit?" and row.agent_text.endswith("all set.")
    types = event_types(session, CONV)
    assert types.count("llm.first_token") == 2  # one per LLM stream, also after the tool
    assert {"tool.called", "tool.result", "voice.turn"} <= set(types)


def test_interrupt_keeps_history_append_only(tac, session, monkeypatch):
    async def slow(messages, tools=None, system=None, **_):
        yield {"type": "text", "text": "Your visit is on"}
        await asyncio.sleep(30)

    _, sess = call(session)

    async def scenario():
        task = asyncio.create_task(tac_agent.on_message("When is my visit?", sess, None))
        await tac.started.wait()
        task.cancel()  # what TAC does when the caller barges in
        await asyncio.gather(task, return_exceptions=True)
        await tac_agent.on_interrupt(sess, SimpleNamespace(utterance_until_interrupt="Your visit"))

    monkeypatch.setattr(agent, "llm_stream", slow)
    asyncio.run(scenario())
    c = tac_agent._CALLS[CALL]
    assert c.history[-1] == {"role": "assistant", "content": "Your visit is on"}
    row = session.exec(select(VoiceTurn).where(VoiceTurn.conversation_id == CONV)).first()
    assert row.interrupted and row.agent_text == "Your visit"
    assert "voice.interrupt" in event_types(session, CONV)

    fake = script(text("Sure."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    asyncio.run(tac_agent.on_message("Wait, which doctor?", sess, None))
    assert fake.seen[0][-1]["content"].startswith('[You were interrupted. The caller only heard: "Your visit"]')  # noqa: E501
    assert fake.seen[0][-2] == {"role": "assistant", "content": "Your visit is on"}


def test_reschedule_is_blocked_until_a_code_is_approved(tac, session, monkeypatch):
    svc = FakeService()
    monkeypatch.setenv("TWILIO_VERIFY_SERVICE_SID", "VA" + "0" * 32)
    monkeypatch.delenv("VERIFY_TO_OVERRIDE", raising=False)
    verify.set_client(SimpleNamespace(verify=SimpleNamespace(v2=SimpleNamespace(
        services=lambda sid: svc))))  # fmt: skip
    appt = maria_appointment(session).id
    move = use("reschedule", appointment_id=appt, new_slot_id=1)
    try:
        fake = script([move], text("I need a code first."))
        monkeypatch.setattr(agent, "llm_stream", fake)
        _, sess = call(session)
        asyncio.run(tac_agent.on_message("Move my visit", sess, None))
        assert last_result(fake.seen[1])["error"] == "verification_required"
        assert "tool.called" not in event_types(session, CONV)[-3:]

        fake = script([use("send_verification_code")],
                      [use("check_verification_code", code="123456")], [move], text("Done."))  # fmt: skip
        monkeypatch.setattr(agent, "llm_stream", fake)
        asyncio.run(tac_agent.on_message("Okay, the code is 123456", sess, None))
        assert last_result(fake.seen[1])["status"] == "pending"
        assert last_result(fake.seen[2])["verified"] is True
        assert last_result(fake.seen[3]).get("error") != "verification_required"
        assert [c[0] for c in svc.calls] == ["send", "check"]
        assert svc.calls[0][1] == phone_of(session, MARIA)  # the phone on file
    finally:
        verify.set_client(None)


def test_handoff_sets_pending_data_and_after_relay_dials_staff(tac, session, monkeypatch):
    summary = "Maria has a billing question."
    fake = script([use("handoff_to_front_desk", reason="billing", summary=summary)])
    monkeypatch.setattr(agent, "llm_stream", fake)
    _, sess = call(session)
    asyncio.run(tac_agent.on_message("Can I talk to a person about my bill?", sess, None))
    assert "connecting you with our front desk" in "".join(tac.tokens)
    data = json.loads(sess.pending_handoff_data.handoff_data)
    assert data["conversation_id"] == CONV and data["summary"] == summary
    assert session.exec(select(Handoff).where(Handoff.conversation_id == CONV)).first()

    app = FastAPI()
    app.include_router(tac_agent.router)
    app.dependency_overrides[verify_twilio_signature] = form_params
    monkeypatch.setenv("FRONT_DESK_CLIENT", "front_desk")
    http = TestClient(app)
    xml = http.post("/twilio/tac/after-relay",
                    data={"CallSid": CALL, "HandoffData": json.dumps(data)}).text  # fmt: skip
    dial = ElementTree.fromstring(xml).find("Dial")
    client = dial.find("Client")
    assert client.text == "front_desk"
    assert client.get("url") == f"https://demo.example.test/twilio/tac/whisper?conv={CONV}"
    assert dial.get("action").endswith("/twilio/tac/after-relay?step=dial")
    assert summary in http.post(f"/twilio/tac/whisper?conv={CONV}", data={}).text
    missed = http.post("/twilio/tac/after-relay?step=dial", data={"DialCallStatus": "no-answer"})
    assert "with other patients" in missed.text
    answered = http.post("/twilio/tac/after-relay?step=dial", data={"DialCallStatus": "completed"})
    assert "<Say" not in answered.text and "<Hangup" in answered.text
    plain = http.post("/twilio/tac/after-relay", data={"CallSid": CALL, "CallStatus": "completed"})
    assert "<Hangup" in plain.text and "<Dial" not in plain.text
    monkeypatch.delenv("FRONT_DESK_CLIENT")  # phone fallback, with the same whisper
    xml = http.post("/twilio/tac/after-relay", data={"CallSid": CALL, "ErrorCode": "64105"}).text
    assert "lost its connection" in xml and "<Number url=" in xml
    assert "call.ended" in event_types(session, CONV)


def test_llm_failure_apologizes_and_hands_off(tac, session):
    _, sess = call(session)  # conftest's llm_stream raises
    asyncio.run(tac_agent.on_message("Hello?", sess, None))
    assert tac.tokens[0] == tac_agent.APOLOGY["voice"]
    assert json.loads(sess.pending_handoff_data.handoff_data)["reason"] == "agent_error"
    assert "voice.error" in event_types(session, CONV)
    assert session.exec(select(Handoff).where(Handoff.conversation_id == CONV)).first()


def test_sms_turn_returns_text_saves_history_and_skips_duplicates(tac, session, monkeypatch):
    fake = script(text("Hi Maria, you're set for Thursday."))
    monkeypatch.setattr(agent, "llm_stream", fake)
    sess = tac_session(phone_of(session, MARIA), channel="SMS")
    reply = asyncio.run(tac_agent.on_message("When is my visit?", sess, None))
    assert reply == "Hi Maria, you're set for Thursday."
    assert asyncio.run(tac_agent.on_message("When is my visit?", sess, None)) is None  # the twin
    conv = "tac-conv_conversation_test"
    rows = session.exec(select(SmsMessage).where(SmsMessage.conversation_id == conv)).all()
    assert [(r.direction, r.kind) for r in rows] == [("inbound", "tac"), ("outbound", "tac")]
    state = session.exec(select(SmsConversation).where(SmsConversation.patient_id == MARIA)).first()
    assert state.context["tac"]["conv"] == conv and len(state.context["tac"]["messages"]) == 2
    assert {"tac.session", "sms.received", "sms.sent", "llm.first_token"} <= set(event_types(session, conv))  # noqa: E501


def test_sms_handoff_tells_the_patient_staff_will_call(tac, session, monkeypatch):
    fake = script([use("handoff_to_front_desk", reason="question", summary="Medication question.")])
    monkeypatch.setattr(agent, "llm_stream", fake)
    sess = tac_session(phone_of(session, MARIA), channel="SMS")
    assert asyncio.run(tac_agent.on_message("Can I double my dose?", sess, None)) == tac_agent.SMS_HANDOFF  # noqa: E501
    assert session.exec(select(Handoff).where(Handoff.conversation_id == "tac-conv_conversation_test")).first()  # noqa: E501


def test_confirmation_on_a_call_sends_a_real_text(db_file, monkeypatch):
    """On a phone call, send_confirmation must really text the patient (the agent says it did)."""
    from sqlmodel import select

    from app import db
    from app.models import Appointment, Patient
    from app.twilio import agent

    session = db.new_session()
    from app.twilio.models import SmsMessage

    sent = []

    def fake_send(s, gw, patient, body, conv, kind):
        sent.append((patient.id, kind))
        s.add(SmsMessage(conversation_id=conv, patient_id=patient.id, direction="outbound", body=body, status="queued", kind=kind))
        s.flush()
        return {"sent": True}

    monkeypatch.setattr("app.twilio.sms.send_outbound", fake_send)
    maria = session.exec(select(Patient).where(Patient.first_name == "Maria")).first()
    appt = session.exec(select(Appointment).where(Appointment.patient_id == maria.id)).first()
    host = agent.Host(patient_id=maria.id, channel="voice")
    body = agent.run_agent_tool(host, session, "send_confirmation", {"appointment_id": appt.id}, "k-test-1", "call-CAtest")
    assert body["ok"] and body["texted"] is True
    assert sent == [(maria.id, f"confirmation:{appt.id}")]
    again = agent.run_agent_tool(host, session, "send_confirmation", {"appointment_id": appt.id}, "k-test-2", "call-CAtest")
    assert again["texted"] is True and len(sent) == 1  # one text per appointment per call
