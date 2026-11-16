import json

import pytest
from sqlmodel import select

from app.models import AuditLog, Consent, Event
from app.services.visit_support import DEMO_PATIENT_IDS
from tests.test_tools import events, maria_appointment, post

PII = ("1988-04-12", "1979-09-30", "maria.lopez@example.com", "+1")


def types(client, conv):
    return [(e["type"], e["label"]) for e in events(client, conv)]


def test_check_insurance_demo_patients_active_and_deterministic(client):
    for pid in DEMO_PATIENT_IDS:
        a = post(client, "check_insurance", {"patient_id": pid, "visit_type": "follow_up"}).json()
        b = post(client, "check_insurance", {"patient_id": pid, "visit_type": "follow_up"}).json()
        assert a == b
        assert a["ok"] and a["status"] == "active" and a["plan_name"] and a["copay_usd"] == 25
    derm = post(client, "check_insurance", {"patient_id": 1, "visit_type": "skin_check"}).json()
    assert derm["copay_usd"] == 40


def test_check_insurance_inactive_and_missing(client):
    r = post(client, "check_insurance", {"patient_id": 13}).json()
    assert r["status"] == "inactive" and r["copay_usd"] is None
    assert post(client, "check_insurance", {"patient_id": 99999}).status_code == 404


def test_preferences_maria(client):
    r = post(client, "get_patient_preferences", {"patient_id": 1, "conversation_id": "p1"}).json()
    assert r["preferred_provider"] == "Dr. X"
    assert r["preferred_clinic"] == "Lakeshore North"
    assert r["preferred_part_of_day"] == "morning"
    assert r["preferred_contact_channel"] in ("sms", "voice")
    again = post(client, "get_patient_preferences", {"patient_id": 1}).json()
    assert again == r
    other = post(client, "get_patient_preferences", {"patient_id": 50}).json()
    assert other["preferred_provider"] and other["preferred_clinic"]
    assert post(client, "get_patient_preferences", {"patient_id": 99999}).status_code == 404


def test_visit_type_rules(client):
    r = post(client, "get_visit_type_rules", {"visit_type": "Annual Physical"}).json()
    assert r["visit_type"] == "annual_physical"
    assert r["duration_minutes"] == 40
    assert "Dr. X" in r["eligible_providers"] and len(r["eligible_providers"]) == 4
    assert r["prep_notes"]
    bad = post(client, "get_visit_type_rules", {"visit_type": "nope"})
    assert bad.status_code == 404 and "annual_physical" in bad.json()["valid_visit_types"]


@pytest.mark.parametrize(
    "name", ["Lakeshore North", "Lakeshore Downtown", "lakeshore west", "west"]
)
def test_clinic_info(client, name):
    r = post(client, "get_clinic_info", {"clinic": name}).json()
    assert r["ok"] and r["hours"] and r["address"] and r["parking"]
    assert "phone" not in r


def test_clinic_info_unknown(client):
    r = post(client, "get_clinic_info", {"clinic": "Moon Base"})
    assert r.status_code == 404 and len(r.json()["valid_clinics"]) == 3


def test_send_confirmation_records_only_and_is_idempotent(client):
    appt = maria_appointment(client)["appointment_id"]
    body = {"appointment_id": appt, "conversation_id": "sc1", "channel": "sms"}
    r1 = post(client, "send_confirmation", body, key="sc-key")
    r2 = post(client, "send_confirmation", body, key="sc-key")
    assert r1.status_code == 200 and r1.json()["status"] == "recorded"
    assert r2.headers["Idempotent-Replayed"] == "true" and r2.json() == r1.json()
    seq = types(client, "sc1")
    assert sum(t == "confirmation.sent" for t, _ in seq) == 1
    assert ("tool.called", "send_confirmation") in seq
    assert ("consent.checked", "sms consent granted") in seq


def test_send_confirmation_blocked_without_consent(client, session):
    appt = maria_appointment(client)["appointment_id"]
    session.add(Consent(patient_id=1, channel="sms", granted=False, source="test"))
    session.commit()
    r = post(
        client, "send_confirmation", {"appointment_id": appt, "conversation_id": "sc2"}, key="k"
    )
    assert r.status_code == 403 and r.json()["error"] == "consent_not_granted"
    assert all(t != "confirmation.sent" for t, _ in types(client, "sc2"))
    assert (
        post(
            client, "send_confirmation", {"appointment_id": 9999, "conversation_id": "x"}
        ).status_code
        == 404
    )


def test_add_to_calendar_link_and_ics(client, monkeypatch):
    monkeypatch.delenv("PUBLIC_BASE_URL", raising=False)
    appt = maria_appointment(client)["appointment_id"]
    r = post(client, "add_to_calendar", {"appointment_id": appt, "conversation_id": "cal1"}).json()
    assert r["calendar_link"] == f"/calendar/{appt}.ics"
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://demo.example/")
    r = post(client, "add_to_calendar", {"appointment_id": appt}).json()
    assert r["calendar_link"] == f"https://demo.example/calendar/{appt}.ics"
    ics = client.get(f"/calendar/{appt}.ics")
    assert ics.status_code == 200 and ics.headers["content-type"].startswith("text/calendar")
    assert "BEGIN:VEVENT" in ics.text and "Dr. X" in ics.text
    assert "Maria" not in ics.text and "Lopez" not in ics.text
    assert client.get("/calendar/99999.ics").status_code == 404
    assert ("tool.called", "add_to_calendar") in types(client, "cal1")


def test_notify_care_team_idempotent(client):
    appt = maria_appointment(client)["appointment_id"]
    body = {
        "appointment_id": appt,
        "note": "Patient moved visit; prefers mornings.",
        "conversation_id": "nc1",
    }
    r1 = post(client, "notify_care_team", body, key="nc-key")
    r2 = post(client, "notify_care_team", body, key="nc-key")
    assert r1.json()["notified"] is True and r1.json()["team"] == "Dr. X's care team"
    assert r2.json() == r1.json() and r2.headers["Idempotent-Replayed"] == "true"
    assert sum(t == "care_team.notified" for t, _ in types(client, "nc1")) == 1


def test_update_ehr_idempotent(client):
    appt = maria_appointment(client)["appointment_id"]
    body = {"appointment_id": appt, "conversation_id": "eh1"}
    r1 = post(client, "update_ehr", body, key="eh-key")
    r2 = post(client, "update_ehr", body, key="eh-key")
    assert r1.json() == {
        "ok": True,
        "synced": True,
        "ehr_ref": f"EHR-{appt:06d}",
        "appointment_id": appt,
    }
    assert r2.json() == r1.json() and r2.headers["Idempotent-Replayed"] == "true"
    assert sum(t == "ehr.synced" for t, _ in types(client, "eh1")) == 1
    assert (
        post(client, "update_ehr", {"appointment_id": 9999, "conversation_id": "x"}).status_code
        == 404
    )


def test_writes_audited_and_emit_tool_called(client, session):
    appt = maria_appointment(client)["appointment_id"]
    calls = [
        ("send_confirmation", {"appointment_id": appt, "conversation_id": "au"}),
        ("notify_care_team", {"appointment_id": appt, "note": "n", "conversation_id": "au"}),
        ("update_ehr", {"appointment_id": appt, "conversation_id": "au"}),
        ("add_to_calendar", {"appointment_id": appt, "conversation_id": "au"}),
        ("check_insurance", {"patient_id": 1, "conversation_id": "au"}),
        ("get_patient_preferences", {"patient_id": 1, "conversation_id": "au"}),
        ("get_visit_type_rules", {"visit_type": "follow_up", "conversation_id": "au"}),
        ("get_clinic_info", {"clinic": "north", "conversation_id": "au"}),
    ]
    for tool, body in calls:
        assert post(client, tool, body, key=f"k-{tool}").status_code == 200, tool
    labels = {lab for t, lab in types(client, "au") if t == "tool.called"}
    assert labels == {t for t, _ in calls}
    actions = {
        a.action for a in session.exec(select(AuditLog).where(AuditLog.conversation_id == "au"))
    }
    assert {t for t, _ in calls} <= actions


def test_no_pii_in_responses_or_events(client, session):
    appt = maria_appointment(client)["appointment_id"]
    calls = [
        ("check_insurance", {"patient_id": 1}),
        ("get_patient_preferences", {"patient_id": 1}),
        ("send_confirmation", {"appointment_id": appt}),
        ("add_to_calendar", {"appointment_id": appt}),
        ("notify_care_team", {"appointment_id": appt, "note": "hello"}),
        ("update_ehr", {"appointment_id": appt}),
    ]
    out = ""
    for tool, body in calls:
        out += post(client, tool, {**body, "conversation_id": "pii"}, key=f"p-{tool}").text
    out += json.dumps(
        [e.payload for e in session.exec(select(Event).where(Event.conversation_id == "pii"))]
    )
    for needle in PII:
        assert needle not in out
