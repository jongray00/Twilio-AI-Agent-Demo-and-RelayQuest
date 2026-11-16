"""find_slots, hold_slot, book, reschedule, cancel.

Correctness rests on the database: a unique hold row per slot and a partial unique index
allowing one non-cancelled appointment per slot. Code checks give friendly messages;
the constraints make double-booking impossible even if those checks race.
"""

from datetime import datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.catalog import SPECIALTIES, VISIT_TYPES, normalize_key, specialty_for
from app.config import HOLD_SECONDS
from app.models import Appointment, Clinic, Hold, Patient, Provider, Slot
from app.services import waitlist
from app.services.events import emit
from app.services.runner import ToolResult
from app.services.slots import (
    UPCOMING,
    alternatives,
    display,
    open_slots_query,
    pick_distinct,
    slot_bundle,
)
from app.timeutil import iso_local, parse_when, utcnow

PART_OF_DAY = {"morning": (0, 12), "afternoon": (12, 24), "evening": (15, 24)}


def _err(status: int, error: str, message: str, resource: str, rid=None, **extra) -> ToolResult:
    body = {"ok": False, "error": error, "message": message, **extra}
    return ToolResult(status, body, resource, str(rid) if rid is not None else None)


def _conflict(session, slot, provider, conversation_id, message, error="slot_unavailable"):
    alts = alternatives(
        session, provider.specialty, slot.clinic_id, {slot.id}, conversation_id, near=slot.start
    )
    if alts:
        message += " " + _offer_sentence(alts)
    return _err(409, error, message, "Slot", slot.id, alternatives=alts)


def _offer_sentence(alts: list[dict]) -> str:
    if len(alts) == 1:
        return f"I do have {alts[0]['display']}."
    return f"I do have {alts[0]['display']}, or {alts[1]['display']}."


def _active_appointment(session: Session, slot_id: int) -> Appointment | None:
    return session.exec(
        select(Appointment).where(Appointment.slot_id == slot_id, Appointment.status != "cancelled")
    ).first()


def _hold_for(session: Session, slot_id: int) -> Hold | None:
    return session.exec(select(Hold).where(Hold.slot_id == slot_id)).first()


def _resolve_clinic(session: Session, value: str) -> Clinic | None:
    if value.strip().isdigit():
        return session.get(Clinic, int(value))
    needle = value.strip().lower()
    for clinic in session.exec(select(Clinic)).all():
        if needle in clinic.name.lower():
            return clinic
    return None


def _not_past(when: datetime, now: datetime) -> datetime:
    """A model that guesses the wrong year sends dates a year back. Roll such a date forward by whole
    years until it is no longer before today, so the search means the day the patient named."""
    while when < now - timedelta(days=1):
        when = when.replace(year=when.year + 1)
    return when


def find_slots(
    session: Session,
    visit_type: str,
    clinic: str | None,
    provider: str | None,
    after: str | None,
    before: str | None,
    part_of_day: str | None,
    conversation_id: str | None,
) -> ToolResult:
    specialty = specialty_for(visit_type)
    if not specialty:
        return _err(
            400,
            "unknown_visit_type",
            "I don't recognize that visit type.",
            "Schedule",
            valid_visit_types=sorted(VISIT_TYPES) + SPECIALTIES,
        )

    now = utcnow()
    q = open_slots_query(now, conversation_id).where(Provider.specialty == specialty)

    if clinic:
        c = _resolve_clinic(session, clinic)
        if not c:
            names = [x.name for x in session.exec(select(Clinic)).all()]
            return _err(
                404, "unknown_clinic", "I couldn't find that location.", "Schedule", clinics=names
            )
        q = q.where(Slot.clinic_id == c.id)

    if provider:
        needle = provider.lower().replace("dr.", "").replace("dr ", "").strip()
        ids = [
            p.id
            for p in session.exec(select(Provider)).all()
            if needle and needle in f"{p.first_name} {p.last_name}".lower()
        ]
        if not ids:
            return _err(404, "unknown_provider", "I couldn't find that provider.", "Schedule")
        q = q.where(Slot.provider_id.in_(ids))

    try:
        lo = _not_past(parse_when(after), now) if after else None
        hi = _not_past(parse_when(before, end_of_day=True), now) if before else None
        if lo:
            q = q.where(Slot.start >= max(now, lo))
        if hi:
            q = q.where(Slot.start < hi)
    except ValueError:
        return _err(400, "bad_date", "Dates must be ISO 8601, like 2026-11-19.", "Schedule")

    if part_of_day and part_of_day != "any":
        lo, hi = PART_OF_DAY[part_of_day]
        q = q.where(Slot.local_hour >= lo, Slot.local_hour < hi)

    rows = session.exec(q.order_by(Slot.start, Provider.id).limit(60)).all()
    slots = pick_distinct(rows, 3)
    body = {
        "ok": True,
        "visit_type": normalize_key(visit_type),
        "count": len(slots),
        "slots": slots,
    }
    if not slots:
        body["message"] = "I couldn't find any open times that match."
    return ToolResult(200, body, "Schedule")


def hold_slot(session: Session, slot_id: int, conversation_id: str) -> ToolResult:
    now = utcnow()
    slot, provider, clinic = slot_bundle(session, slot_id)
    if not slot:
        return _err(404, "slot_not_found", "I couldn't find that time slot.", "Slot", slot_id)
    if slot.start <= now:
        return _conflict(
            session,
            slot,
            provider,
            conversation_id,
            "That time has already passed.",
            "slot_in_past",
        )
    if _active_appointment(session, slot.id):
        return _conflict(
            session, slot, provider, conversation_id, "Sorry, that time was just taken."
        )

    expires = now + timedelta(seconds=HOLD_SECONDS)
    hold = _hold_for(session, slot.id)
    if hold and hold.expires_at > now and hold.conversation_id != conversation_id:
        return _conflict(
            session,
            slot,
            provider,
            conversation_id,
            "Sorry, someone else is booking that time right now.",
        )
    if hold and hold.expires_at <= now:
        session.delete(hold)
        session.flush()
        hold = None

    if hold:  # same conversation: extend
        hold.expires_at = expires
        session.add(hold)
    else:
        session.add(Hold(slot_id=slot.id, conversation_id=conversation_id, expires_at=expires))
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        return _conflict(
            session,
            slot,
            provider,
            conversation_id,
            "Sorry, someone else is booking that time right now.",
        )

    text = display(slot, provider, clinic)
    emit(
        session,
        conversation_id,
        "slot.held",
        "scheduling-api",
        "Slot held",
        {"slot_id": slot.id, "expires_at": iso_local(expires), "display": text},
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "held": True,
            "slot_id": slot.id,
            "expires_at": iso_local(expires),
            "hold_seconds": HOLD_SECONDS,
            "display": text,
        },
        "Slot",
        str(slot.id),
    )


def book(
    session: Session, patient_id: int, slot_id: int, visit_type: str, conversation_id: str
) -> ToolResult:
    now = utcnow()
    slot, provider, clinic = slot_bundle(session, slot_id)
    if not slot:
        return _err(404, "slot_not_found", "I couldn't find that time slot.", "Slot", slot_id)
    if not session.get(Patient, patient_id):
        return _err(
            404, "patient_not_found", "I couldn't find that patient.", "Patient", patient_id
        )

    hold = _hold_for(session, slot.id)
    has_hold = hold and hold.expires_at > now and hold.conversation_id == conversation_id
    if not has_hold:
        held_by_other = hold and hold.expires_at > now
        if held_by_other or _active_appointment(session, slot.id):
            return _conflict(
                session, slot, provider, conversation_id, "Sorry, that time was just taken."
            )
        return _conflict(
            session,
            slot,
            provider,
            conversation_id,
            "That time isn't being held for this conversation anymore.",
            "hold_required",
        )

    appt = Appointment(
        patient_id=patient_id,
        slot_id=slot.id,
        visit_type=normalize_key(visit_type),
        status="booked",
        conversation_id=conversation_id,
    )
    session.add(appt)
    session.delete(hold)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        return _conflict(
            session, slot, provider, conversation_id, "Sorry, that time was just taken."
        )

    text = display(slot, provider, clinic)
    emit(
        session,
        conversation_id,
        "appointment.booked",
        "ehr",
        "Appointment booked",
        {
            "appointment_id": appt.id,
            "patient_id": patient_id,
            "slot_id": slot.id,
            "visit_type": appt.visit_type,
            "display": text,
        },
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "booked": True,
            "appointment_id": appt.id,
            "status": "booked",
            "display": text,
            "message": f"You're all set for {text}.",
        },
        "Appointment",
        str(appt.id),
    )


def reschedule(
    session: Session, appointment_id: int, new_slot_id: int, conversation_id: str
) -> ToolResult:
    now = utcnow()
    old = session.get(Appointment, appointment_id)
    if not old:
        return _err(
            404,
            "appointment_not_found",
            "I couldn't find that appointment.",
            "Appointment",
            appointment_id,
        )
    if old.status not in UPCOMING:
        return _err(
            409,
            "appointment_not_active",
            "That appointment can't be changed anymore.",
            "Appointment",
            appointment_id,
        )

    slot, provider, clinic = slot_bundle(session, new_slot_id)
    if not slot:
        return _err(404, "slot_not_found", "I couldn't find that time slot.", "Slot", new_slot_id)
    if slot.id == old.slot_id:
        return _err(409, "same_slot", "That's the time you already have.", "Appointment", old.id)
    if slot.start <= now:
        return _conflict(
            session,
            slot,
            provider,
            conversation_id,
            "That time has already passed.",
            "slot_in_past",
        )

    hold = _hold_for(session, slot.id)
    if hold and hold.expires_at > now and hold.conversation_id != conversation_id:
        return _conflict(
            session, slot, provider, conversation_id, "Sorry, that time was just taken."
        )

    # Insert the new appointment first; if the slot is taken the unique index rejects it
    # and the rollback leaves the original appointment untouched.
    new = Appointment(
        patient_id=old.patient_id,
        slot_id=slot.id,
        visit_type=old.visit_type,
        status="booked",
        conversation_id=conversation_id,
    )
    session.add(new)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        return _conflict(
            session,
            slot,
            provider,
            conversation_id,
            "Sorry, that time was just taken. Your original appointment is unchanged.",
        )

    old.status = "cancelled"
    old.cancel_reason = "rescheduled"
    old.updated_at = now
    session.add(old)
    if hold:
        session.delete(hold)
    session.flush()

    old_slot, old_provider, old_clinic = slot_bundle(session, old.slot_id)
    text = display(slot, provider, clinic)
    emit(
        session,
        conversation_id,
        "appointment.rescheduled",
        "ehr",
        "Appointment rescheduled",
        {
            "previous_appointment_id": old.id,
            "appointment_id": new.id,
            "patient_id": old.patient_id,
            "old_slot_id": old.slot_id,
            "slot_id": slot.id,
            "old_display": display(old_slot, old_provider, old_clinic),
            "display": text,
        },
    )
    offers = waitlist.offer_freed_slot(
        session,
        old_slot,
        old_provider,
        old_clinic,
        conversation_id,
        exclude_patient_id=old.patient_id,
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "rescheduled": True,
            "appointment_id": new.id,
            "previous_appointment_id": old.id,
            "display": text,
            "message": f"Done. You're now booked for {text}.",
            "waitlist_offers": len(offers),
        },
        "Appointment",
        str(new.id),
    )


def cancel(
    session: Session, appointment_id: int, conversation_id: str, reason: str | None
) -> ToolResult:
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return _err(
            404,
            "appointment_not_found",
            "I couldn't find that appointment.",
            "Appointment",
            appointment_id,
        )
    slot, provider, clinic = slot_bundle(session, appt.slot_id)
    text = display(slot, provider, clinic)
    if appt.status == "cancelled":
        return ToolResult(
            200,
            {
                "ok": True,
                "cancelled": True,
                "already_cancelled": True,
                "appointment_id": appt.id,
                "display": text,
                "message": "That appointment was already cancelled.",
            },
            "Appointment",
            str(appt.id),
        )
    if appt.status not in UPCOMING:
        return _err(
            409,
            "appointment_not_active",
            "That appointment can't be cancelled.",
            "Appointment",
            appt.id,
        )

    appt.status = "cancelled"
    appt.cancel_reason = reason or "patient_request"
    appt.updated_at = utcnow()
    session.add(appt)
    session.flush()
    emit(
        session,
        conversation_id,
        "appointment.cancelled",
        "ehr",
        "Appointment cancelled",
        {
            "appointment_id": appt.id,
            "patient_id": appt.patient_id,
            "slot_id": slot.id,
            "reason": appt.cancel_reason,
            "display": text,
        },
    )
    offers = waitlist.offer_freed_slot(
        session, slot, provider, clinic, conversation_id, exclude_patient_id=appt.patient_id
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "cancelled": True,
            "appointment_id": appt.id,
            "display": text,
            "message": f"Your appointment on {text} is cancelled.",
            "waitlist_offers": len(offers),
        },
        "Appointment",
        str(appt.id),
    )
