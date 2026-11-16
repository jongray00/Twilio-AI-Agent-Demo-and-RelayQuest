"""Understand and follow-up tools: eligibility, preferences, rules, clinic info, confirmations.

All data here is mock. Insurance and preferences are derived deterministically from the patient
id so repeated calls agree. Nothing is sent anywhere: confirmations, care-team notes and EHR
syncs are recorded as events plus an audit row (written by run_tool).
"""

import os

from sqlmodel import Session, select

from app.catalog import (
    CLINIC_HOURS,
    CLINIC_PARKING,
    CLINICS,
    INSURANCE_PLANS,
    PROVIDERS,
    VISIT_RULES,
    VISIT_TYPES,
    normalize_key,
    specialty_for,
)
from app.models import Appointment, Clinic, Consent, Patient, Provider
from app.services.events import emit
from app.services.runner import ToolResult
from app.services.slots import display, slot_bundle

COPAY_BY_SPECIALTY = {
    "family medicine": 25,
    "pediatrics": 20,
    "dermatology": 40,
    "cardiology": 50,
}
DEMO_PATIENT_IDS = (1, 2)  # Maria Lopez, James Carter: always active


def _err(status, error, message, resource, rid=None, component="scheduling-api", **extra):
    body = {"ok": False, "error": error, "message": message, **extra}
    return ToolResult(status, body, resource, str(rid) if rid is not None else None, component)


def _patient_missing():
    return _err(
        404, "patient_not_found", "I couldn't find that patient.", "Patient", component="ehr"
    )


def _appt_missing(rid):
    return _err(
        404, "appointment_not_found", "I couldn't find that appointment.", "Appointment", rid
    )


def check_insurance(session: Session, patient_id: int, visit_type: str | None) -> ToolResult:
    if not session.get(Patient, patient_id):
        return _patient_missing()
    plan = INSURANCE_PLANS[patient_id % len(INSURANCE_PLANS)]
    active = patient_id in DEMO_PATIENT_IDS or patient_id % 13 != 0
    specialty = (specialty_for(visit_type) if visit_type else None) or "family medicine"
    body = {
        "ok": True,
        "patient_id": patient_id,
        "plan_name": plan,
        "status": "active" if active else "inactive",
        "copay_usd": COPAY_BY_SPECIALTY[specialty] if active else None,
        "message": (
            f"Your {plan} plan is active, with a ${COPAY_BY_SPECIALTY[specialty]} copay."
            if active
            else "I'm not seeing active coverage on file, so the front desk can help."
        ),
    }
    if visit_type:
        body["visit_type"] = normalize_key(visit_type)
    return ToolResult(200, body, "Coverage", str(patient_id), "ehr")


def _provider_label(p: Provider) -> str:
    return f"Dr. {p.last_name}"


def get_patient_preferences(session: Session, patient_id: int) -> ToolResult:
    patient = session.get(Patient, patient_id)
    if not patient:
        return _patient_missing()
    clinic = (
        session.get(Clinic, patient.preferred_clinic_id) if patient.preferred_clinic_id else None
    )
    in_clinic = (
        session.exec(
            select(Provider).where(Provider.clinic_id == clinic.id).order_by(Provider.id)
        ).all()
        if clinic
        else []
    )
    if patient_id in DEMO_PATIENT_IDS:
        provider = session.exec(select(Provider).order_by(Provider.id)).first()  # Dr. X
        part_of_day, channel = "morning", "sms" if patient_id == 1 else "voice"
    else:
        provider = in_clinic[patient_id % len(in_clinic)] if in_clinic else None
        part_of_day = ("morning", "afternoon", "any")[patient_id % 3]
        channel = ("sms", "voice")[patient_id % 2]
    return ToolResult(
        200,
        {
            "ok": True,
            "patient_id": patient_id,
            "preferred_provider": _provider_label(provider) if provider else None,
            "preferred_clinic": clinic.name if clinic else None,
            "preferred_part_of_day": part_of_day,
            "preferred_contact_channel": channel,
        },
        "Patient",
        str(patient_id),
        "ehr",
    )


def get_visit_type_rules(visit_type: str) -> ToolResult:
    key = normalize_key(visit_type)
    if key not in VISIT_TYPES:
        return _err(
            404,
            "unknown_visit_type",
            "I don't recognize that visit type.",
            "VisitType",
            valid_visit_types=sorted(VISIT_TYPES),
        )
    minutes, prep = VISIT_RULES[key]
    specialty = VISIT_TYPES[key]
    providers = [_provider_label_t(p) for p in PROVIDERS if p[2] == specialty]
    return ToolResult(
        200,
        {
            "ok": True,
            "visit_type": key,
            "specialty": specialty,
            "duration_minutes": minutes,
            "eligible_providers": providers,
            "prep_notes": prep,
        },
        "VisitType",
        key,
    )


def _provider_label_t(p: tuple) -> str:
    return f"Dr. {p[1]}"


def get_clinic_info(clinic: str) -> ToolResult:
    wanted = normalize_key(clinic)
    match = next(
        (
            c
            for c in CLINICS
            if wanted
            in (normalize_key(c["name"]), normalize_key(c["name"]).removeprefix("lakeshore_"))
        ),
        None,
    )
    if not match:
        return _err(
            404,
            "unknown_clinic",
            "I don't recognize that clinic.",
            "Clinic",
            valid_clinics=[c["name"] for c in CLINICS],
        )
    return ToolResult(
        200,
        {
            "ok": True,
            "clinic": match["name"],
            "hours": CLINIC_HOURS,
            "address": match["address"],
            "parking": CLINIC_PARKING[match["name"]],
        },
        "Clinic",
        match["name"],
    )


def _consented(session: Session, patient_id: int, channel: str) -> bool:
    latest = session.exec(
        select(Consent)
        .where(Consent.patient_id == patient_id, Consent.channel == channel)
        .order_by(Consent.timestamp.desc(), Consent.id.desc())
    ).first()
    return bool(latest and latest.granted)


def send_confirmation(
    session: Session, appointment_id: int, conversation_id: str | None, channel: str
) -> ToolResult:
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return _appt_missing(appointment_id)
    allowed = _consented(session, appt.patient_id, channel)
    emit(
        session,
        conversation_id,
        "consent.checked",
        "consent",
        f"{channel} consent {'granted' if allowed else 'not granted'}",
        {"patient_id": appt.patient_id, "channel": channel, "allowed": allowed},
    )
    if not allowed:
        return _err(
            403,
            "consent_not_granted",
            "I don't have permission to send a confirmation that way.",
            "Appointment",
            appointment_id,
            "consent",
            sent=False,
        )
    slot, provider, clinic = slot_bundle(session, appt.slot_id)
    text = display(slot, provider, clinic)
    emit(
        session,
        conversation_id,
        "confirmation.sent",
        "notifications",
        f"Confirmation recorded ({channel})",
        {"appointment_id": appointment_id, "channel": channel, "status": "recorded"},
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "appointment_id": appointment_id,
            "channel": channel,
            "status": "recorded",
            "display": text,
            "message": "I've sent your confirmation.",
        },
        "Appointment",
        str(appointment_id),
        "notifications",
    )


def calendar_link(appointment_id: int) -> str:
    base = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
    return f"{base}/calendar/{appointment_id}.ics"


def add_to_calendar(session: Session, appointment_id: int, conversation_id: str | None):
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return _appt_missing(appointment_id)
    if appt.status not in ("booked", "confirmed"):
        return _err(
            409,
            "appointment_not_active",
            "That appointment isn't active, so there's nothing to add.",
            "Appointment",
            appointment_id,
        )
    slot, provider, clinic = slot_bundle(session, appt.slot_id)
    link = calendar_link(appointment_id)
    emit(
        session,
        conversation_id,
        "calendar.link_created",
        "notifications",
        "Calendar invite link created",
        {"appointment_id": appointment_id},
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "appointment_id": appointment_id,
            "calendar_link": link,
            "display": display(slot, provider, clinic),
            "message": "I've made a calendar invite for you.",
        },
        "Appointment",
        str(appointment_id),
        "notifications",
    )


def ics_for(session: Session, appointment_id: int) -> str | None:
    """A tiny calendar file with no patient details: only time, clinic and visit type."""
    appt = session.get(Appointment, appointment_id)
    if not appt or appt.status not in ("booked", "confirmed"):
        return None
    slot, provider, clinic = slot_bundle(session, appt.slot_id)

    def fmt(dt):
        return dt.strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Lakeshore Family Health//Scheduling//EN",
        "BEGIN:VEVENT",
        f"UID:appointment-{appt.id}@lakeshore.example",
        f"DTSTAMP:{fmt(appt.updated_at)}",
        f"DTSTART:{fmt(slot.start)}",
        f"DTEND:{fmt(slot.end)}",
        f"SUMMARY:Lakeshore visit with Dr. {provider.last_name}",
        f"LOCATION:{clinic.name}\\, {clinic.address.replace(',', chr(92) + ',')}",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(lines) + "\r\n"


def notify_care_team(
    session: Session, appointment_id: int, note: str, conversation_id: str | None
) -> ToolResult:
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return _appt_missing(appointment_id)
    _, provider, _ = slot_bundle(session, appt.slot_id)
    team = f"Dr. {provider.last_name}'s care team"
    emit(
        session,
        conversation_id,
        "care_team.notified",
        "care-team",
        f"Note sent to {team}",
        {"appointment_id": appointment_id, "team": team, "note": note.strip()[:500]},
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "appointment_id": appointment_id,
            "notified": True,
            "team": team,
            "message": f"I've passed a note to {team}.",
        },
        "Appointment",
        str(appointment_id),
        "care-team",
    )


def update_ehr(session: Session, appointment_id: int, conversation_id: str | None) -> ToolResult:
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return _appt_missing(appointment_id)
    ref = f"EHR-{appt.id:06d}"
    emit(
        session,
        conversation_id,
        "ehr.synced",
        "ehr",
        "EHR record updated",
        {"appointment_id": appointment_id, "ehr_ref": ref, "status": appt.status},
    )
    return ToolResult(
        200,
        {"ok": True, "synced": True, "ehr_ref": ref, "appointment_id": appointment_id},
        "Appointment",
        str(appointment_id),
        "ehr",
    )
