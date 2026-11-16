import threading

from fastapi.testclient import TestClient
from sqlalchemy import func
from sqlmodel import select

from app import db
from app.models import Appointment, Event, WaitlistEntry
from tests.test_tools import maria_appointment, post


def james_entry_id():
    with db.new_session() as s:
        return s.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == 2)).one().id


def event_types(conv):
    with db.new_session() as s:
        return [e.type for e in s.exec(select(Event).where(Event.conversation_id == conv)).all()]


def test_james_claims_marias_slot_and_later_appointment_is_cancelled(client):
    appt = maria_appointment(client)
    slot_id = appt["slot_id"]
    post(client, "cancel", {"appointment_id": appt["appointment_id"], "conversation_id": "mc"})

    entry_id = james_entry_id()
    r = post(
        client,
        "claim_waitlist",
        {"waitlist_entry_id": entry_id, "slot_id": slot_id, "conversation_id": "jc"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["claimed"] and body["cancelled_display"]

    with db.new_session() as s:
        booked = s.get(Appointment, body["appointment_id"])
        assert (booked.patient_id, booked.slot_id, booked.status) == (2, slot_id, "booked")
        assert s.get(WaitlistEntry, entry_id).status == "claimed"
        james_appts = s.exec(select(Appointment).where(Appointment.patient_id == 2)).all()
        statuses = {a.status: a for a in james_appts}
        assert statuses["cancelled"].cancel_reason == "moved_up_from_waitlist"
        assert statuses["booked"].id == booked.id

    types = event_types("jc")
    for t in ("waitlist.claimed", "appointment.booked", "appointment.cancelled"):
        assert t in types
    assert "waitlist.offered" not in types

    # A second claim on the same entry is rejected (no longer active).
    again = post(
        client,
        "claim_waitlist",
        {"waitlist_entry_id": entry_id, "slot_id": slot_id, "conversation_id": "jc2"},
    )
    assert again.status_code == 409


def test_claim_on_taken_slot_returns_opening_filled(client):
    appt = maria_appointment(client)  # slot still booked by Maria
    r = post(
        client,
        "claim_waitlist",
        {
            "waitlist_entry_id": james_entry_id(),
            "slot_id": appt["slot_id"],
            "conversation_id": "jc",
        },
    )
    assert r.status_code == 409
    assert r.json()["error"] == "opening_filled"
    assert "still on the waitlist" in r.json()["message"]


def test_two_waitlist_entries_racing_for_one_slot_only_one_wins(client, db_file):
    from app.main import app

    appt = maria_appointment(client)
    slot_id = appt["slot_id"]
    post(client, "cancel", {"appointment_id": appt["appointment_id"], "conversation_id": "mc"})

    first = james_entry_id()
    with db.new_session() as s:
        template = s.get(WaitlistEntry, first)
        second = WaitlistEntry(
            patient_id=3,
            visit_type=template.visit_type,
            clinic_id=template.clinic_id,
            earliest_date=template.earliest_date,
            latest_date=template.latest_date,
        )
        s.add(second)
        s.commit()
        second_id = second.id

    barrier = threading.Barrier(2)
    codes = {}

    def attempt(entry_id, conv):
        with TestClient(app) as c:
            barrier.wait()
            r = post(
                c,
                "claim_waitlist",
                {"waitlist_entry_id": entry_id, "slot_id": slot_id, "conversation_id": conv},
            )
            codes[conv] = (r.status_code, r.text)

    threads = [
        threading.Thread(target=attempt, args=(first, "race-a")),
        threading.Thread(target=attempt, args=(second_id, "race-b")),
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert sorted(c for c, _ in codes.values()) == [200, 409], codes
    with db.new_session() as s:
        active = s.exec(
            select(func.count())
            .select_from(Appointment)
            .where(Appointment.slot_id == slot_id, Appointment.status != "cancelled")
        ).one()
        statuses = sorted(s.get(WaitlistEntry, i).status for i in (first, second_id))
    assert active == 1
    assert statuses == ["active", "claimed"]
