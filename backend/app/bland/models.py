"""Bland call records. Imported by the router, so create_all picks the table up at startup."""

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column, UniqueConstraint
from sqlmodel import Field, SQLModel

from app.timeutil import utcnow


class BlandCall(SQLModel, table=True):
    __tablename__ = "bland_call"

    id: int | None = Field(default=None, primary_key=True)
    call_id: str = Field(index=True, unique=True)  # Bland call_id, also our conversation_id
    inbound: bool | None = None
    status: str | None = None  # Bland status: completed, failed, busy, no-answer, ...
    completed: bool | None = None
    answered_by: str | None = None
    duration_s: float | None = None
    disposition_tag: str | None = None
    summary: str | None = None
    concatenated_transcript: str | None = None
    transcripts: list = Field(default_factory=list, sa_column=Column(JSON))
    pathway_tags: list = Field(default_factory=list, sa_column=Column(JSON))
    recording_url: str | None = None
    transferred_to_present: bool = False
    call_metadata: dict = Field(default_factory=dict, sa_column=Column(JSON))
    outcome: str
    created_at: NaiveDatetime = Field(default_factory=utcnow)


class BlandVerifiedPatient(SQLModel, table=True):
    """Which patients a call has verified by name and DOB. Patient-scoped tools require a row."""

    __tablename__ = "bland_verified_patient"
    __table_args__ = (UniqueConstraint("call_id", "patient_id"),)

    id: int | None = Field(default=None, primary_key=True)
    call_id: str = Field(index=True)
    patient_id: int = Field(index=True)
    created_at: NaiveDatetime = Field(default_factory=utcnow)
