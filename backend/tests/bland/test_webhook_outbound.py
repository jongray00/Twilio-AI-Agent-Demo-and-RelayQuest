import hashlib
import hmac
import json
from datetime import datetime
from pathlib import Path

from sqlmodel import select

from app import db
from app.bland import outbound
from app.bland.models import BlandCall
from app.bland.webhook import classify
from app.config import CLINIC_TZ, demo_patient_phone
from app.models import Consent, Event
from tests.bland.conftest import SECRET, tool, verify

ADMIN = {"X-Admin-Token": "test-admin-token"}
FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "post_call_webhook.json").read_text())


def payload(**over):
    return {**FIXTURE, **over}


def post_webhook(client, body, **kw):
    return client.post("/bland/webhook/post-call", content=json.dumps(body), **kw)


def conv_events(conv):
    with db.new_session() as s:
        return [
            (e.type, e.component, e.payload)
            for e in s.exec(
                select(Event).where(Event.conversation_id == conv).order_by(Event.id)
            ).all()
        ]


# --- post-call webhook auth ---


def test_webhook_rejects_without_credentials(client):
    assert post_webhook(client, payload()).status_code == 401
    assert post_webhook(client, payload(), params={"token": "bad"}).status_code == 401


def test_webhook_fails_closed_when_nothing_configured(client, monkeypatch):
    monkeypatch.delenv("BLAND_TOOL_SECRET")
    assert post_webhook(client, payload(), params={"token": ""}).status_code == 503


def test_webhook_accepts_shared_token(client):
    r = post_webhook(client, payload(), params={"token": SECRET})
    assert r.status_code == 200 and r.json()["ok"] is True


def test_webhook_accepts_hmac_signature_and_rejects_bad_one(client, monkeypatch):
    monkeypatch.setenv("BLAND_WEBHOOK_SECRET", "sig-secret")
    raw = json.dumps(payload())
    sig = hmac.new(b"sig-secret", raw.encode(), hashlib.sha256).hexdigest()
    ok = client.post("/bland/webhook/post-call", content=raw, headers={"X-Webhook-Signature": sig})
    assert ok.status_code == 200
    bad = client.post(
        "/bland/webhook/post-call", content=raw, headers={"X-Webhook-Signature": "0" * 64}
    )
    assert bad.status_code == 401


# --- storage, classification, events ---


def test_stores_call_and_emits_call_completed_once_per_delivery(client):
    r = post_webhook(client, payload(), params={"token": SECRET})
    assert r.json()["outcome"] == "abandoned"  # no booking events exist for this call id
    with db.new_session() as s:
        row = s.exec(select(BlandCall)).one()
        assert row.call_id == FIXTURE["call_id"]
        assert row.duration_s == 84.0 and row.status == "completed"
        assert row.recording_url and row.disposition_tag == "COMPLETED_ACTION"
        assert len(row.transcripts) == 2
    types = [t for t, *_ in conv_events(FIXTURE["call_id"])]
    assert "call.completed" in types and "audit.written" in types
    # a Bland retry updates the row instead of duplicating it
    r2 = post_webhook(client, payload(summary="updated"), params={"token": SECRET})
    assert r2.json()["updated"] is True
    with db.new_session() as s:
        assert s.exec(select(BlandCall)).one().summary == "updated"


def test_outcome_from_real_tool_events(client):
    conv = "oc-1"
    verify(client, conv)
    slot = tool(client, "find_slots", {"call_id": conv, "visit_type": "follow_up"}).json()
    sid = slot["option_1_slot_id"]
    tool(client, "hold_slot", {"call_id": conv, "slot_id": sid})
    tool(
        client,
        "book",
        {"call_id": conv, "patient_id": 1, "slot_id": sid, "visit_type": "follow_up"},
    )
    r = post_webhook(client, payload(call_id=conv), params={"token": SECRET})
    assert r.json()["outcome"] == "booked"


def test_classify_precedence_and_each_outcome():
    base = {"pathway_tags": []}
    assert classify(base, {}) == "abandoned"
    assert classify(base, {"appointment.booked": [{}]}) == "booked"
    assert classify(base, {"appointment.cancelled": [{}]}) == "cancelled"
    assert classify(base, {"appointment.rescheduled": [{}]}) == "rescheduled"
    assert classify({"pathway_tags": ["Knowledge Base Answer"]}, {}) == "answered_question"
    assert classify({"transferred_to": "+15550100102"}, {}) == "transferred_request"
    assert (
        classify(base, {"handoff.requested": [{"reason": "caller_requested_human"}]})
        == "transferred_request"
    )
    urgent = {"handoff.requested": [{"reason": "urgent_symptoms"}], "appointment.booked": [{}]}
    assert classify(base, urgent) == "transferred_urgent"
    assert (
        classify(base, {"appointment.rescheduled": [{}], "appointment.booked": [{}]})
        == "rescheduled"
    )


# --- calling window ---


def at(y, m, d, h, mi=0):
    return datetime(y, m, d, h, mi, tzinfo=CLINIC_TZ)


def test_calling_window_rules():
    ok = outbound.calling_window
    assert ok(at(2026, 11, 11, 11))[0]  # Wednesday 11:00
    assert not ok(at(2026, 11, 9, 8, 30))[0]  # Monday 8:30
    assert not ok(at(2026, 11, 9, 9, 59))[0]
    assert ok(at(2026, 11, 9, 10))[0]  # Monday 10:00
    assert not ok(at(2026, 11, 11, 7, 59))[0]
    assert not ok(at(2026, 11, 11, 17))[0]
    assert ok(at(2026, 11, 11, 16, 59))[0]
    assert not ok(at(2026, 11, 14, 11))[0]  # Saturday
    assert outbound.next_window_start(at(2026, 11, 9, 8, 30)) == at(2026, 11, 9, 10)


# --- admin outbound ---


def test_admin_endpoints_need_admin_token(client):
    assert (
        client.post("/admin/bland/call", json={"patient_id": 1, "purpose": "reminder"}).status_code
        == 401
    )


def test_call_dry_run_without_key_builds_documented_payload(client, monkeypatch):
    monkeypatch.setenv("BLAND_OUTBOUND_ENABLED", "1")
    monkeypatch.setenv("BLAND_API_KEY", "k")
    monkeypatch.setenv("BLAND_PATHWAY_ID", "pw-1")
    monkeypatch.setenv("BLAND_INBOUND_NUMBER", "+15550100101")
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://demo.example")
    sent = []
    monkeypatch.setattr(
        outbound,
        "post_call",
        lambda body: sent.append(body) or {"status": "success", "call_id": "bl-9"},
    )
    r = client.post(
        "/admin/bland/call", json={"patient_id": 1, "purpose": "reminder"}, headers=ADMIN
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["queued"] is True and body["call_id"] == "bl-9"
    assert body["to"] == "(555) 01x-xxxx"
    b = sent[0]
    assert b["phone_number"] == demo_patient_phone()
    assert b["pathway_id"] == "pw-1" and b["record"] is True and b["from"] == "+15550100101"
    assert b["webhook"].startswith("https://demo.example/bland/webhook/post-call")
    assert b["max_duration"] == 5
    assert b["request_data"]["first_name"] == "Maria"
    assert "Dr. X" in b["request_data"]["appointment_display"]
    assert "dob" not in json.dumps(b).lower()


def test_call_without_key_never_touches_network(client):
    r = client.post("/admin/bland/call", json={"patient_id": 1, "purpose": "recall"}, headers=ADMIN)
    assert r.status_code == 200 and r.json()["queued"] is False
    assert "dry run" in r.json()["note"]


def test_consent_is_checked_before_anything_else(client):
    with db.new_session() as s:
        s.add(Consent(patient_id=1, channel="voice", granted=False, source="test"))
        s.commit()
    r = client.post(
        "/admin/bland/call", json={"patient_id": 1, "purpose": "reminder"}, headers=ADMIN
    )
    assert r.status_code == 403 and r.json()["error"] == "consent_not_granted"


def test_call_blocked_monday_morning_and_reports_next_window(client, monkeypatch):
    monkeypatch.setattr(outbound, "now_local", lambda: at(2026, 11, 9, 8, 30))
    r = client.post(
        "/admin/bland/call", json={"patient_id": 1, "purpose": "reminder"}, headers=ADMIN
    )
    assert r.status_code == 409 and r.json()["error"] == "outside_calling_window"
    assert r.json()["next_window_start"].startswith("2026-11-09T10:00")


def test_waitlist_offer_needs_entry_and_slot(client):
    r = client.post(
        "/admin/bland/call", json={"patient_id": 2, "purpose": "waitlist_offer"}, headers=ADMIN
    )
    assert r.status_code == 409


def test_batch_skips_without_consent_and_uses_individual_calls_without_batch_url(
    client, monkeypatch
):
    monkeypatch.setenv("BLAND_OUTBOUND_ENABLED", "1")
    monkeypatch.setenv("BLAND_API_KEY", "k")
    monkeypatch.setenv("BLAND_PATHWAY_ID", "pw-1")
    with db.new_session() as s:
        s.add(Consent(patient_id=3, channel="voice", granted=False, source="test"))
        s.commit()
    sent = []
    monkeypatch.setattr(
        outbound,
        "post_call",
        lambda body: sent.append(body) or {"status": "success", "call_id": "x"},
    )
    r = client.post(
        "/admin/bland/batch", json={"purpose": "recall", "patient_ids": [1, 2, 3]}, headers=ADMIN
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["mode"] == "individual" and body["eligible"] == len(sent)
    assert {"patient_id": 3, "reason": "consent_not_granted"} in body["skipped"]


def test_batch_uses_documented_global_and_call_objects_when_url_set(client, monkeypatch):
    monkeypatch.setenv("BLAND_OUTBOUND_ENABLED", "1")
    monkeypatch.setenv("BLAND_API_KEY", "k")
    monkeypatch.setenv("BLAND_PATHWAY_ID", "pw-1")
    monkeypatch.setenv("BLAND_BATCH_URL", "https://example.invalid/batches")
    seen = []
    monkeypatch.setattr(
        outbound,
        "post_batch",
        lambda body: seen.append(body) or {"data": {"batch_id": "b-1"}, "errors": None},
    )
    r = client.post(
        "/admin/bland/batch", json={"purpose": "recall", "patient_ids": [1, 2]}, headers=ADMIN
    )
    assert r.json()["batch_id"] == "b-1"
    g = seen[0]["global"]
    assert "phone_number" not in g and g["pathway_id"] == "pw-1" and g["record"] is True
    assert [o["request_data"]["first_name"] for o in seen[0]["call_objects"]] == ["Maria", "James"]


def test_batch_blocked_in_closed_window(client, monkeypatch):
    monkeypatch.setattr(outbound, "now_local", lambda: at(2026, 11, 9, 9))
    r = client.post(
        "/admin/bland/batch", json={"purpose": "recall", "patient_ids": [1]}, headers=ADMIN
    )
    assert r.status_code == 409


def test_real_outbound_needs_explicit_opt_in_even_with_key_and_pathway(client, monkeypatch):
    monkeypatch.setenv("BLAND_API_KEY", "k")
    monkeypatch.setenv("BLAND_PATHWAY_ID", "pw-1")
    monkeypatch.delenv("BLAND_OUTBOUND_ENABLED", raising=False)
    r = client.post("/admin/bland/call", json={"patient_id": 1, "purpose": "recall"}, headers=ADMIN)
    assert r.status_code == 200 and r.json()["queued"] is False  # post_call would fail the test
    assert "BLAND_OUTBOUND_ENABLED" in r.json()["note"]
