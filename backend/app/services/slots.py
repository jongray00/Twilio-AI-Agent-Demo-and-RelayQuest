"""Slot lookups shared by the scheduling services."""

from datetime import datetime

from sqlalchemy import exists
from sqlmodel import Session, select

from app.models import Appointment, Clinic, Hold, Provider, Slot
from app.timeutil import iso_local, spoken_datetime, utcnow

UPCOMING = ("booked", "confirmed")


def slot_bundle(session: Session, slot_id: int):
    row = session.exec(
        select(Slot, Provider, Clinic)
        .join(Provider, Slot.provider_id == Provider.id)
        .join(Clinic, Slot.clinic_id == Clinic.id)
        .where(Slot.id == slot_id)
    ).first()
    return row if row else (None, None, None)


def display(slot: Slot, provider: Provider, clinic: Clinic) -> str:
    return f"{spoken_datetime(slot.start)} with Dr. {provider.last_name} at {clinic.name}"


def slot_view(slot: Slot, provider: Provider, clinic: Clinic) -> dict:
    return {
        "slot_id": slot.id,
        "start": iso_local(slot.start),
        "provider": f"Dr. {provider.last_name}",
        "clinic": clinic.name,
        "display": display(slot, provider, clinic),
    }


def open_slots_query(now: datetime, conversation_id: str | None):
    """Future slots with no active appointment and no live hold from another conversation."""
    booked = exists().where(Appointment.slot_id == Slot.id, Appointment.status != "cancelled")
    hold_filter = [Hold.slot_id == Slot.id, Hold.expires_at > now]
    if conversation_id:
        hold_filter.append(Hold.conversation_id != conversation_id)
    held = exists().where(*hold_filter)
    return (
        select(Slot, Provider, Clinic)
        .join(Provider, Slot.provider_id == Provider.id)
        .join(Clinic, Slot.clinic_id == Clinic.id)
        .where(Slot.start > now, ~booked, ~held)
    )


def pick_distinct(rows, limit: int, exclude: set[int] | None = None) -> list[dict]:
    """Earliest rows with distinct start times, so options sound different when read aloud."""
    exclude = exclude or set()
    seen, out = set(), []
    for slot, provider, clinic in rows:
        if slot.id in exclude or slot.start in seen:
            continue
        seen.add(slot.start)
        out.append(slot_view(slot, provider, clinic))
        if len(out) == limit:
            break
    return out


def alternatives(
    session: Session,
    specialty: str,
    clinic_id: int,
    exclude: set[int],
    conversation_id: str | None,
    near: datetime | None = None,
    limit: int = 2,
) -> list[dict]:
    """Open slots for the same specialty, preferring the same clinic at or after `near`."""
    q = open_slots_query(utcnow(), conversation_id).where(Provider.specialty == specialty)
    if near is not None:
        later = alternatives(session, specialty, clinic_id, exclude, conversation_id, None, limit)
        q_near = q.where(Slot.start >= near)
        rows = session.exec(
            q_near.where(Slot.clinic_id == clinic_id).order_by(Slot.start, Provider.id).limit(40)
        ).all()
        picks = pick_distinct(rows, limit, exclude)
        taken = exclude | {p["slot_id"] for p in picks}
        return picks + [a for a in later if a["slot_id"] not in taken][: limit - len(picks)]
    same_clinic = session.exec(
        q.where(Slot.clinic_id == clinic_id).order_by(Slot.start, Provider.id).limit(40)
    ).all()
    picks = pick_distinct(same_clinic, limit, exclude)
    if len(picks) < limit:
        anywhere = session.exec(q.order_by(Slot.start, Provider.id).limit(40)).all()
        taken = exclude | {p["slot_id"] for p in picks}
        picks += pick_distinct(anywhere, limit - len(picks), taken)
    return picks
