"""Twilio-side tables: per-patient SMS conversation state, the SMS message log, voice turns.

Importing this module registers the tables on SQLModel.metadata, so the core's
create_tables() and seed() create and reset them with everything else.
"""

from datetime import datetime

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    from app.timeutil import utcnow

    return utcnow()


class SmsConversation(SQLModel, table=True):
    """One row per patient. `state` is idle, awaiting_choice or offered."""

    id: int | None = Field(default=None, primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", unique=True, index=True)
    conversation_id: str = Field(index=True)
    state: str = "idle"
    # appointment_id, options [{slot_id, display}], pending_offer {...}, intents [str]
    context: dict = Field(default_factory=dict, sa_column=Column(JSON))
    last_inbound_sid: str | None = None
    updated_at: NaiveDatetime = Field(default_factory=_now)


class SmsMessage(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    conversation_id: str | None = Field(default=None, index=True)
    patient_id: int | None = Field(default=None, index=True)
    direction: str  # inbound | outbound
    body: str
    status: (
        str  # received, queued, accepted, sent, delivered, undelivered, failed, replied, blocked
    )
    sid: str | None = Field(default=None, index=True)
    kind: str | None = None
    error_code: str | None = None
    reply: str | None = (
        None  # inbound rows: the TwiML reply sent, kept so webhook retries replay it
    )
    t: NaiveDatetime = Field(default_factory=_now, index=True)


class VoiceTurn(SQLModel, table=True):
    """One caller utterance and the agent's answer. Feeds transcript.json."""

    id: int | None = Field(default=None, primary_key=True)
    conversation_id: str = Field(index=True)
    call_sid: str | None = None
    turn: int
    caller_text: str
    agent_text: str
    latency_ms: float
    gen_ms: float
    interrupted: bool = False
    t: NaiveDatetime = Field(default_factory=_now, index=True)  # when the turn finished


class SelfServiceToken(SQLModel, table=True):
    """Opaque token in the self-service SMS link, so the URL never carries a patient id."""

    token: str = Field(primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", unique=True, index=True)
    created_at: NaiveDatetime = Field(default_factory=_now)


TWILIO_TABLES = [SmsConversation, SmsMessage, VoiceTurn, SelfServiceToken]
