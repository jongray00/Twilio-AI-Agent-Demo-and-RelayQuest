"""Domain models. All datetimes are naive UTC; local clinic fields are denormalized for queries."""

from datetime import date, datetime

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column, Index, UniqueConstraint, text
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    from app.timeutil import utcnow

    return utcnow()


class Clinic(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True)
    address: str
    phone: str
    hours: str


class Provider(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    first_name: str
    last_name: str
    specialty: str = Field(index=True)
    clinic_id: int = Field(foreign_key="clinic.id", index=True)


class Patient(SQLModel, table=True):
    # AUTOINCREMENT so a purged visitor clone's id is never handed to a later patient.
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    first_name: str
    last_name: str
    dob: date
    phone: str = Field(index=True)
    email: str | None = None
    preferred_clinic_id: int | None = Field(default=None, foreign_key="clinic.id")


class Slot(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    provider_id: int = Field(foreign_key="provider.id", index=True)
    clinic_id: int = Field(foreign_key="clinic.id", index=True)
    start: NaiveDatetime = Field(index=True)
    end: NaiveDatetime
    local_date: date = Field(index=True)
    local_hour: int


class Appointment(SQLModel, table=True):
    # A slot can carry many cancelled appointments but at most one that isn't cancelled.
    __table_args__ = (
        Index(
            "ux_appointment_active_slot",
            "slot_id",
            unique=True,
            sqlite_where=text("status != 'cancelled'"),
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", index=True)
    slot_id: int = Field(foreign_key="slot.id", index=True)
    visit_type: str
    status: str = "booked"  # booked, confirmed, cancelled, no_show, completed
    cancel_reason: str | None = None
    conversation_id: str | None = None
    created_at: NaiveDatetime = Field(default_factory=_now)
    updated_at: NaiveDatetime = Field(default_factory=_now)


class Hold(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    slot_id: int = Field(foreign_key="slot.id", unique=True)  # one hold row per slot
    conversation_id: str = Field(index=True)
    expires_at: NaiveDatetime
    created_at: NaiveDatetime = Field(default_factory=_now)


class WaitlistEntry(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", index=True)
    visit_type: str
    clinic_id: int | None = Field(default=None, foreign_key="clinic.id")
    earliest_date: date
    latest_date: date
    status: str = "active"  # active, claimed, removed
    created_at: NaiveDatetime = Field(default_factory=_now)


class Consent(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", index=True)
    channel: str  # sms, voice
    granted: bool
    source: str
    timestamp: NaiveDatetime = Field(default_factory=_now)


class Handoff(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    conversation_id: str = Field(index=True)
    reason: str
    summary: str
    created_at: NaiveDatetime = Field(default_factory=_now)


class AuditLog(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    actor: str
    action: str
    resource: str
    resource_id: str | None = None
    conversation_id: str | None = Field(default=None, index=True)
    timestamp: NaiveDatetime = Field(default_factory=_now)


class Event(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    conversation_id: str | None = Field(default=None, index=True)
    t: NaiveDatetime = Field(default_factory=_now, index=True)
    type: str
    component: str
    label: str
    payload: dict = Field(default_factory=dict, sa_column=Column(JSON))


class IdempotencyRecord(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("key", "endpoint"),)

    id: int | None = Field(default=None, primary_key=True)
    key: str
    endpoint: str
    request_hash: str
    status_code: int
    response_body: str
    created_at: NaiveDatetime = Field(default_factory=_now)


ALL_TABLES = [
    Clinic,
    Provider,
    Patient,
    Slot,
    Appointment,
    Hold,
    WaitlistEntry,
    Consent,
    Handoff,
    AuditLog,
    Event,
    IdempotencyRecord,
]


class Visitor(SQLModel, table=True):
    """One anonymous web visitor and the synthetic patient cloned for them."""

    id: str = Field(primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", index=True)
    created_at: NaiveDatetime = Field(default_factory=_now)


class VisitorConversation(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    visitor_id: str = Field(foreign_key="visitor.id", index=True)
    conversation_id: str = Field(index=True, unique=True)


class DemoUsage(SQLModel, table=True):
    """Visitor chat turns and calls counted per UTC day (the daily ceiling survives a restart)."""

    day: str = Field(primary_key=True)  # YYYY-MM-DD, UTC
    turns: int = 0
    calls: int = 0


class VisitorCall(SQLModel, table=True):
    """One counted visitor call, for the per-visitor hourly call cap."""

    id: int | None = Field(default=None, primary_key=True)
    visitor_id: str = Field(index=True)
    call_sid: str = Field(index=True, unique=True)
    at: NaiveDatetime = Field(default_factory=_now, index=True)
