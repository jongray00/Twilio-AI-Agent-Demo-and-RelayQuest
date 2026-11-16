"""Per-visitor demo sessions, vendor-neutral. Each visitor id gets its own clone of the demo
patient (and her upcoming appointments) so two visitors never see or change each other's data.
Clones last VISITOR_TTL from the visitor's latest start and are purged; seeded patients are never
touched.
"""

import re
from datetime import datetime, timedelta

from sqlmodel import Session, select

from app.models import (
    Appointment,
    Consent,
    Patient,
    Slot,
    Visitor,
    VisitorConversation,
    WaitlistEntry,
)
from app.services.demo_state import DEMO_PATIENTS
from app.services.slots import UPCOMING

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


def get_or_create(session: Session, visitor_id: str, now: datetime) -> Patient:
    _check(visitor_id)
    existing = session.get(Visitor, visitor_id)
    if existing is not None:
        patient = session.get(Patient, existing.patient_id)
        if patient is not None:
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
        for appt in session.exec(
            select(Appointment).where(Appointment.patient_id == v.patient_id)
        ).all():
            session.delete(appt)
        for model in (WaitlistEntry, Consent):
            for row in session.exec(select(model).where(model.patient_id == v.patient_id)).all():
                session.delete(row)
        session.flush()
        session.delete(v)
        session.flush()
        patient = session.get(Patient, v.patient_id)
        if patient is not None:
            session.delete(patient)
    session.flush()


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
