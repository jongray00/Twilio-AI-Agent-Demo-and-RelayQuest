"""Waitlist matching. The core only emits waitlist.offered events; channel apps send messages."""

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, or_, select

from app.catalog import normalize_key, specialty_for
from app.models import Appointment, Clinic, Hold, Provider, Slot, WaitlistEntry
from app.services import demo_state
from app.services.events import emit
from app.services.runner import ToolResult
from app.services.slots import UPCOMING, display, slot_bundle
from app.timeutil import utcnow

MAX_OFFERS = 5


def matching_entries(
    session: Session,
    slot: Slot,
    provider: Provider,
    exclude_patient_id: int | None,
    conversation_id: str | None = None,
) -> list[WaitlistEntry]:
    """Active entries that fit the freed slot. A web demo conversation only ever matches the demo
    patients, so a visitor's reschedule never produces offers for anyone else."""
    q = (
        select(WaitlistEntry)
        .where(
            WaitlistEntry.status == "active",
            or_(WaitlistEntry.clinic_id.is_(None), WaitlistEntry.clinic_id == slot.clinic_id),
            WaitlistEntry.earliest_date <= slot.local_date,
            WaitlistEntry.latest_date >= slot.local_date,
        )
        .order_by(WaitlistEntry.created_at, WaitlistEntry.id)
    )
    if exclude_patient_id is not None:
        q = q.where(WaitlistEntry.patient_id != exclude_patient_id)
    if demo_state.is_interactive(session, conversation_id):
        q = q.where(WaitlistEntry.patient_id.in_(demo_state.DEMO_PATIENTS.values()))
    entries = [
        e for e in session.exec(q).all() if specialty_for(e.visit_type) == provider.specialty
    ]
    return entries[:MAX_OFFERS]


def offer_freed_slot(
    session: Session,
    slot: Slot,
    provider: Provider,
    clinic: Clinic,
    conversation_id: str | None,
    exclude_patient_id: int | None,
) -> list[dict]:
    text = display(slot, provider, clinic)
    offers = []
    for entry in matching_entries(session, slot, provider, exclude_patient_id, conversation_id):
        offer = {
            "waitlist_entry_id": entry.id,
            "patient_id": entry.patient_id,
            "slot_id": slot.id,
            "visit_type": entry.visit_type,
            "display": text,
        }
        emit(session, conversation_id, "waitlist.offered", "waitlist", "Waitlist match", offer)
        offers.append(offer)
    return offers


FILLED_MESSAGE = "Sorry, that opening was already filled. You're still on the waitlist."


def _fail(status: int, error: str, message: str, resource: str, rid=None) -> ToolResult:
    body = {"ok": False, "error": error, "message": message}
    return ToolResult(status, body, resource, str(rid) if rid is not None else None, "waitlist")


def claim_offer(
    session: Session, waitlist_entry_id: int, slot_id: int, conversation_id: str
) -> ToolResult:
    """Book an offered opening for a waitlist entry. The unique index is the final guard."""
    now = utcnow()
    entry = session.get(WaitlistEntry, waitlist_entry_id)
    if not entry:
        return _fail(
            404,
            "entry_not_found",
            "I couldn't find that waitlist entry.",
            "WaitlistEntry",
            waitlist_entry_id,
        )
    if entry.status != "active":
        return _fail(
            409,
            "entry_not_active",
            "That waitlist request is no longer active.",
            "WaitlistEntry",
            entry.id,
        )
    slot, provider, clinic = slot_bundle(session, slot_id)
    if not slot:
        return _fail(404, "slot_not_found", "I couldn't find that time slot.", "Slot", slot_id)

    def filled() -> ToolResult:
        return _fail(409, "opening_filled", FILLED_MESSAGE, "Slot", slot.id)

    if slot.start <= now:
        return filled()
    taken = session.exec(
        select(Appointment).where(Appointment.slot_id == slot.id, Appointment.status != "cancelled")
    ).first()
    if taken:
        return filled()
    hold = session.exec(select(Hold).where(Hold.slot_id == slot.id)).first()
    if hold:
        if hold.expires_at > now and hold.conversation_id != conversation_id:
            return filled()
        session.delete(hold)

    appt = Appointment(
        patient_id=entry.patient_id,
        slot_id=slot.id,
        visit_type=normalize_key(entry.visit_type),
        status="booked",
        conversation_id=conversation_id,
    )
    entry.status = "claimed"
    session.add(appt)
    session.add(entry)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        return filled()

    text = display(slot, provider, clinic)
    payload = {
        "slot_id": slot.id,
        "patient_id": entry.patient_id,
        "waitlist_entry_id": entry.id,
        "display": text,
    }
    emit(
        session, conversation_id, "waitlist.claimed", "waitlist", "Waitlist offer claimed", payload
    )
    emit(
        session,
        conversation_id,
        "appointment.booked",
        "ehr",
        "Appointment booked",
        {**payload, "appointment_id": appt.id, "visit_type": appt.visit_type},
    )

    moved_from = _cancel_later_same_specialty(
        session, entry.patient_id, appt.id, slot, provider.specialty, conversation_id
    )
    body = {
        "ok": True,
        "claimed": True,
        "appointment_id": appt.id,
        "status": "booked",
        "display": text,
        "message": f"You're booked for {text}.",
    }
    if moved_from:
        body["cancelled_display"] = moved_from
    return ToolResult(200, body, "Appointment", str(appt.id), "waitlist")


def _cancel_later_same_specialty(
    session: Session,
    patient_id: int,
    new_appointment_id: int,
    new_slot: Slot,
    specialty: str,
    conversation_id: str,
) -> str | None:
    rows = session.exec(
        select(Appointment, Slot, Provider, Clinic)
        .join(Slot, Appointment.slot_id == Slot.id)
        .join(Provider, Slot.provider_id == Provider.id)
        .join(Clinic, Slot.clinic_id == Clinic.id)
        .where(
            Appointment.patient_id == patient_id,
            Appointment.id != new_appointment_id,
            Appointment.status.in_(UPCOMING),
            Slot.start > new_slot.start,
            Provider.specialty == specialty,
        )
        .order_by(Slot.start)
    ).all()
    if not rows:
        return None
    old, old_slot, old_provider, old_clinic = rows[0]
    old.status = "cancelled"
    old.cancel_reason = "moved_up_from_waitlist"
    old.updated_at = utcnow()
    session.add(old)
    session.flush()
    text = display(old_slot, old_provider, old_clinic)
    emit(
        session,
        conversation_id,
        "appointment.cancelled",
        "ehr",
        "Appointment cancelled",
        {
            "appointment_id": old.id,
            "patient_id": patient_id,
            "slot_id": old_slot.id,
            "reason": old.cancel_reason,
            "display": text,
        },
    )
    return text
