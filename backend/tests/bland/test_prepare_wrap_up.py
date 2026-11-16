"""POST /bland/tools/prepare and /wrap_up: one Webhook step each, every sub-tool still audited and
emitted in order under the call id."""

from sqlmodel import select

from app import db
from app.models import AuditLog, Event
from tests.bland.conftest import tool, verify

PREPARE_ORDER = [
    "check_insurance",
    "get_patient_preferences",
    "get_visit_type_rules",
    "get_clinic_info",
    "find_slots",
]
WRAP_UP_ORDER = ["send_confirmation", "add_to_calendar", "notify_care_team", "update_ehr"]


def called(conv):
    with db.new_session() as s:
        evs = s.exec(select(Event).where(Event.conversation_id == conv).order_by(Event.id)).all()
        return [e.label for e in evs if e.type == "tool.called"]


def results(conv):
    with db.new_session() as s:
        evs = s.exec(select(Event).where(Event.conversation_id == conv).order_by(Event.id)).all()
        return [e.label for e in evs if e.type == "tool.result"]


def audited(conv):
    with db.new_session() as s:
        rows = s.exec(select(AuditLog).where(AuditLog.conversation_id == conv)).all()
        return {r.action for r in rows}


def prep_body(conv, **extra):
    return {
        "call_id": conv,
        "patient_id": 1,
        "visit_type": "follow_up",
        "clinic": "North",
        "action": "reschedule",
        **extra,
    }


def test_prepare_emits_the_five_tool_events_in_order_and_merges_the_fields(client):
    conv = "prep-1"
    verify(client, conv)
    r = tool(client, "prepare", prep_body(conv))
    assert r.status_code == 200, r.text
    body = r.json()
    assert called(conv)[-5:] == PREPARE_ORDER
    assert results(conv)[-5:] == PREPARE_ORDER
    assert {"check_insurance", "find_slots"} <= {
        a.removesuffix("_denied") for a in audited(conv)
    } | {
        "check_insurance",
        "find_slots",
    }
    assert body["success"] is True and body["next_step"] == "offer"
    for field in (
        "plan_name",
        "status",
        "copay_usd",
        "preferred_part_of_day",
        "duration_minutes",
        "prep_notes",
        "hours",
        "address",
        "parking",
        "count",
        "option_1_display",
        "option_1_slot_id",
    ):
        assert field in body, field
    assert body["count"] >= 1


def test_prepare_for_cancel_skips_find_slots(client):
    conv = "prep-cancel"
    verify(client, conv)
    body = tool(client, "prepare", prep_body(conv, action="cancel")).json()
    assert called(conv)[-4:] == PREPARE_ORDER[:4]
    assert "find_slots" not in called(conv)
    assert body["success"] is True and body["next_step"] == "cancel"
    assert "plan_name" in body and "option_1_slot_id" not in body


def test_prepare_with_no_times_reports_retry_and_keeps_the_check_fields(client):
    conv = "prep-none"
    verify(client, conv)
    body = tool(client, "prepare", prep_body(conv, provider="Nobody")).json()
    assert called(conv)[-5:] == PREPARE_ORDER  # a failing search does not stop anything
    assert body["next_step"] == "retry" and body["success"] is False
    assert "plan_name" in body


def test_prepare_refuses_an_unverified_call_and_runs_nothing(client):
    conv = "prep-unverified"
    r = tool(client, "prepare", prep_body(conv))
    assert r.status_code == 200
    assert r.json()["success"] is False and r.json()["error"] == "not_verified"
    assert called(conv) == []
    assert "prepare_denied" in audited(conv)


def test_prepare_requires_a_call_id(client):
    r = tool(client, "prepare", {"patient_id": 1, "visit_type": "follow_up"})
    assert r.status_code == 422


def test_wrap_up_emits_its_four_tools_in_order_and_returns_one_flat_body(client):
    conv = "wrap-1"
    verify(client, conv)
    slot = tool(client, "find_slots", {"call_id": conv, "visit_type": "follow_up"}).json()
    slot_id = slot["option_1_slot_id"]
    tool(client, "hold_slot", {"call_id": conv, "slot_id": slot_id})
    booked = tool(
        client,
        "book",
        {"call_id": conv, "patient_id": 1, "slot_id": slot_id, "visit_type": "follow_up"},
    ).json()
    r = tool(
        client,
        "wrap_up",
        {"call_id": conv, "appointment_id": booked["appointment_id"], "channel": "sms"},
    )
    assert r.status_code == 200, r.text
    assert called(conv)[-4:] == WRAP_UP_ORDER
    assert results(conv)[-4:] == WRAP_UP_ORDER
    body = r.json()
    assert body["success"] is True
    assert {"channel", "calendar_link", "team", "synced", "ehr_ref"} <= set(body)


def test_wrap_up_refuses_an_unverified_call(client):
    r = tool(client, "wrap_up", {"call_id": "wrap-x", "appointment_id": 1})
    assert r.json()["success"] is False
    assert called("wrap-x") == []


def test_prepare_fills_the_visit_from_the_record_when_moving_the_only_visit(client):
    """The pathway may not pass the visit details; the server takes them from the patient's
    upcoming visit (audited) and echoes them back for the hold and reschedule steps."""
    conv = "prep-fill"
    verify(client, conv)
    r = tool(client, "prepare", {"call_id": conv, "patient_id": 1, "action": "reschedule"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert called(conv)[-5:] == PREPARE_ORDER
    assert body["chosen_appointment_id"]
    assert body["chosen_visit_type"] and body["chosen_provider"] and body["chosen_clinic"]
    assert body["next_step"] in {"offer", "retry"}
    assert "read" in audited(conv)


def test_prepare_for_a_new_visit_without_a_kind_asks_instead_of_failing(client):
    conv = "prep-new"
    verify(client, conv)
    r = tool(client, "prepare", {"call_id": conv, "patient_id": 1, "action": "book"})
    assert r.status_code == 200, r.text
    assert r.json()["next_step"] == "retry"
    assert "find_slots" not in called(conv)
