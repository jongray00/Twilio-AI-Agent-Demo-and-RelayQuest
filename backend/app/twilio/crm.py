"""Mock CRM for the Path 1 call flow: an account lookup the Studio flow and the hand-written
router both use, plus the self-service page the SMS link opens.

It returns facts only. The caller decides the tier (care flag -> urgent, vip -> vip, else
standard), so the routing rule lives in the flow, not in the system of record.
"""

import base64
import hmac
import secrets
import time
from datetime import timedelta
from html import escape

from fastapi import APIRouter, Depends, Header
from fastapi.responses import HTMLResponse, JSONResponse
from sqlmodel import Session, select

from app.db import get_session
from app.models import Appointment, Clinic, Event, Handoff, Patient, Provider, Slot
from app.services.audit import audit
from app.services.events import emit
from app.services.slots import display
from app.timeutil import spoken_time, to_local, utcnow
from app.twilio import config
from app.twilio.models import SelfServiceToken

router = APIRouter()

ACCOUNT_BASE = 1000
# Demo flags by patient id; every other patient is a standard account.
CARE_FLAGS = {1: ["post-op"]}
VIPS = {2}


def tier_of(facts: dict) -> str:
    if facts["care_flags"]:
        return "urgent"
    return "vip" if facts["vip"] else "standard"


def _next_appointment(session: Session, patient_id: int) -> dict | None:
    row = session.exec(
        select(Appointment, Slot, Provider, Clinic)
        .where(
            Appointment.patient_id == patient_id,
            Appointment.status.in_(("booked", "confirmed")),
            Appointment.slot_id == Slot.id,
            Slot.start > utcnow(),
            Slot.provider_id == Provider.id,
            Slot.clinic_id == Clinic.id,
        )
        .order_by(Slot.start)
    ).first()
    return {"display": display(row[1], row[2], row[3])} if row else None


def _token_for(session: Session, patient_id: int) -> str:
    row = session.exec(
        select(SelfServiceToken).where(SelfServiceToken.patient_id == patient_id)
    ).first()
    if not row:
        row = SelfServiceToken(token=secrets.token_urlsafe(12), patient_id=patient_id)
        session.add(row)
        session.flush()
    return row.token


def lookup_account(session: Session, account_no: str, call_sid: str | None = None) -> dict | None:
    """The one lookup both callers share. Emits crm.lookup with its latency and returns the
    facts, or None for an unknown account."""
    started = time.perf_counter()
    patient = None
    if account_no.isdigit() and int(account_no) > ACCOUNT_BASE:
        patient = session.get(Patient, int(account_no) - ACCOUNT_BASE)
    conv = f"call-{call_sid}" if call_sid else "crm"
    facts = None
    if patient:
        facts = {
            "account_no": int(account_no),
            "first_name": patient.first_name,
            "vip": patient.id in VIPS,
            "care_flags": CARE_FLAGS.get(patient.id, []),
            "next_appointment": _next_appointment(session, patient.id),
            "self_service_url": config.public_url(
                f"/twilio/crm/self-service/{_token_for(session, patient.id)}"
            ),
            "synthetic": True,
        }
        audit(session, "crm", "read", "patient", str(patient.id), conv)
    emit(
        session, conv, "crm.lookup", "crm", "Account lookup",
        {
            "kind": tier_of(facts) if facts else "unknown",
            "status": 200 if facts else 404,
            "latency_ms": round((time.perf_counter() - started) * 1000, 1),
            "patient_id": patient.id if patient else None,
        },
    )  # fmt: skip
    session.commit()
    return facts


def _basic_password(authorization: str | None) -> str | None:
    """Studio's Make HTTP Request widget cannot send headers, so its only way to authenticate is
    user:password in the URL, sent as HTTP Basic. Same key, but it now sits in the flow definition
    where anyone with Studio access can read it: the reason the router uses a Function instead."""
    if not authorization or not authorization.lower().startswith("basic "):
        return None
    try:
        return base64.b64decode(authorization[6:]).decode().partition(":")[2] or None
    except ValueError:
        return None


@router.get("/crm/accounts/{account_no}")
def get_account(
    account_no: str,
    x_records_key: str | None = Header(default=None),
    x_call_sid: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    records_key: str | None = None,
    session: Session = Depends(get_session),
):
    expected = config.crm_api_key()
    # records_key: the Studio HTTP widget's only working option (its "HTTP Parameters"), kept to show why
    # the router uses a Function. A key in a query string lands in flow JSON and in access logs.
    given = x_records_key or _basic_password(authorization) or records_key
    if not expected or not given or not hmac.compare_digest(given, expected):
        emit(
            session, f"call-{x_call_sid}" if x_call_sid else "crm", "crm.lookup", "crm",
            "Account lookup refused", {"status": 401, "kind": "unauthorized"},
        )  # fmt: skip
        session.commit()
        return JSONResponse({"error": "invalid_key"}, status_code=401)
    facts = lookup_account(session, account_no, x_call_sid)
    if not facts:
        return JSONResponse({"error": "account_not_found"}, status_code=404)
    return facts


def _key_ok(given: str | None) -> bool:
    expected = config.crm_api_key()
    return bool(expected and given and hmac.compare_digest(given, expected))


def _callback_slot() -> str:
    """The next half hour at least 30 minutes out, spoken: "4:30 PM today"."""
    now = to_local(utcnow())
    at = (now + timedelta(minutes=60)).replace(second=0, microsecond=0)
    at -= timedelta(minutes=at.minute % 30)
    return f"{spoken_time(at)} {'today' if at.date() == now.date() else 'tomorrow'}"


def _handoff_for(session: Session, conv: str) -> tuple[Handoff | None, bool]:
    """The call's latest handoff and whether it was marked urgent (the flag rides on the
    handoff.requested event for that handoff)."""
    row = session.exec(
        select(Handoff).where(Handoff.conversation_id == conv).order_by(Handoff.id.desc())
    ).first()
    if row is None:
        return None, False
    events = session.exec(
        select(Event).where(Event.conversation_id == conv, Event.type == "handoff.requested")
    ).all()
    urgent = any((e.payload or {}).get("handoff_id") == row.id and (e.payload or {}).get("urgent")
                 for e in events)  # fmt: skip
    return row, urgent


@router.get("/crm/front-desk")
def front_desk(
    call_sid: str = "",
    account: str = "",
    x_records_key: str | None = Header(default=None),
    session: Session = Depends(get_session),
):
    """The Studio front desk flow (website visitor voice handoff), via the front-desk Function.
    HandoffData does not reach Studio, so the handoff is found by the call: call-<CallSid>.
    Tier: urgent handoff -> urgent; else the CRM tier for the account; no handoff on record (the
    AI session errored) -> standard with a callback slot; wrong account -> unknown."""
    conv = f"call-{call_sid}" if call_sid else "crm"
    if not _key_ok(x_records_key):
        emit(session, conv, "crm.lookup", "crm", "Account lookup refused",
             {"status": 401, "kind": "unauthorized"})  # fmt: skip
        session.commit()
        return JSONResponse({"error": "invalid_key"}, status_code=401)
    facts = lookup_account(session, account, call_sid or None)
    if not facts:
        return {"tier": "unknown", "summary": "", "callback": ""}
    row, urgent = _handoff_for(session, conv)
    if row is None:
        tier = "standard"
    else:
        tier = "urgent" if urgent else tier_of(facts)
    summary = row.summary if row else ""
    if tier == "standard":
        callback = _callback_slot()
        emit(session, conv, "frontdesk.callback", "studio", "Front desk offered a callback",
             {"kind": tier, "callback": callback})  # fmt: skip
    else:
        callback = ""
        emit(session, conv, "frontdesk.answered", "studio", "Front desk answered",
             {"kind": tier, "handoff_id": row.id if row else None})  # fmt: skip
    session.commit()
    return {"tier": tier, "summary": summary, "callback": callback}


PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Lakeshore Family Health</title>
<style>body{{font:16px/1.5 Inter,system-ui,sans-serif;margin:0;background:#f4f7f7;color:#1b2b2c}}
header{{background:#0F5257;color:#fff;padding:16px 20px;font-weight:600}}
.demo{{background:#fff4d6;padding:8px 20px;font-size:14px}}
main{{max-width:520px;margin:24px auto;padding:0 20px}}
.card{{background:#fff;border-radius:12px;padding:20px;border:1px solid #d9e3e3}}</style></head>
<body><header>Lakeshore Family Health</header>
<div class="demo">Demo page with synthetic data. No real patient information.</div>
<main><div class="card"><h1>Hello, {name}</h1>
<p>Your next visit: <strong>{visit}</strong></p>
<p>To change it, reply to our text message or call the front desk.</p></div></main></body></html>"""


@router.get("/crm/self-service/{token}", response_class=HTMLResponse)
def self_service(token: str, session: Session = Depends(get_session)):
    row = session.get(SelfServiceToken, token)
    patient = session.get(Patient, row.patient_id) if row else None
    if not patient:
        return HTMLResponse("<p>This link is not valid.</p>", status_code=404)
    appt = _next_appointment(session, patient.id)
    return PAGE.format(
        name=escape(patient.first_name),
        visit=escape(appt["display"]) if appt else "no upcoming visit on file",
    )
