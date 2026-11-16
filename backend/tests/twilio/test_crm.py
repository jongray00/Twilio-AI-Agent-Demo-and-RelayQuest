"""Mock CRM: key auth, tier facts, shared lookup events, self-service page."""

import pytest
from sqlmodel import select

from app.models import Event
from app.twilio.models import SelfServiceToken

KEY = {"X-Records-Key": "crm-test-key"}



@pytest.fixture(autouse=True)
def crm_key(monkeypatch):
    monkeypatch.setenv("CRM_API_KEY", "crm-test-key")


def get(client, account, headers=KEY):
    return client.get(f"/twilio/crm/accounts/{account}", headers=headers)


def test_requires_the_records_key(client, session):
    assert get(client, 1001, headers={}).status_code == 401
    assert get(client, 1001, headers={"X-Records-Key": "wrong"}).status_code == 401
    refused = session.exec(select(Event).where(Event.type == "crm.lookup")).all()
    assert [e.payload["status"] for e in refused] == [401, 401]


def test_facts_for_the_demo_patients(client):
    maria = get(client, 1001).json()
    assert maria["first_name"] == "Maria" and maria["care_flags"] == ["post-op"]
    assert maria["vip"] is False and maria["synthetic"] is True
    assert "tier" not in maria  # the caller decides the tier
    james = get(client, 1002).json()
    assert james["vip"] is True and james["care_flags"] == []
    plain = get(client, 1003).json()
    assert plain["vip"] is False and plain["care_flags"] == []
    assert plain["self_service_url"].startswith("https://demo.example.test/twilio/crm/self-service/")


def test_unknown_account_is_404(client):
    assert get(client, 9999).status_code == 404
    assert get(client, "abcd").status_code == 404
    assert get(client, 1000).status_code == 404


def test_lookup_event_joins_the_call_and_carries_latency(client, session):
    get(client, 1002, headers={**KEY, "X-Call-Sid": "CAabc"})
    ev = session.exec(select(Event).where(Event.conversation_id == "call-CAabc", Event.type == "crm.lookup")).first()
    assert ev.component == "crm" and ev.payload["kind"] == "vip" and ev.payload["status"] == 200
    assert ev.payload["latency_ms"] >= 0


def test_self_service_page_uses_the_opaque_token(client, session):
    url = get(client, 1001).json()["self_service_url"]
    token = url.rsplit("/", 1)[1]
    assert get(client, 1001).json()["self_service_url"] == url  # stable per patient
    assert session.get(SelfServiceToken, token).patient_id == 1
    page = client.get(f"/twilio/crm/self-service/{token}")
    assert page.status_code == 200 and "Maria" in page.text and "synthetic" in page.text
    assert "1001" not in url
    assert client.get("/twilio/crm/self-service/nope").status_code == 404


def test_crm_accepts_basic_auth_from_studio_http_widget(tclient, monkeypatch):
    import base64

    monkeypatch.setenv("CRM_API_KEY", "k-test")
    good = base64.b64encode(b"studio:k-test").decode()
    bad = base64.b64encode(b"studio:nope").decode()
    assert tclient.get("/twilio/crm/accounts/1001", headers={"Authorization": f"Basic {good}"}).status_code == 200
    assert tclient.get("/twilio/crm/accounts/1001", headers={"Authorization": f"Basic {bad}"}).status_code == 401
