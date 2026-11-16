"""Path 1 raw-code router: TwiML per tier, retry limit, background SMS, real signatures."""

import pytest
from sqlmodel import select
from twilio.request_validator import RequestValidator

from app.models import Consent, Event
from app.twilio import crm
from app.twilio.models import SmsMessage

CALL = "CA" + "1" * 32
CALLER = "+15550100777"
BASE, TOKEN = "https://demo.example.test", "test-auth-token"


@pytest.fixture(autouse=True)
def staff_by_phone(monkeypatch):
    monkeypatch.delenv("FRONT_DESK_CLIENT", raising=False)


def post(tclient, path, **extra):
    return tclient.post(path, data={"CallSid": CALL, "From": CALLER, **extra})


def types(session, conv=f"call-{CALL}"):
    return [
        (e.type, (e.payload or {}).get("kind"))
        for e in session.exec(select(Event).where(Event.conversation_id == conv).order_by(Event.id))
    ]


def test_voice_gathers_four_digits_with_say_inside(tclient, session):
    body = post(tclient, "/twilio/classic/voice").text
    assert '<Gather action="/twilio/classic/account?tries=0"' in body
    assert 'numDigits="4"' in body
    assert "Lakeshore Family Health" in body and "synthetic" in body
    assert body.index("<Say") < body.index("</Gather>")  # prompt inside, so a keypress barges in
    assert '<Redirect method="POST">/twilio/classic/voice?tries=1</Redirect>' in body
    assert ("ivr.webhook", "gather") in types(session)


def test_urgent_and_vip_dial_staff_with_whisper_and_spoken_fallback(tclient, session):
    for digits, tier in (("1001", "urgent"), ("1002", "vip")):
        body = post(tclient, "/twilio/classic/account", Digits=digits).text
        assert "<Dial" in body and "+15550100102" in body  # FRONT_DESK_PHONE in the test env
        assert "/twilio/classic/whisper?conv=call-" in body
        assert body.index("</Dial>") < body.rindex("<Say")  # fallback runs after the Dial
        assert ("ivr.routed", tier) in types(session)


def test_staff_client_is_dialed_when_configured(tclient, monkeypatch):
    monkeypatch.setenv("FRONT_DESK_CLIENT", "front_desk")
    body = post(tclient, "/twilio/classic/account", Digits="1001").text
    assert "<Client" in body and "front_desk" in body and "+15550100102" not in body


def test_standard_sends_self_service_sms_to_the_caller(tclient, session, gw):
    session.add(Consent(patient_id=3, channel="sms", granted=True, source="test"))
    body = post(tclient, "/twilio/classic/account", Digits="1003").text
    assert "<Hangup" in body and "<Dial" not in body
    assert len(gw.sms) == 1
    sent = gw.sms[0]
    assert sent["to"] == CALLER and "/twilio/crm/self-service/" in sent["body"]
    assert session.exec(select(SmsMessage).where(SmsMessage.kind == "self_service")).first()
    assert ("ivr.routed", "standard") in types(session)


def test_standard_without_sms_consent_sends_nothing(tclient, session, gw):
    session.add(Consent(patient_id=3, channel="sms", granted=False, source="test"))
    post(tclient, "/twilio/classic/account", Digits="1003")
    assert gw.sms == []


def test_unknown_account_redirects_then_gives_up_after_three_tries(tclient, session):
    body = post(tclient, "/twilio/classic/account?tries=0", Digits="9999").text
    assert "/twilio/classic/voice?tries=1" in body and "<Hangup" not in body
    assert ("ivr.routed", "unknown") in types(session)
    final = post(tclient, "/twilio/classic/voice?tries=3").text
    assert "<Hangup" in body or "<Hangup" in final
    assert "<Gather" not in final


def test_lookup_failure_routes_to_staff(tclient, session, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("crm down")

    monkeypatch.setattr(crm, "lookup_account", boom)
    body = post(tclient, "/twilio/classic/account", Digits="1003").text
    assert "<Dial" in body
    assert ("ivr.routed", "crm_down") in types(session)


def test_whisper_names_the_patient_and_reason(tclient, session):
    post(tclient, "/twilio/classic/account", Digits="1001")
    body = tclient.post(
        "/twilio/classic/whisper", params={"conv": f"call-{CALL}"}
    ).text
    assert "Maria" in body and "care flag" in body and "+1" not in body


def signed(path, data):
    return {"X-Twilio-Signature": RequestValidator(TOKEN).compute_signature(BASE + path, data)}


def test_real_signature_accepts_signed_and_rejects_tampered(client, session):
    data = {"CallSid": CALL, "From": CALLER}
    ok = client.post("/twilio/classic/voice", data=data, headers=signed("/twilio/classic/voice", data))
    assert ok.status_code == 200
    bad = client.post(
        "/twilio/classic/voice", data={**data, "From": "+15550100999"},
        headers=signed("/twilio/classic/voice", data),
    )
    assert bad.status_code == 403
    missing = client.post("/twilio/classic/voice", data=data)
    assert missing.status_code == 403
    rejected = session.exec(select(Event).where(Event.type == "security.rejected")).all()
    assert [e.payload["reason"] for e in rejected] == ["invalid", "missing"]
    assert all(e.conversation_id == "security" and e.component == "security" for e in rejected)
    assert "/twilio/classic/voice" in rejected[0].label
