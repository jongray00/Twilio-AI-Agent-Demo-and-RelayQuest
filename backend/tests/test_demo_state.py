from datetime import timedelta

from sqlmodel import func, select

from app.models import Appointment, Event, Hold, Slot, WaitlistEntry
from app.services import demo_state, scheduling, waitlist
from app.services.slots import UPCOMING
from app.timeutil import utcnow

MARIA, JAMES = 1, 2


def active(session, patient_id):
    return session.exec(
        select(Appointment).where(
            Appointment.patient_id == patient_id, Appointment.status.in_(UPCOMING)
        )
    ).all()


def open_slot(session, skip=40):
    taken = select(Appointment.slot_id).where(Appointment.status != "cancelled")
    return session.exec(
        select(Slot).where(Slot.start > utcnow(), Slot.id.not_in(taken)).order_by(Slot.start)
    ).all()[skip]


def test_enabled_flag(monkeypatch):
    monkeypatch.delenv("INTERACTIVE_ENABLED", raising=False)
    assert demo_state.enabled() is False
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    assert demo_state.enabled() is True


def test_reset_restores_both_patients_waitlist_and_clears_web_holds(session):
    maria_seed = active(session, MARIA)[0]
    james_seed = active(session, JAMES)[0]
    entry = session.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == JAMES)).first()
    other_before = session.exec(
        select(func.count()).select_from(Appointment).where(Appointment.patient_id > JAMES)
    ).one()

    # Maria moves; James claims the slot she freed (his later visit is released)
    moved = scheduling.reschedule(session, maria_seed.id, open_slot(session).id, "web-test-1")
    assert moved.body["ok"]
    claimed = waitlist.claim_offer(session, entry.id, maria_seed.slot_id, "web-test-2")
    assert claimed.body["ok"]
    session.add(Hold(slot_id=open_slot(session, 5).id, conversation_id="web-test-3",
                     expires_at=utcnow() + timedelta(seconds=100)))  # fmt: skip
    session.add(Hold(slot_id=open_slot(session, 6).id, conversation_id="call-live",
                     expires_at=utcnow() + timedelta(seconds=100)))  # fmt: skip
    session.commit()
    assert [a.slot_id for a in active(session, JAMES)] == [maria_seed.slot_id]
    events_before = session.exec(select(func.count()).select_from(Event)).one()

    changed = demo_state.restore_demo_state(session)

    assert [a.id for a in active(session, MARIA)] == [maria_seed.id]
    assert active(session, MARIA)[0].slot_id == maria_seed.slot_id
    assert [a.id for a in active(session, JAMES)] == [james_seed.id]
    assert session.get(WaitlistEntry, entry.id).status == "active"
    assert [h.conversation_id for h in session.exec(select(Hold)).all()] == ["call-live"]
    assert changed["appointments_restored"] == 2 and changed["holds"] == 1
    other_after = session.exec(
        select(func.count()).select_from(Appointment).where(Appointment.patient_id > JAMES)
    ).one()
    assert other_after == other_before
    assert session.exec(select(func.count()).select_from(Event)).one() >= events_before


def test_reset_is_a_no_op_on_seed_state(session):
    before = sorted((a.id, a.slot_id) for a in active(session, MARIA) + active(session, JAMES))
    changed = demo_state.restore_demo_state(session)
    after = sorted((a.id, a.slot_id) for a in active(session, MARIA) + active(session, JAMES))
    assert before == after
    assert changed["appointments_restored"] == 0 and changed["appointments_cancelled"] == 0


def test_session_caps(monkeypatch):
    demo_state.store.clear()
    sess = demo_state.store.create("x", "text", "maria")
    assert sess.conversation_id.startswith("web-x-text-")
    for _ in range(demo_state.SESSION_MESSAGE_CAP):
        demo_state.store.count_message(sess)
    try:
        demo_state.store.count_message(sess)
        raise AssertionError("expected LimitError")
    except demo_state.LimitError:
        pass
    demo_state.store.clear()
