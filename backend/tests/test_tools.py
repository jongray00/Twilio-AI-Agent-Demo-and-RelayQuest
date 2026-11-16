import threading
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlmodel import func, select

from app import db
from app.models import Appointment, AuditLog, Hold, WaitlistEntry
from app.timeutil import utcnow

from tests.conftest import ADMIN

MARIA = {"name": "Maria Lopez", "dob": "1988-04-12"}


def post(client, tool, body, key=None):
    headers = {**ADMIN, **({"Idempotency-Key": key} if key else {})}
    return client.post(f"/tools/{tool}", json=body, headers=headers)


def events(client, conv):
    return client.get("/events", params={"conversation_id": conv}, headers=ADMIN).json()["events"]


def test_core_tools_and_event_feed_need_the_admin_token(client):
    assert client.post("/tools/list_appointments", json={"patient_id": 1}).status_code == 401
    assert client.post("/tools/cancel", json={"appointment_id": 1}).status_code == 401
    assert client.get("/events").status_code == 401
    assert client.get("/events/stream").status_code == 401
    assert client.get("/events", headers=ADMIN).status_code == 200


def first_open_slot(client, conv, **filters):
    r = post(client, "find_slots", {"visit_type": "follow_up", "conversation_id": conv, **filters})
    assert r.status_code == 200, r.text
    return r.json()["slots"][0]["slot_id"]


def maria_appointment(client, conv="lookup"):
    r = post(client, "list_appointments", {"patient_id": 1, "conversation_id": conv})
    return r.json()["appointments"][0]


def is_subsequence(needle, haystack):
    it = iter(haystack)
    return all(any(x == y for y in it) for x in needle)


# 1. Happy path
def test_happy_path_verify_find_hold_book_emits_events_in_order(client):
    conv = "happy-1"
    r = post(client, "verify_patient", {**MARIA, "conversation_id": conv})
    assert r.json() == {"ok": True, "verified": True, "patient_id": 1, "first_name": "Maria"}

    slot_id = first_open_slot(client, conv, clinic="Lakeshore North")
    assert (
        post(client, "hold_slot", {"slot_id": slot_id, "conversation_id": conv}).status_code == 200
    )
    r = post(
        client,
        "book",
        {"patient_id": 1, "slot_id": slot_id, "visit_type": "follow_up", "conversation_id": conv},
    )
    assert r.status_code == 200
    assert r.json()["booked"] is True
    assert "Lakeshore North" in r.json()["display"]

    seq = [(e["type"], e["label"]) for e in events(client, conv)]
    expected = [
        ("tool.called", "verify_patient"),
        ("tool.result", "verify_patient"),
        ("tool.called", "find_slots"),
        ("tool.result", "find_slots"),
        ("tool.called", "hold_slot"),
        ("slot.held", "Slot held"),
        ("tool.result", "hold_slot"),
        ("tool.called", "book"),
        ("appointment.booked", "Appointment booked"),
        ("tool.result", "book"),
    ]
    assert is_subsequence(expected, seq), seq
    times = [e["t"] for e in events(client, conv)]
    assert times == sorted(times)


def test_verify_never_says_which_part_was_wrong(client):
    wrong_dob = post(client, "verify_patient", {"name": "Maria Lopez", "dob": "1988-04-13"}).json()
    wrong_name = post(client, "verify_patient", {"name": "Mario Lopez", "dob": "1988-04-12"}).json()
    assert wrong_dob == wrong_name
    assert wrong_dob["verified"] is False


# 2. Race: exactly one booking wins
def test_concurrent_hold_and_book_only_one_succeeds(db_file):
    from app.main import app

    slot_id = None
    with TestClient(app) as c:
        slot_id = first_open_slot(c, "race-setup")

    barrier = threading.Barrier(2)
    results = {}

    def attempt(conv, patient_id):
        with TestClient(app) as c:  # separate client, separate DB session per request
            barrier.wait()
            hold = post(c, "hold_slot", {"slot_id": slot_id, "conversation_id": conv})
            book = post(
                c,
                "book",
                {
                    "patient_id": patient_id,
                    "slot_id": slot_id,
                    "visit_type": "follow_up",
                    "conversation_id": conv,
                },
            )
            results[conv] = (hold, book)

    threads = [
        threading.Thread(target=attempt, args=("race-a", 1)),
        threading.Thread(target=attempt, args=("race-b", 3)),
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    book_codes = sorted(r[1].status_code for r in results.values())
    assert book_codes == [200, 409], {k: (h.text, b.text) for k, (h, b) in results.items()}
    loser = next(b for _, b in results.values() if b.status_code == 409).json()
    assert loser["error"] == "slot_unavailable"
    assert len(loser["alternatives"]) == 2
    assert slot_id not in {a["slot_id"] for a in loser["alternatives"]}

    with db.new_session() as s:
        active = s.exec(
            select(func.count())
            .select_from(Appointment)
            .where(Appointment.slot_id == slot_id, Appointment.status != "cancelled")
        ).one()
    assert active == 1


def test_database_rejects_second_active_appointment_for_a_slot(session):
    slot_id = session.exec(select(Appointment.slot_id).where(Appointment.id == 1)).one()
    session.add(Appointment(patient_id=3, slot_id=slot_id, visit_type="follow_up"))
    with pytest.raises(IntegrityError):
        session.commit()
    session.rollback()
    # A cancelled row on the same slot is allowed.
    session.add(
        Appointment(patient_id=3, slot_id=slot_id, visit_type="follow_up", status="cancelled")
    )
    session.commit()


# 3. Idempotency
def test_same_idempotency_key_books_once_with_identical_response(client):
    conv = "idem-1"
    slot_id = first_open_slot(client, conv)
    hold_body = {"slot_id": slot_id, "conversation_id": conv}
    h1 = post(client, "hold_slot", hold_body, key="hold-key")
    h2 = post(client, "hold_slot", hold_body, key="hold-key")
    assert (h1.status_code, h1.json()) == (h2.status_code, h2.json())

    body = {"patient_id": 1, "slot_id": slot_id, "visit_type": "follow_up", "conversation_id": conv}
    r1 = post(client, "book", body, key="book-key")
    r2 = post(client, "book", body, key="book-key")
    assert r1.status_code == r2.status_code == 200
    assert r1.json() == r2.json()
    assert r2.headers.get("Idempotent-Replayed") == "true"

    with db.new_session() as s:
        n = s.exec(
            select(func.count()).select_from(Appointment).where(Appointment.slot_id == slot_id)
        ).one()
    assert n == 1

    reused = post(client, "book", {**body, "patient_id": 3}, key="book-key")
    assert reused.status_code == 422


# 4. Hold expiry
def test_expired_hold_no_longer_blocks_another_conversation(client):
    slot_id = first_open_slot(client, "exp-a")
    assert (
        post(client, "hold_slot", {"slot_id": slot_id, "conversation_id": "exp-a"}).status_code
        == 200
    )
    blocked = post(client, "hold_slot", {"slot_id": slot_id, "conversation_id": "exp-b"})
    assert blocked.status_code == 409

    with db.new_session() as s:
        hold = s.exec(select(Hold).where(Hold.slot_id == slot_id)).one()
        hold.expires_at = utcnow() - timedelta(seconds=121)
        s.add(hold)
        s.commit()

    taken = post(client, "hold_slot", {"slot_id": slot_id, "conversation_id": "exp-b"})
    assert taken.status_code == 200
    late = post(
        client,
        "book",
        {
            "patient_id": 1,
            "slot_id": slot_id,
            "visit_type": "follow_up",
            "conversation_id": "exp-a",
        },
    )
    assert late.status_code == 409


# 5. Reschedule atomicity
def test_reschedule_to_taken_slot_leaves_original_booked(client):
    original = maria_appointment(client)
    target = first_open_slot(client, "james-conv")
    post(client, "hold_slot", {"slot_id": target, "conversation_id": "james-conv"})
    r = post(
        client,
        "book",
        {
            "patient_id": 2,
            "slot_id": target,
            "visit_type": "follow_up",
            "conversation_id": "james-conv",
        },
    )
    assert r.status_code == 200

    r = post(
        client,
        "reschedule",
        {
            "appointment_id": original["appointment_id"],
            "new_slot_id": target,
            "conversation_id": "maria",
        },
    )
    assert r.status_code == 409
    assert len(r.json()["alternatives"]) == 2

    with db.new_session() as s:
        appt = s.get(Appointment, original["appointment_id"])
        assert appt.status == "booked"
        assert (
            s.exec(
                select(func.count()).select_from(Appointment).where(Appointment.patient_id == 1)
            ).one()
            == 1
        )


def test_reschedule_moves_the_appointment(client):
    original = maria_appointment(client)
    target = first_open_slot(client, "maria-r")
    r = post(
        client,
        "reschedule",
        {
            "appointment_id": original["appointment_id"],
            "new_slot_id": target,
            "conversation_id": "maria-r",
        },
    )
    assert r.status_code == 200, r.text
    with db.new_session() as s:
        assert s.get(Appointment, original["appointment_id"]).status == "cancelled"
        assert s.get(Appointment, r.json()["appointment_id"]).slot_id == target
    assert "appointment.rescheduled" in [e["type"] for e in events(client, "maria-r")]


# 6. Cancel triggers waitlist offers
def test_cancel_emits_cancelled_and_waitlist_offer_for_james(client):
    conv = "cancel-1"
    appt = maria_appointment(client)
    r = post(client, "cancel", {"appointment_id": appt["appointment_id"], "conversation_id": conv})
    assert r.status_code == 200
    assert r.json()["waitlist_offers"] >= 1

    evs = events(client, conv)
    types = [e["type"] for e in evs]
    assert "appointment.cancelled" in types
    assert types.index("appointment.cancelled") < types.index("waitlist.offered")

    with db.new_session() as s:
        james_entry = s.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == 2)).one()
    offers = [e["payload"] for e in evs if e["type"] == "waitlist.offered"]
    assert offers[0]["patient_id"] == 2
    assert offers[0]["waitlist_entry_id"] == james_entry.id
    assert offers[0]["slot_id"] == appt["slot_id"]


# 7. Every tool call writes an audit row
def test_every_tool_call_writes_an_audit_row(client):
    conv = "audit-1"
    slot_id = first_open_slot(client, conv)
    appt = maria_appointment(client, conv)
    calls = [
        ("verify_patient", {**MARIA, "conversation_id": conv}),
        ("verify_patient", {"phone": "+15550100001", "dob": "1988-04-12", "conversation_id": conv}),
        ("consent_check", {"patient_id": 1, "channel": "sms", "conversation_id": conv}),
        ("hold_slot", {"slot_id": slot_id, "conversation_id": conv}),
        (
            "book",
            {
                "patient_id": 1,
                "slot_id": slot_id,
                "visit_type": "follow_up",
                "conversation_id": conv,
            },
        ),
        (
            "reschedule",
            {
                "appointment_id": appt["appointment_id"],
                "new_slot_id": slot_id,
                "conversation_id": conv,
            },
        ),
        ("cancel", {"appointment_id": appt["appointment_id"], "conversation_id": conv}),
        (
            "handoff",
            {"conversation_id": conv, "reason": "caller_request", "summary": "Wants a human."},
        ),
        (
            "list_appointments",
            {"patient_id": 999999, "conversation_id": conv},
        ),  # 404 is audited too
    ]
    for tool, body in calls:
        post(client, tool, body)

    with db.new_session() as s:
        actions = s.exec(select(AuditLog.action).where(AuditLog.conversation_id == conv)).all()
    # find_slots + list_appointments came from the helpers above.
    assert len(actions) == len(calls) + 2
    for tool in {
        "verify_patient",
        "list_appointments",
        "find_slots",
        "hold_slot",
        "book",
        "reschedule",
        "cancel",
        "consent_check",
        "handoff",
    }:
        assert tool in actions, tool
    audit_events = [e for e in events(client, conv) if e["type"] == "audit.written"]
    assert len(audit_events) == len(actions)
