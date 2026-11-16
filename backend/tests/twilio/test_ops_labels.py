"""Ops events name the patient each event is about, not the conversation's first patient."""

from sqlmodel import select

from app.models import Event
from tests.twilio.conftest import JAMES, MARIA, inbound
from tests.twilio.test_sms import reply_text


def test_cancel_by_text_labels_each_event_with_its_own_patient(tclient, session, gw):
    reply_text(inbound(tclient, session, MARIA, "X"))
    raw = session.exec(select(Event)).all()
    by_id = {e.id: (e.payload or {}).get("patient_id") for e in raw}
    assert JAMES in by_id.values()

    shown = tclient.get("/twilio/ops/events", params={"limit": 500}).json()["events"]
    names = {MARIA: "Maria L.", JAMES: "James C."}
    checked = 0
    for ev in shown:
        pid = by_id[ev["id"]]
        if pid in names:
            assert ev["payload"]["patient_label"] == names[pid], ev
            checked += 1
    assert checked
    offers = [e for e in shown if e["type"] == "waitlist.offered"]
    assert offers
    # Every offer reads as the patient it was offered to, and James is among them.
    assert {e["payload"]["patient_label"] for e in offers} >= {"James C."}
    assert all(e["payload"]["patient_label"] != "Maria L." for e in offers)
    sent = [e for e in shown if e["type"] == "sms.sent" and by_id[e["id"]] == JAMES]
    assert sent and all(e["payload"]["patient_label"] == "James C." for e in sent)
