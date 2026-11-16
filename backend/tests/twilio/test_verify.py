from types import SimpleNamespace

import pytest
from twilio.base.exceptions import TwilioRestException

from app.db import new_session
from app.twilio import verify
from tests.twilio.test_sms import event_types

CONV = "call-CAverify"
TO = "+15550100001"


class FakeVerifications:
    def __init__(self, svc):
        self.svc = svc

    def create(self, to, channel):
        self.svc.calls.append(("send", to, channel))
        if self.svc.error:
            raise self.svc.error
        return SimpleNamespace(status="pending", sid="VE1")

    def __call__(self, to):
        def update(status):
            self.svc.calls.append(("update", to, status))
            return SimpleNamespace(status=status)

        return SimpleNamespace(update=update)


class FakeService:
    """Shaped like client.verify.v2.services(sid)."""

    def __init__(self):
        self.calls, self.error, self.check_status = [], None, "approved"
        self.verifications = FakeVerifications(self)
        self.verification_checks = SimpleNamespace(create=self._check)

    def _check(self, to, code):
        self.calls.append(("check", to, code))
        if self.error:
            raise self.error
        return SimpleNamespace(status=self.check_status)


@pytest.fixture
def svc(monkeypatch, db_file):
    monkeypatch.setenv("TWILIO_VERIFY_SERVICE_SID", "VA" + "0" * 32)
    monkeypatch.delenv("VERIFY_TO_OVERRIDE", raising=False)
    monkeypatch.delenv("VERIFY_CHANNEL", raising=False)
    fake = FakeService()
    verify.set_client(SimpleNamespace(verify=SimpleNamespace(v2=SimpleNamespace(
        services=lambda sid: fake))))  # fmt: skip
    yield fake
    verify.set_client(None)


def approved() -> bool:
    with new_session() as s:
        return verify.approved(s, CONV)


def test_start_and_check_success(svc, session):
    sent = verify.start(TO, conversation_id=CONV)
    assert sent == {"ok": True, "status": "pending", "sent_to": "the phone ending in 0001"}
    assert not approved()
    checked = verify.check(TO, "1 2 3-4 5 6", conversation_id=CONV)
    assert checked["verified"] is True
    assert svc.calls == [("send", TO, "sms"), ("check", TO, "123456")]
    assert approved()
    assert event_types(session, CONV) == ["verify.sent", "verify.checked"]


def test_wrong_code_is_pending_not_approved(svc):
    svc.check_status = "pending"
    out = verify.check(TO, "000000", conversation_id=CONV)
    assert out["verified"] is False and "did not match" in out["message"]
    assert not approved()


@pytest.mark.parametrize(
    "code,error", [(60202, "max_attempts"), (20404, "expired"), (60203, "max_sends"),
                   (99999, "verify_error")],
)  # fmt: skip
def test_twilio_errors_map_to_a_next_step(svc, code, error):
    svc.error = TwilioRestException(429, "https://verify.twilio.com", "x", code=code)
    assert verify.check(TO, "123456", conversation_id=CONV)["error"] == error
    assert verify.start(TO, conversation_id=CONV)["error"] == error
    assert not approved()


def test_unavailable_without_service_sid(monkeypatch, db_file):
    monkeypatch.delenv("TWILIO_VERIFY_SERVICE_SID", raising=False)
    assert verify.start(TO)["error"] == "verification_unavailable"
    assert verify.check(TO, "1")["error"] == "verification_unavailable"


def test_override_number_and_channel(svc, monkeypatch):
    monkeypatch.setenv("VERIFY_TO_OVERRIDE", "+15550109999")
    monkeypatch.setenv("VERIFY_CHANNEL", "call")
    verify.start(TO, conversation_id=CONV)
    verify.check(TO, "123456", conversation_id=CONV)
    assert svc.calls == [("send", "+15550109999", "call"), ("check", "+15550109999", "123456")]


def test_approve_for_test_records_an_approved_check(svc):
    assert verify.approve_for_test(TO, CONV)["status"] == "approved"
    assert svc.calls == [("update", TO, "approved")]
    assert approved()
