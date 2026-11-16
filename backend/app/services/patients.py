from datetime import date

from sqlalchemy import func
from sqlmodel import Session, select

from app.catalog import normalize_phone
from app.models import Appointment, Patient, Slot
from app.services.runner import ToolResult
from app.services.slots import UPCOMING, slot_bundle, slot_view
from app.timeutil import utcnow

_NOT_VERIFIED = {
    "ok": True,
    "verified": False,
    "message": "I wasn't able to verify those details.",
}


def verify_patient(
    session: Session, name: str | None, phone: str | None, dob: str, conversation_id: str | None
) -> ToolResult:
    try:
        dob_date = date.fromisoformat(dob.strip())
    except ValueError:
        return ToolResult(200, dict(_NOT_VERIFIED), "Patient", None, "ehr")

    q = select(Patient).where(Patient.dob == dob_date)
    if name:
        full = " ".join(name.split()).lower()
        q = q.where(func.lower(Patient.first_name + " " + Patient.last_name) == full)
    else:
        q = q.where(Patient.phone == normalize_phone(phone or ""))
    patient = session.exec(q).first()

    if not patient:
        return ToolResult(200, dict(_NOT_VERIFIED), "Patient", None, "ehr")

    return ToolResult(
        200,
        {"ok": True, "verified": True, "patient_id": patient.id, "first_name": patient.first_name},
        "Patient",
        str(patient.id),
        "ehr",
    )


def list_appointments(session: Session, patient_id: int) -> ToolResult:
    patient = session.get(Patient, patient_id)
    if not patient:
        return ToolResult(
            404,
            {"ok": False, "error": "patient_not_found", "message": "I couldn't find that patient."},
            "Patient",
        )

    rows = session.exec(
        select(Appointment)
        .join(Slot, Appointment.slot_id == Slot.id)
        .where(
            Appointment.patient_id == patient_id,
            Appointment.status.in_(UPCOMING),
            Slot.start > utcnow(),
        )
        .order_by(Slot.start)
    ).all()

    appointments = []
    for appt in rows:
        slot, provider, clinic = slot_bundle(session, appt.slot_id)
        view = slot_view(slot, provider, clinic)
        appointments.append(
            {
                "appointment_id": appt.id,
                "status": appt.status,
                "visit_type": appt.visit_type,
                "slot_id": slot.id,
                "start": view["start"],
                "display": view["display"],
            }
        )
    body = {
        "ok": True,
        "patient_id": patient_id,
        "count": len(appointments),
        "appointments": appointments,
    }
    if not appointments:
        body["message"] = "You don't have any upcoming appointments."
    return ToolResult(200, body, "Appointment", str(patient_id), "ehr")
