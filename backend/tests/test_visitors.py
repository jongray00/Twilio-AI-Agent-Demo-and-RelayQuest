import os
from datetime import timedelta

import pytest
from sqlmodel import select

from app import db
from app.models import Appointment, Patient, Visitor
from app.services import demo_state, visitors
from app.services.demo_state import DEMO_PATIENTS
from app.timeutil import utcnow


@pytest.fixture
def db_session(db_file):
    with db.new_session() as s:
        yield s


@pytest.fixture
def now():
    return utcnow()


def appointments_of(p, s):
    return s.exec(select(Appointment).where(Appointment.patient_id == p.id)).all()


def test_two_visitors_get_separate_marias(db_session, now):
    a = visitors.get_or_create(db_session, "a" * 16, now)
    b = visitors.get_or_create(db_session, "b" * 16, now)
    assert a.id != b.id and a.first_name == b.first_name == "Maria"
    aa, bb = appointments_of(a, db_session), appointments_of(b, db_session)
    assert aa and bb and {x.id for x in aa}.isdisjoint({x.id for x in bb})
    assert {x.slot_id for x in aa}.isdisjoint({x.slot_id for x in bb})


def test_same_visitor_returns_same_patient(db_session, now):
    first = visitors.get_or_create(db_session, "c" * 16, now)
    assert first.id == visitors.get_or_create(db_session, "c" * 16, now).id
    assert len(appointments_of(first, db_session)) == 1


def test_bad_visitor_id_rejected(db_session, now):
    for bad in ("../etc", "short", "A" * 16, "a" * 33, "a" * 16 + "\n"):
        with pytest.raises(ValueError):
            visitors.get_or_create(db_session, bad, now)


def test_clone_phone_never_matches_seeded_patients(db_session, now):
    p = visitors.get_or_create(db_session, "d" * 16, now)
    assert p.phone.startswith("+1555") and len(p.phone) == 12
    q = visitors.get_or_create(db_session, "h" * 16, now)
    assert q.phone != p.phone
    seeded = db_session.exec(select(Patient).where(Patient.phone == os.environ.get("DEMO_PATIENT_PHONE", ""))).all()
    assert all(x.id == DEMO_PATIENTS["maria"] for x in seeded)


def test_purge_after_24h_then_recreate(db_session, now):
    p = visitors.get_or_create(db_session, "e" * 16, now)
    visitors.link_conversation(db_session, "e" * 16, "call-CAx")
    assert visitors.purge_expired(db_session, now + timedelta(hours=25)) == 1
    assert db_session.get(Patient, p.id) is None and db_session.get(Patient, DEMO_PATIENTS["maria"]) is not None
    assert visitors.visitor_for_conversation(db_session, "call-CAx") is None
    assert visitors.get_or_create(db_session, "e" * 16, now + timedelta(hours=25)).id != p.id


def test_purge_keeps_fresh_visitors(db_session, now):
    visitors.get_or_create(db_session, "i" * 16, now)
    assert visitors.purge_expired(db_session, now + timedelta(hours=1)) == 0


def test_links_are_per_visitor(db_session, now):
    visitors.get_or_create(db_session, "f" * 16, now)
    visitors.get_or_create(db_session, "g" * 16, now)
    visitors.link_conversation(db_session, "f" * 16, "call-CA1")
    visitors.link_conversation(db_session, "f" * 16, "call-CA1")
    assert visitors.conversations_for(db_session, "g" * 16) == []
    assert visitors.conversations_for(db_session, "f" * 16) == ["call-CA1"]
    assert visitors.visitor_for_conversation(db_session, "call-CA1") == "f" * 16


def test_demo_reset_removes_visitors_only(db_session, now):
    p = visitors.get_or_create(db_session, "j" * 16, now)
    demo_state.restore_demo_state(db_session)
    assert db_session.get(Patient, p.id) is None
    assert db_session.exec(select(Visitor)).all() == []
    assert db_session.get(Patient, DEMO_PATIENTS["maria"]) is not None


def test_clone_inherits_consent_so_replies_are_not_blocked(db_session, now):
    from app.models import Consent

    clone = visitors.get_or_create(db_session, "d" * 16, now)
    src = db_session.exec(select(Consent).where(Consent.patient_id == DEMO_PATIENTS["maria"])).all()
    got = db_session.exec(select(Consent).where(Consent.patient_id == clone.id)).all()
    assert src and {(c.channel, c.granted) for c in got} == {(c.channel, c.granted) for c in src}


def upcoming_of(p, s, at):
    from app.models import Slot
    from app.services.slots import UPCOMING

    return s.exec(
        select(Appointment).join(Slot, Slot.id == Appointment.slot_id)
        .where(Appointment.patient_id == p.id, Appointment.status.in_(UPCOMING), Slot.start > at)
    ).all()


def test_returning_visitor_whose_visit_passed_gets_a_new_upcoming_one(db_session, now):
    p = visitors.get_or_create(db_session, "j" * 16, now)
    (appt,) = appointments_of(p, db_session)
    from app.models import Slot

    later = db_session.get(Slot, appt.slot_id).start + timedelta(hours=1)  # the visit is now in the past
    assert visitors.get_or_create(db_session, "j" * 16, later).id == p.id
    assert len(upcoming_of(p, db_session, later)) == 1


def test_new_visitor_after_marias_seed_visit_passed_still_gets_one(db_session, now):
    from app.models import Slot

    seed = db_session.exec(
        select(Appointment).where(Appointment.patient_id == DEMO_PATIENTS["maria"], Appointment.conversation_id == "seed")
    ).first()
    later = db_session.get(Slot, seed.slot_id).start + timedelta(hours=1)
    p = visitors.get_or_create(db_session, "k" * 16, later)
    assert len(upcoming_of(p, db_session, later)) == 1


def test_calendar_is_topped_up_two_weeks_ahead(db_session, now):
    from sqlalchemy import func

    from app.config import SCHEDULE_DAYS
    from app.models import Slot

    later = now + timedelta(days=20)  # past the seeded calendar
    p = visitors.get_or_create(db_session, "l" * 16, later)
    last = db_session.exec(select(func.max(Slot.local_date))).one()
    assert last >= (later + timedelta(days=SCHEDULE_DAYS - 4)).date()
    assert len(upcoming_of(p, db_session, later)) == 1


def test_purge_removes_a_clone_that_texted(db_session, now):
    from sqlmodel import SQLModel

    from app.twilio.models import TWILIO_TABLES, SmsConversation

    SQLModel.metadata.create_all(db.get_engine(), tables=[t.__table__ for t in TWILIO_TABLES])
    p = visitors.get_or_create(db_session, "m" * 16, now)
    db_session.add(SmsConversation(patient_id=p.id, conversation_id="sms-x"))
    db_session.commit()
    assert visitors.purge_expired(db_session, now + timedelta(hours=25)) == 1
    assert db_session.get(Patient, p.id) is None
