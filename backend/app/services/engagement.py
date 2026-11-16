"""consent_check and handoff."""

from sqlmodel import Session, select

from app.models import Consent, Handoff, Patient
from app.services.events import emit
from app.services.runner import ToolResult


def consent_check(
    session: Session, patient_id: int, channel: str, conversation_id: str | None
) -> ToolResult:
    if not session.get(Patient, patient_id):
        return ToolResult(
            404,
            {"ok": False, "error": "patient_not_found", "message": "I couldn't find that patient."},
            "Consent",
            None,
            "consent",
        )
    latest = session.exec(
        select(Consent)
        .where(Consent.patient_id == patient_id, Consent.channel == channel)
        .order_by(Consent.timestamp.desc(), Consent.id.desc())
    ).first()
    allowed = bool(latest and latest.granted)
    emit(
        session,
        conversation_id,
        "consent.checked",
        "consent",
        f"{channel} consent {'granted' if allowed else 'not granted'}",
        {"patient_id": patient_id, "channel": channel, "allowed": allowed},
    )
    return ToolResult(
        200,
        {"ok": True, "patient_id": patient_id, "channel": channel, "allowed": allowed},
        "Consent",
        str(patient_id),
        "consent",
    )


def handoff(
    session: Session, conversation_id: str, reason: str, summary: str, urgent: bool = False
) -> ToolResult:
    row = Handoff(conversation_id=conversation_id, reason=reason, summary=summary)
    session.add(row)
    session.flush()
    emit(
        session,
        conversation_id,
        "handoff.requested",
        "handoff",
        "Handoff to front desk",
        {"handoff_id": row.id, "reason": reason, "summary": summary, "urgent": urgent},
    )
    return ToolResult(
        200,
        {
            "ok": True,
            "handoff_id": row.id,
            "message": "I'm connecting you with our front desk team.",
        },
        "Handoff",
        str(row.id),
        "handoff",
    )
