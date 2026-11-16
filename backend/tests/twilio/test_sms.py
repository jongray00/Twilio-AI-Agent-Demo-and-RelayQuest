from urllib.parse import parse_qsl

from sqlmodel import select
from twilio.request_validator import RequestValidator

from app.llm import adapter
from app.models import Appointment, Consent, Event
from app.twilio import intent
from app.twilio.models import SmsConversation, SmsMessage
from tests.conftest import ADMIN
from tests.twilio.conftest import FIXTURES, MARIA, inbound, maria_appointment


def reply_text(resp) -> str:
    assert resp.status_code == 200
    text = resp.text
    if "<Message>" not in text:
        return ""
    return text.split("<Message>")[1].split("</Message>")[0].replace("&amp;", "&")


def event_types(session, conv=None):
    q = select(Event).order_by(Event.id)
    if conv:
        q = q.where(Event.conversation_id == conv)
    return [e.type for e in session.exec(q).all()]


def conv_of(session, patient_id=MARIA):
    return (
        session.exec(select(SmsConversation).where(SmsConversation.patient_id == patient_id))
        .first()
        .conversation_id
    )


# ---------- signature ----------


def test_signature_valid_invalid_and_public_url_rebuild(client):
    body = (FIXTURES / "sms_inbound.txt").read_text().strip()
    params = dict(parse_qsl(body))
    # The request reaches the app as http://testserver/...; Twilio signed the public URL.
    sig = RequestValidator("test-auth-token").compute_signature(
        "https://demo.example.test/twilio/sms/inbound", params
    )
    ok = client.post(
        "/twilio/sms/inbound",
        content=body,
        headers={"X-Twilio-Signature": sig, "Content-Type": "application/x-www-form-urlencoded"},
    )
    assert ok.status_code == 200
    bad = client.post(
        "/twilio/sms/inbound",
        content=body,
        headers={"X-Twilio-Signature": "nope", "Content-Type": "application/x-www-form-urlencoded"},
    )
    assert bad.status_code == 403
    missing = client.post("/twilio/sms/inbound", content=body)
    assert missing.status_code == 403
    # A signature computed over the local Host URL must not pass.
    local = RequestValidator("test-auth-token").compute_signature(
        "http://testserver/twilio/sms/inbound", params
    )
    assert (
        client.post(
            "/twilio/sms/inbound",
            content=body,
            headers={
                "X-Twilio-Signature": local,
                "Content-Type": "application/x-www-form-urlencoded",
            },
        ).status_code
        == 403
    )


def test_missing_auth_token_fails_closed(client, monkeypatch):
    monkeypatch.delenv("TWILIO_AUTH_TOKEN")
    r = client.post("/twilio/sms/status", data={"MessageSid": "SM1"})
    assert r.status_code == 503


# ---------- reminder and reschedule ----------


def test_reminder_then_reschedule_flow(tclient, session, gw):
    appt = maria_appointment(session)
    r = tclient.post(
        "/admin/twilio/send-reminder",
        json={"appointment_id": appt.id, "touch": "48h"},
        headers=ADMIN,
    )
    assert r.status_code == 200, r.text
    conv = r.json()["conversation_id"]
    sent = gw.sms[0]
    assert sent["body"].startswith("Hi Maria, it's Lakeshore Family Health. See you ")
    assert "with Dr. X. Need to move it? Text back and I'll help." in sent["body"]
    assert sent["body"].endswith("Reply STOP to opt out.")
    assert "Reply C" not in sent["body"]
    assert sent["status_callback"] == "https://demo.example.test/twilio/sms/status"

    options = reply_text(inbound(tclient, session, MARIA, "R"))
    assert "1)" in options and "2)" in options and "3)" in options

    done = reply_text(inbound(tclient, session, MARIA, "2", sid="SMchoose2"))
    assert "Your visit is now" in done
    session.expire_all()
    moved = session.exec(
        select(Appointment).where(Appointment.patient_id == MARIA, Appointment.status == "booked")
    ).first()
    assert moved.slot_id != appt.slot_id
    assert session.get(Appointment, appt.id).status == "cancelled"
    types = event_types(session, conv)
    for t in (
        "sms.sent",
        "sms.received",
        "appointment.rescheduled",
        "consent.checked",
        "slot.held",
    ):
        assert t in types
    rows = session.exec(select(SmsMessage).where(SmsMessage.conversation_id == conv)).all()
    assert {r.direction for r in rows} == {"inbound", "outbound"}


def test_reminder_blocked_without_sms_consent(tclient, session, gw):
    session.add(Consent(patient_id=MARIA, channel="sms", granted=False, source="test"))
    session.commit()
    appt = maria_appointment(session)
    r = tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    assert r.status_code == 409
    assert gw.sms == []
    row = session.exec(select(SmsMessage).where(SmsMessage.status == "blocked")).first()
    assert row is not None


def test_reminder_requires_admin_token(tclient):
    assert (
        tclient.post("/admin/twilio/send-reminder", json={"appointment_id": 1}).status_code == 401
    )


def test_confirm_keyword(tclient, session):
    reply = reply_text(inbound(tclient, session, MARIA, "C"))
    assert "confirmed" in reply
    session.expire_all()
    assert maria_appointment(session).status == "confirmed"
    assert "appointment.confirmed" in event_types(session)


def test_cancel_keyword_is_idempotent_on_message_sid(tclient, session):
    first = reply_text(inbound(tclient, session, MARIA, "X", sid="SMcancel1"))
    assert "is cancelled" in first
    again = reply_text(inbound(tclient, session, MARIA, "X", sid="SMcancel1"))
    assert again == first  # Twilio retry: same reply, no second cancel
    cancels = [t for t in event_types(session) if t == "appointment.cancelled"]
    assert len(cancels) == 1


def test_free_text_cancel_asks_before_cancelling(tclient, session, monkeypatch):
    async def fake(*a, **k):
        return {"intent": "cancel"}

    monkeypatch.setattr(adapter, "complete_json", fake)
    reply = reply_text(inbound(tclient, session, MARIA, "sorry, I can't make it"))
    assert "reply X" in reply
    session.expire_all()
    assert maria_appointment(session).status == "booked"


def test_stop_revokes_consent_and_blocks_later_sends(tclient, session, gw):
    resp = inbound(tclient, session, MARIA, "STOP", OptOutType="STOP")
    assert reply_text(resp) == ""  # Twilio sends the opt-out confirmation itself
    session.expire_all()
    latest = session.exec(
        select(Consent)
        .where(Consent.patient_id == MARIA, Consent.channel == "sms")
        .order_by(Consent.id.desc())
    ).first()
    assert latest.granted is False and latest.source == "sms_stop"
    appt = maria_appointment(session)
    r = tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    assert r.status_code == 409 and gw.sms == []


def test_unknown_number_gets_empty_reply(tclient, session):
    r = tclient.post(
        "/twilio/sms/inbound",
        data={"MessageSid": "SMx", "From": "+15550199999", "Body": "C"},
    )
    assert reply_text(r) == ""


# ---------- intent classifier ----------


def test_keyword_fallback_when_llm_fails(tclient, session, gw):
    # conftest makes complete_json raise, so this exercises the fallback.
    reply = reply_text(inbound(tclient, session, MARIA, "can you call me please"))
    assert "calling you now" in reply
    assert len(gw.calls) == 1
    assert gw.calls[0]["url"].startswith(
        "https://demo.example.test/twilio/voice/outbound?conversation_id="
    )
    assert "handoff.requested" in event_types(session)


def test_llm_intent_is_used_and_validated(tclient, session, monkeypatch):
    async def fake(*a, **k):
        return {"intent": "confirm"}

    monkeypatch.setattr(adapter, "complete_json", fake)
    assert "confirmed" in reply_text(inbound(tclient, session, MARIA, "see you there!"))

    async def junk(*a, **k):
        return {"intent": "delete_everything"}

    monkeypatch.setattr(adapter, "complete_json", junk)
    import asyncio

    assert asyncio.run(intent.classify("please reschedule me")) == "reschedule"


def test_call_me_without_voice_consent_falls_back_to_text(tclient, session, gw):
    session.add(Consent(patient_id=MARIA, channel="voice", granted=False, source="test"))
    session.commit()
    reply = reply_text(inbound(tclient, session, MARIA, "CALL"))
    assert "team member will call you" in reply
    assert gw.calls == []


# ---------- status callbacks ----------


def test_status_callbacks(tclient, session, gw):
    appt = maria_appointment(session)
    tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    sid = gw.sms[0]["sid"]
    conv = conv_of(session)
    tclient.post("/twilio/sms/status", data={"MessageSid": sid, "MessageStatus": "delivered"})
    tclient.post("/twilio/sms/status", data={"MessageSid": sid, "MessageStatus": "sent"})
    session.expire_all()
    row = session.exec(select(SmsMessage).where(SmsMessage.sid == sid)).first()
    assert row.status == "delivered"  # late "sent" must not move it backwards
    assert "fallback.voice" not in event_types(session, conv)

    tclient.post(
        "/twilio/sms/status",
        data={"MessageSid": sid, "MessageStatus": "undelivered", "ErrorCode": "30003"},
    )
    session.expire_all()
    assert (
        session.exec(select(SmsMessage).where(SmsMessage.sid == sid)).first().status
        == "undelivered"
    )
    assert "fallback.voice" in event_types(session, conv)


def test_fixture_payloads_parse(tclient, session):
    body = (FIXTURES / "sms_status_delivered.txt").read_text().strip()
    r = tclient.post(
        "/twilio/sms/status",
        content=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert r.status_code == 200
