"""Per-visitor demo sessions, vendor-neutral. Each visitor id gets its own clone of the demo
patient (and her upcoming appointments) so two visitors never see or change each other's data.
Clones last VISITOR_TTL from the visitor's latest start and are purged; seeded patients are never
touched.
"""

import re
from datetime import datetime, time, timedelta

from sqlalchemy import delete, inspect
from sqlmodel import Session, SQLModel, select

from app.models import (
    Appointment,
    Consent,
    Patient,
    Slot,
    Visitor,
    VisitorConversation,
)
from app.services.demo_state import DEMO_PATIENTS
from app.services.slots import UPCOMING
from app.timeutil import local_to_utc, to_local

VISITOR_ID = re.compile(r"[a-z0-9]{16,32}")
VISITOR_TTL = timedelta(hours=24)
PHONE_PREFIX = "+1555"  # clone numbers never match a real caller
_FIRST_COUNTER = 1000000


def _check(visitor_id: str) -> None:
    if not isinstance(visitor_id, str) or not VISITOR_ID.fullmatch(visitor_id):
        raise ValueError("invalid visitor id")


def _next_phone(session: Session) -> str:
    rows = session.exec(select(Patient.phone).where(Patient.phone.like(PHONE_PREFIX + "_______"))).all()
    used = [int(p[len(PHONE_PREFIX) :]) for p in rows if p[len(PHONE_PREFIX) :].isdigit()]
    return f"{PHONE_PREFIX}{max(used, default=_FIRST_COUNTER - 1) + 1:07d}"


def _free_slot(session: Session, like: Slot) -> Slot:
    """The nearest unbooked slot with the same provider at or after the original's time."""
    taken = select(Appointment.slot_id).where(Appointment.status != "cancelled")
    q = select(Slot).where(Slot.id.not_in(taken), Slot.start >= like.start)
    slot = session.exec(
        q.where(Slot.provider_id == like.provider_id).order_by(Slot.start)
    ).first() or session.exec(q.order_by(Slot.start)).first()
    if slot is None:
        raise RuntimeError("no free slot to clone the demo appointment onto")
    return slot


def _ensure_upcoming(session: Session, patient_id: int, visitor_id: str, now: datetime) -> None:
    """A clone always has a visit ahead to move. When its last one has passed (a returning visitor,
    or a new one after the seeded visit's day), book the demo visit again: two weekdays out at
    2:40 PM with Maria's provider, or the nearest free slot after that."""
    ahead = session.exec(
        select(Appointment.id)
        .join(Slot, Slot.id == Appointment.slot_id)
        .where(Appointment.patient_id == patient_id, Appointment.status.in_(UPCOMING), Slot.start > now)
    ).first()
    if ahead is not None:
        return
    from app.seed import _weekday_on_or_after, extend_schedule

    today = to_local(now).date()
    extend_schedule(session, today)
    model = session.exec(
        select(Appointment, Slot)
        .join(Slot, Slot.id == Appointment.slot_id)
        .where(Appointment.patient_id == DEMO_PATIENTS["maria"])
        .order_by(Appointment.id)
    ).first()
    day = _weekday_on_or_after(today + timedelta(days=2))
    like = Slot(provider_id=model[1].provider_id if model else None, start=local_to_utc(datetime.combine(day, time(14, 40))))
    session.add(
        Appointment(
            patient_id=patient_id,
            slot_id=_free_slot(session, like).id,
            visit_type=model[0].visit_type if model else "follow_up",
            status="booked",
            conversation_id=f"visitor-{visitor_id}",
        )
    )
    session.flush()


def get_or_create(session: Session, visitor_id: str, now: datetime) -> Patient:
    _check(visitor_id)
    existing = session.get(Visitor, visitor_id)
    if existing is not None:
        patient = session.get(Patient, existing.patient_id)
        if patient is not None:
            _ensure_upcoming(session, patient.id, visitor_id, now)
            session.commit()
            return patient
        session.delete(existing)
        session.flush()

    src = session.get(Patient, DEMO_PATIENTS["maria"])
    clone = Patient(
        first_name=src.first_name,
        last_name=src.last_name,
        dob=src.dob,
        phone=_next_phone(session),
        email=src.email,
        preferred_clinic_id=src.preferred_clinic_id,
    )
    session.add(clone)
    session.flush()
    originals = session.exec(
        select(Appointment, Slot)
        .join(Slot, Slot.id == Appointment.slot_id)
        .where(
            Appointment.patient_id == src.id,
            Appointment.status.in_(UPCOMING),
            Slot.start > now,
        )
        .order_by(Slot.start)
    ).all()
    for appt, slot in originals:
        target = _free_slot(session, slot)
        session.add(
            Appointment(
                patient_id=clone.id,
                slot_id=target.id,
                visit_type=appt.visit_type,
                status="booked",
                conversation_id=f"visitor-{visitor_id}",
            )
        )
        session.flush()
    # The text agent's replies pass the same consent check as any message, so the clone needs
    # the consent the seeded patient has.
    for c in session.exec(select(Consent).where(Consent.patient_id == src.id)).all():
        session.add(
            Consent(patient_id=clone.id, channel=c.channel, granted=c.granted, source="visitor_clone")
        )
    _ensure_upcoming(session, clone.id, visitor_id, now)
    session.add(Visitor(id=visitor_id, patient_id=clone.id, created_at=now))
    session.commit()
    return clone


def touch(session: Session, visitor_id: str, now: datetime) -> None:
    """Restart the visitor's TTL: the purge counts from the last visit, not the first. No commit."""
    row = session.get(Visitor, visitor_id)
    if row is not None:
        row.created_at = now
        session.add(row)


def link_conversation(session: Session, visitor_id: str, conversation_id: str) -> None:
    _check(visitor_id)
    found = session.exec(
        select(VisitorConversation).where(VisitorConversation.conversation_id == conversation_id)
    ).first()
    if found is not None:
        return
    session.add(VisitorConversation(visitor_id=visitor_id, conversation_id=conversation_id))
    session.commit()


def conversations_for(session: Session, visitor_id: str) -> list[str]:
    rows = session.exec(
        select(VisitorConversation)
        .where(VisitorConversation.visitor_id == visitor_id)
        .order_by(VisitorConversation.id)
    ).all()
    return [r.conversation_id for r in rows]


def visitor_for_conversation(session: Session, conversation_id: str) -> str | None:
    row = session.exec(
        select(VisitorConversation).where(VisitorConversation.conversation_id == conversation_id)
    ).first()
    return row.visitor_id if row else None


def _delete_visitors(session: Session, visitors: list[Visitor]) -> None:
    for v in visitors:
        for link in session.exec(
            select(VisitorConversation).where(VisitorConversation.visitor_id == v.id)
        ).all():
            session.delete(link)
        for link in session.exec(
            select(VisitorConversation).where(VisitorConversation.visitor_id == v.id)
        ).all():
            session.delete(link)
        session.flush()
        session.delete(v)
        session.flush()
        for table in _patient_tables(session):  # every row that points at the clone, channel tables too
            session.execute(delete(table).where(table.c.patient_id == v.patient_id))
        patient = session.get(Patient, v.patient_id)
        if patient is not None:
            session.delete(patient)
        session.flush()
    session.flush()


def _patient_tables(session: Session) -> list:
    """Tables with a patient_id foreign key that exist in this database (the visitor table aside)."""
    existing = set(inspect(session.connection()).get_table_names())
    return [
        t for t in SQLModel.metadata.sorted_tables
        if t.name in existing and t.name != Visitor.__tablename__ and "patient_id" in t.c
        and any(fk.column.table.name == Patient.__tablename__ for fk in t.c.patient_id.foreign_keys)
    ]  # fmt: skip


def purge_expired(session: Session, now: datetime) -> int:
    old = session.exec(select(Visitor).where(Visitor.created_at < now - VISITOR_TTL)).all()
    _delete_visitors(session, list(old))
    session.commit()
    return len(old)


def purge_all(session: Session) -> int:
    """Remove every visitor clone (used by the demo reset). Does not commit."""
    everyone = list(session.exec(select(Visitor)).all())
    _delete_visitors(session, everyone)
    return len(everyone)
