import json
from datetime import timedelta
from pathlib import Path

from sqlmodel import select

from app import db
from app.bland import simulate
from app.models import Appointment, AuditLog, Event, Hold, IdempotencyRecord, WaitlistEntry
from app.timeutil import utcnow
from tests.bland.conftest import HEADERS, SECRET, tool, verify


def first_slot(client, conv):
    r = tool(client, "find_slots", {"call_id": conv, "visit_type": "follow_up", "clinic": "North"})
    return r.json()["option_1_slot_id"]


# --- 1. idempotency never caches failures; hold_slot never replays ---


def test_book_before_hold_then_hold_then_book_succeeds(client):
    conv = "fix1-a"
    verify(client, conv)
    slot = first_slot(client, conv)
    book = {"call_id": conv, "patient_id": 1, "slot_id": slot, "visit_type": "follow_up"}
    early = tool(client, "book", book).json()
    assert early["success"] is False and early["error"] == "hold_required"
    with db.new_session() as s:
        assert s.exec(select(IdempotencyRecord)).all() == []  # the failure was not stored
    assert tool(client, "hold_slot", {"call_id": conv, "slot_id": slot}).json()["held"] is True
    r = tool(client, "book", book)
    assert r.json()["success"] is True and r.json()["booked"] is True
    assert "Idempotent-Replayed" not in r.headers
    # the success is replayable
    assert tool(client, "book", book).headers["Idempotent-Replayed"] == "true"


def test_expired_hold_then_hold_again_creates_a_real_hold(client):
    conv = "fix1-b"
    slot = first_slot(client, conv)
    body = {"call_id": conv, "slot_id": slot}
    assert tool(client, "hold_slot", body).json()["held"] is True
    with db.new_session() as s:
        hold = s.exec(select(Hold).where(Hold.slot_id == slot)).one()
        hold.expires_at = utcnow() - timedelta(seconds=5)
        s.add(hold)
        s.commit()
    again = tool(client, "hold_slot", body)
    assert again.json()["held"] is True and "Idempotent-Replayed" not in again.headers
    with db.new_session() as s:
        hold = s.exec(select(Hold).where(Hold.slot_id == slot)).one()
        assert hold.expires_at > utcnow()


def test_slot_taken_failure_is_not_cached_either(client):
    verify(client, "fix1-c")
    slot = first_slot(client, "fix1-c")
    tool(client, "hold_slot", {"call_id": "other", "slot_id": slot})
    verify(client, "fix1-c")
    r = tool(client, "hold_slot", {"call_id": "fix1-c", "slot_id": slot}).json()
    assert r["success"] is False and r["option_1_slot_id"]


# --- 2. success flag on every response ---


def test_success_flag_and_spec_maps_it_for_every_tool(client):
    verify(client, "fix2")
    ok = tool(client, "find_slots", {"call_id": "fix2", "visit_type": "follow_up"}).json()
    assert ok["success"] is True
    bad = tool(client, "find_slots", {"call_id": "fix2", "visit_type": "nonsense"}).json()
    assert bad["success"] is False and bad["error"] and bad["message"]
    spec = json.loads((Path(simulate.__file__).parent / "tools_spec.json").read_text())
    for t in spec["tools"]:
        names = {o["name"] for o in t["output_fields"]}
        assert {"success", "error", "result_message"} <= names or t["name"] == "verify_patient"
        assert {"success", "error"} <= names, t["name"]


def test_pathway_branches_on_success_not_on_bland_ok():
    from app.bland import pathway_def

    nodes = pathway_def.build()["nodes"]
    assert "If ok is false" not in json.dumps(nodes)
    for n in nodes:
        if n["type"] == "Webhook":
            assert any(
                r[0] in ("success", "verified", "action", "next_step")
                for r in n["data"]["responsePathways"]
            ), n["id"]
            assert any(f["name"] == "success" for f in n["data"]["responseData"]), n["id"]


# --- 3. schedule title derived from the real booking ---


def test_inbound_booking_schedule_title_matches_booked_provider(tmp_path):
    simulate.run("inbound-booking", tmp_path)
    folder = tmp_path / "inbound-booking"
    meta = json.loads((folder / "meta.json").read_text())
    sched = json.loads((folder / "schedule.json").read_text())
    events = json.loads((folder / "events.json").read_text())
    booked = next(e for e in events if e["type"] == "appointment.booked")["payload"]["display"]
    provider = sched["rows"][0]["provider"]
    assert meta["schedule_title"] == sched["title"]
    assert sched["title"].startswith(provider)
    assert provider in booked and sched["title"].split(", ", 1)[1] in booked


# --- 4. non-ASCII credentials are a 401, not a 500 ---


def test_non_ascii_credentials_are_401(client, monkeypatch):
    r = client.post("/bland/webhook/post-call", content="{}", params={"token": "pässwörd"})
    assert r.status_code == 401
    monkeypatch.setenv("BLAND_WEBHOOK_SECRET", "sig")
    r = client.post(
        "/bland/webhook/post-call",
        content="{}",
        headers={"X-Webhook-Signature": "é".encode()},
    )
    assert r.status_code == 401
    r = client.post(
        "/bland/tools/find_slots",
        json={"visit_type": "follow_up"},
        headers={"X-Tool-Secret": "é".encode()},
    )
    assert r.status_code == 401


# --- 5. patient_id bound to a verified call ---


def denied_audits(action):
    with db.new_session() as s:
        return s.exec(select(AuditLog).where(AuditLog.action == action)).all()


def test_unverified_call_cannot_list_or_book(client):
    r = tool(client, "list_appointments", {"call_id": "u1", "patient_id": 1}).json()
    assert r["success"] is False and r["error"] == "not_verified"
    assert "verify" in r["message"] and "appointment_1_display" not in r
    assert len(denied_audits("list_appointments_denied")) == 1
    with db.new_session() as s:
        types = [e.type for e in s.exec(select(Event).where(Event.conversation_id == "u1")).all()]
    assert "tool.denied" in types

    slot = first_slot(client, "u1")
    tool(client, "hold_slot", {"call_id": "u1", "slot_id": slot})
    r = tool(
        client,
        "book",
        {"call_id": "u1", "patient_id": 1, "slot_id": slot, "visit_type": "follow_up"},
    ).json()
    assert r["error"] == "not_verified"
    with db.new_session() as s:
        assert s.exec(select(Appointment).where(Appointment.slot_id == slot)).all() == []


def test_call_without_call_id_cannot_read_patient_data(client):
    r = tool(client, "list_appointments", {"patient_id": 1}).json()
    assert r["error"] == "not_verified"


def test_verifying_one_patient_does_not_unlock_another(client):
    verify(client, "u2", "james")
    r = tool(client, "list_appointments", {"call_id": "u2", "patient_id": 1}).json()
    assert r["error"] == "not_verified"
    assert tool(client, "list_appointments", {"call_id": "u2", "patient_id": 2}).json()["success"]


def test_failed_verification_binds_nothing(client):
    tool(client, "verify_patient", {"call_id": "u3", "name": "Maria Lopez", "dob": "1990-01-01"})
    r = tool(client, "list_appointments", {"call_id": "u3", "patient_id": 1}).json()
    assert r["error"] == "not_verified"


def maria_appointment_id():
    with db.new_session() as s:
        return s.exec(select(Appointment).where(Appointment.patient_id == 1)).first().id


def test_cannot_cancel_or_reschedule_someone_elses_appointment(client):
    verify(client, "u4", "james")
    appt = maria_appointment_id()
    r = tool(client, "cancel", {"call_id": "u4", "appointment_id": appt}).json()
    assert r["success"] is False and r["error"] == "not_verified"
    slot = first_slot(client, "u4")
    r = tool(
        client, "reschedule", {"call_id": "u4", "appointment_id": appt, "new_slot_id": slot}
    ).json()
    assert r["success"] is False
    with db.new_session() as s:
        assert s.get(Appointment, appt).status == "booked"
    missing = tool(client, "cancel", {"call_id": "u4", "appointment_id": 999999}).json()
    assert missing["error"] == "forbidden" and missing["success"] is False
    assert len(denied_audits("cancel_denied")) == 2


def test_cannot_claim_someone_elses_waitlist_entry(client):
    verify(client, "u5", "maria")
    with db.new_session() as s:
        entry = s.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == 2)).one().id
    r = tool(
        client, "claim_waitlist", {"call_id": "u5", "waitlist_entry_id": entry, "slot_id": 1}
    ).json()
    assert r["success"] is False and r["error"] == "not_verified"
    with db.new_session() as s:
        assert s.get(WaitlistEntry, entry).status == "active"


def test_owner_can_still_act_after_verifying(client):
    verify(client, "u6")
    appt = maria_appointment_id()
    r = tool(client, "cancel", {"call_id": "u6", "appointment_id": appt}).json()
    assert r["success"] is True and r["cancelled"] is True
    assert HEADERS["X-Tool-Secret"] == SECRET
