"""A Bland cancel offers the slot to James: his offer events must not read as Maria's."""

from sqlmodel import select

from app import db
from app.models import Appointment, Event
from tests.bland.conftest import tool, verify


def test_cancel_offer_events_belong_to_the_offered_patient(client):
    conv = "ops-cancel-1"
    verify(client, conv, "maria")
    with db.new_session() as s:
        appt = s.exec(select(Appointment).where(Appointment.patient_id == 1)).first().id
    r = tool(client, "cancel", {"call_id": conv, "appointment_id": appt})
    assert r.status_code == 200, r.text

    events = client.get("/bland/ops/events", params={"limit": 500}).json()["events"]
    with db.new_session() as s:
        raw = {e.id: (e.payload or {}).get("patient_id") for e in s.exec(select(Event))}
    offers = [e for e in events if e["type"] == "waitlist.offered"]
    assert offers
    assert "James C." in {e["payload"]["patient_label"] for e in offers}
    assert all(e["payload"]["patient_label"] != "Maria L." for e in offers)
    calls = [e for e in events if e["type"] in ("call.outbound", "waitlist.offer_call")]
    assert calls and "James C." in {e["payload"]["patient_label"] for e in calls}
    assert all(e["payload"]["patient_label"] != "Maria L." for e in calls)
    consent = [
        e
        for e in events
        if e["type"] == "tool.result" and e["payload"].get("tool") == "consent_check"
    ]
    assert consent and all(e["payload"]["patient_label"] != "Maria L." for e in consent)
    cancelled = [e for e in events if e["type"] == "appointment.cancelled"]
    assert cancelled and cancelled[0]["payload"]["patient_label"] == "Maria L."
    for e in events:
        if raw.get(e["id"]) == 2:
            assert e["payload"]["patient_label"] == "James C."
