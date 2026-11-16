from sqlmodel import Session

from app.models import AuditLog
from app.services.events import emit


def audit(
    session: Session,
    actor: str,
    action: str,
    resource: str,
    resource_id: str | None,
    conversation_id: str | None,
) -> AuditLog:
    row = AuditLog(
        actor=actor,
        action=action,
        resource=resource,
        resource_id=resource_id,
        conversation_id=conversation_id,
    )
    session.add(row)
    session.flush()
    emit(
        session,
        conversation_id,
        "audit.written",
        "audit",
        f"{action} on {resource}",
        {"audit_id": row.id, "action": action, "resource": resource, "resource_id": resource_id},
    )
    return row
