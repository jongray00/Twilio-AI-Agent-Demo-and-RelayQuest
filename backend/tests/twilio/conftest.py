"""Shared fixtures: a fake Twilio gateway, signature validation bypassed through dependency
overrides, a stub LLM, and helpers to post webhook-shaped requests."""

import itertools
import json
from pathlib import Path

import pytest
from sqlmodel import select

from app import db
from app.llm import adapter
from app.main import app
from app.models import Appointment, Consent, Patient, WaitlistEntry
from app.twilio import agent
from app.twilio import gateway as gateway_mod
from app.twilio.fakes import FakeGateway
from app.twilio.signature import allow_ws, form_params, verify_twilio_signature, verify_ws_signature

FIXTURES = Path(__file__).parent / "fixtures"
MARIA, JAMES = 1, 2
_sid = itertools.count(1)


def load_fixture(name: str):
    return json.loads((FIXTURES / name).read_text())


@pytest.fixture(autouse=True)
def twilio_env(monkeypatch):
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://demo.example.test")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "test-auth-token")
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "AC" + "0" * 32)
    monkeypatch.setenv("FRONT_DESK_PHONE", "+15550100102")
    fake = FakeGateway()
    gateway_mod.set_gateway(fake)

    async def no_llm(*a, **k):
        raise RuntimeError("LLM disabled in tests")

    async def llm_down(*a, **k):
        raise RuntimeError("LLM disabled in tests")
        yield  # pragma: no cover

    monkeypatch.setattr(adapter, "complete_json", no_llm)
    monkeypatch.setattr(agent, "llm_stream", llm_down)
    yield fake
    gateway_mod.set_gateway(gateway_mod.TwilioGateway())


@pytest.fixture
def gw(twilio_env) -> FakeGateway:
    return twilio_env


@pytest.fixture
def tclient(client):
    """The core `client` with Twilio signature validation bypassed."""
    app.dependency_overrides[verify_twilio_signature] = form_params
    app.dependency_overrides[verify_ws_signature] = allow_ws
    yield client
    app.dependency_overrides.pop(verify_twilio_signature, None)
    app.dependency_overrides.pop(verify_ws_signature, None)


class Rows(list):
    def first(self):
        return self[0] if self else None

    def all(self):
        return list(self)


class AutoSession:
    """Test reads and writes each use their own short transaction. The core opens every
    transaction with BEGIN IMMEDIATE, so a long-lived test session would lock the app out."""

    def exec(self, stmt):
        with db.new_session() as s:
            rows = Rows(s.exec(stmt).all())
            s.commit()
        return rows

    def get(self, model, ident):
        with db.new_session() as s:
            obj = s.get(model, ident)
            s.commit()
        return obj

    def add(self, obj):
        with db.new_session() as s:
            s.add(obj)
            s.commit()
            s.refresh(obj)

    def commit(self):
        pass

    def expire_all(self):
        pass

    def refresh(self, obj):
        fresh = self.get(type(obj), obj.id)
        for key in type(fresh).model_fields:
            setattr(obj, key, getattr(fresh, key))


@pytest.fixture
def session(db_file):
    return AutoSession()


def phone_of(session, patient_id: int) -> str:
    return session.get(Patient, patient_id).phone


def inbound(client, session, patient_id: int, body: str, sid: str | None = None, **extra):
    data = {
        "MessageSid": sid or f"SM{next(_sid):032d}",
        "From": phone_of(session, patient_id),
        "To": "+15550100100",
        "Body": body,
        **extra,
    }
    return client.post("/twilio/sms/inbound", data=data)


def maria_appointment(session) -> Appointment:
    return session.exec(select(Appointment).where(Appointment.patient_id == MARIA)).first()


def add_waitlisted_patient(session, patient_id: int) -> int:
    """Waitlist another patient for the same visit as James, behind him in line."""
    from datetime import timedelta

    from app.timeutil import utcnow

    james = session.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == JAMES)).first()
    entry = WaitlistEntry(
        patient_id=patient_id,
        visit_type=james.visit_type,
        clinic_id=james.clinic_id,
        earliest_date=james.earliest_date,
        latest_date=james.latest_date,
        created_at=utcnow() - timedelta(days=1),
    )
    session.add(entry)
    session.add(Consent(patient_id=patient_id, channel="sms", granted=True, source="test"))
    session.commit()
    return entry.id
