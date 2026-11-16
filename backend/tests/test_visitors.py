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
