"""Regression tests for failures seen in live Twilio testing."""

import asyncio
import json
import logging

from sqlmodel import select
from twilio.base.exceptions import TwilioRestException

from app.models import Appointment, Event
from app.twilio import gateway as gateway_mod
from app.twilio import voice
from app.twilio.fakes import FakeGateway
from app.twilio.models import SmsMessage
from tests.conftest import ADMIN
from tests.twilio.conftest import MARIA, inbound, maria_appointment
from tests.twilio.test_sms import conv_of, event_types, reply_text
from tests.twilio.test_voice import prompt, script, setup_msg, text


class RejectingGateway(FakeGateway):
    """Twilio refuses the destination, as it did for a fictional number."""

    def send_sms(self, to, body, status_callback):
        raise TwilioRestException(
            400, "/Messages", "The 'To' number is not a valid phone number.", code=21211
        )


def events_of(session, type_):
    return [e for e in session.exec(select(Event).order_by(Event.id)).all() if e.type == type_]


# ---------- outbound send failure must not break the inbound reply ----------


def test_waitlist_send_failure_does_not_break_reschedule_reply(tclient, session):
    gateway_mod.set_gateway(RejectingGateway())
    reply_text(inbound(tclient, session, MARIA, "R"))
    old_slot = maria_appointment(session).slot_id
    resp = inbound(tclient, session, MARIA, "2")
    assert resp.status_code == 200
    assert "Your visit is now" in reply_text(resp)
    moved = session.exec(
        select(Appointment).where(Appointment.patient_id == MARIA, Appointment.status == "booked")
    ).first()
    assert moved.slot_id != old_slot
    failed = events_of(session, "sms.failed")
    assert failed and failed[0].payload["error_code"] == 21211
    assert failed[0].payload["kind"].startswith("waitlist_offer:")
    assert "+1" not in json.dumps(failed[0].payload)  # no phone numbers in the event
    rows = session.exec(select(SmsMessage).where(SmsMessage.status == "failed")).all()
    assert rows and rows[0].error_code == "21211"


def test_cancel_reply_survives_send_failure_and_no_pending_offer_is_left(tclient, session):
    gateway_mod.set_gateway(RejectingGateway())
    assert "is cancelled" in reply_text(inbound(tclient, session, MARIA, "X"))
    from app.twilio.models import SmsConversation

    for state in session.exec(select(SmsConversation)).all():
        assert not (state.context or {}).get("pending_offer")  # a stray YES cannot claim it


def test_reminder_send_failure_is_reported_not_raised(tclient, session):
    gateway_mod.set_gateway(RejectingGateway())
    r = tclient.post(
        "/admin/twilio/send-reminder",
        json={"appointment_id": maria_appointment(session).id},
        headers=ADMIN,
    )
    assert r.status_code == 409 and r.json()["reason"] == "send_failed"
    assert events_of(session, "sms.failed")


def test_dispatch_exception_cannot_change_the_reply(tclient, session, monkeypatch):
    from app.twilio import waitlist_sms

    def boom(*a, **k):
        raise RuntimeError("dispatch exploded")

    monkeypatch.setattr(waitlist_sms, "dispatch_offers", boom)
    assert "is cancelled" in reply_text(inbound(tclient, session, MARIA, "X"))


# ---------- late and duplicate status callbacks ----------


def test_late_queued_callback_emits_nothing(tclient, session, gw):
    appt = maria_appointment(session)
    tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    sid = gw.sms[0]["sid"]
    conv = conv_of(session)

    def post(status, **extra):
        return tclient.post(
            "/twilio/sms/status", data={"MessageSid": sid, "MessageStatus": status, **extra}
        )

    post("undelivered", ErrorCode="30034")
    before = event_types(session, conv)
    assert before.count("sms.status") == 1 and before.count("fallback.voice") == 1
    post("queued", ErrorCode="30034")  # arrives after the terminal status
    post("undelivered", ErrorCode="30034")  # duplicate delivery of the same callback
    after = event_types(session, conv)
    assert after.count("sms.status") == 1 and after.count("fallback.voice") == 1
    row = session.exec(select(SmsMessage).where(SmsMessage.sid == sid)).first()
    assert row.status == "undelivered" and row.error_code == "30034"


# ---------- LLM unavailable during a call ----------


def llm_raises(exc):
    async def stream(messages, tools=None, system=None, **_):
        raise exc
        yield

    return stream


def test_llm_error_apologises_hands_off_and_records_voice_error(tclient, session, monkeypatch):
    class BadRequest(Exception):
        status_code = 400

    monkeypatch.setattr(voice, "llm_stream", llm_raises(BadRequest("credit balance is too low")))
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-llm-1")))
        msgs = prompt(ws, "I need to reschedule", then_end=True)
    spoken = "".join(m["token"] for m in msgs if m["type"] == "text")
    assert "front desk" in spoken and spoken.startswith("Sorry")
    assert msgs[-1]["type"] == "end"
    assert json.loads(msgs[-1]["handoffData"])["reason"] == "agent_error"
    types = event_types(session, "call-llm-1")
    assert "voice.error" in types and "handoff.requested" in types
    err = [e for e in events_of(session, "voice.error") if e.conversation_id == "call-llm-1"][0]
    assert err.payload == {"reason": "agent_error", "error": "BadRequest", "status_code": 400}


def test_llm_timeout_is_treated_as_unavailable(tclient, session, monkeypatch):
    async def hangs(messages, tools=None, system=None, **_):
        await asyncio.sleep(30)
        yield

    monkeypatch.setattr(voice, "llm_stream", hangs)
    monkeypatch.setattr(voice, "LLM_ROUND_TIMEOUT", 0.2)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-llm-2")))
        msgs = prompt(ws, "hello", then_end=True)
    assert json.loads(msgs[-1]["handoffData"])["reason"] == "llm_timeout"
    assert "voice.error" in event_types(session, "call-llm-2")


def test_llm_error_after_tool_still_hands_off(tclient, session, monkeypatch):
    from tests.twilio.test_voice import use

    async def second_round_fails(messages, tools=None, system=None, **_):
        if len(messages) == 1:
            yield use("list_appointments")
            yield {"type": "done", "stop_reason": "tool_use"}
        else:
            raise RuntimeError("down")

    monkeypatch.setattr(voice, "llm_stream", second_round_fails)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-llm-3")))
        msgs = prompt(ws, "what do I have", then_end=True)
    assert msgs[-1]["type"] == "end"
    assert "voice.error" in event_types(session, "call-llm-3")


def test_relay_logs_message_types_without_content(tclient, session, monkeypatch, caplog):
    monkeypatch.setattr(voice, "llm_stream", script(text("Hi there.")))
    with caplog.at_level(logging.INFO, logger="uvicorn.error.twilio.voice"):
        with tclient.websocket_connect("/twilio/relay") as ws:
            ws.send_text(json.dumps(setup_msg("call-log-1")))
            prompt(ws, "my secret words")
            ws.send_text(json.dumps({"type": "dtmf", "digit": "0"}))
            ws.receive_text()
    logged = "\n".join(r.getMessage() for r in caplog.records)
    assert "relay message type=setup" in logged and "relay message type=prompt" in logged
    assert "secret words" not in logged and "+1" not in logged


def test_bad_relay_message_does_not_end_the_call_silently(tclient, session, monkeypatch):
    monkeypatch.setattr(voice, "llm_stream", script(text("Still here.")))
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-bad-1")))
        ws.send_text(json.dumps({"type": "prompt", "voicePrompt": None, "last": True}))  # ignored
        msgs = prompt(ws, "hello")
    assert "".join(m["token"] for m in msgs) == "Still here."


def test_crash_outside_the_llm_loop_still_closes_the_turn_and_hands_off(
    tclient, session, monkeypatch
):
    from tests.twilio.test_voice import use

    def boom(self):
        raise RuntimeError("unexpected")

    monkeypatch.setattr(voice.VoiceSession, "_handoff_line", boom)
    monkeypatch.setattr(
        voice, "llm_stream", script([use("handoff_to_front_desk", reason="x", summary="y")])
    )
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-crash-1")))
        msgs = prompt(ws, "hello", then_end=True)
    assert msgs[-1]["type"] == "end" and "agent_error" in msgs[-1]["handoffData"]
    assert "front desk" in "".join(m["token"] for m in msgs if m["type"] == "text")
    assert "voice.error" in event_types(session, "call-crash-1")


def test_handoff_without_model_text_still_speaks_the_911_advisory(tclient, session, monkeypatch):
    from tests.twilio.test_voice import use

    monkeypatch.setattr(
        voice,
        "llm_stream",
        script([use("handoff_to_front_desk", reason="chest pain", summary="s", urgent=True)]),
    )
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-911-1")))
        msgs = prompt(ws, "I have chest pain", then_end=True)
    spoken = "".join(m["token"] for m in msgs if m["type"] == "text")
    assert "call 911" in spoken and "front desk" in spoken
    assert json.loads(msgs[-1]["handoffData"])["urgent"] is True
