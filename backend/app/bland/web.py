"""Patient web widget on Bland's products, mounted at /bland/web.

Chat is the Pathway Chat API through the same session code as the Interactive page. Voice is the
Bland web SDK: this module authorizes a web agent for one patient and hands the browser a single-use
token. The patient is signed in by the server: the chat gets a verified row, the call gets a signed
ticket (see ticket.py) that the pathway echoes in every patient-scoped tool request.
"""

import logging
from typing import Literal

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from app.bland import interactive, live_state, portal_link, settings
from app.bland.api import BlandError
from app.db import get_session
from app.models import Patient
from app.services import patients
from app.services.demo_state import (
    DEMO_PATIENTS,
    LimitError,
    api_error,
    disabled_response,
    patient_label,
    store,
)
from app.services.events import emit
from app.services.runner import run_tool

log = logging.getLogger(__name__)
router = APIRouter(prefix="/web", tags=["bland-web"])
VENDOR = "bland"


class PortalRequest(BaseModel):
    patient: Literal["maria", "james"]


def _visits(session: Session, patient: Patient) -> list[dict]:
    body = patients.list_appointments(session, patient.id).body
    return [
        {"display": a["display"], "visit_type": a["visit_type"]}
        for a in body.get("appointments", [])
    ]


@router.post("/portal")
def portal(req: PortalRequest, session: Session = Depends(get_session)):
    """What the portal page shows for the signed-in patient. No vendor call."""
    if off := disabled_response():
        return off
    patient = session.get(Patient, DEMO_PATIENTS[req.patient])
    if patient is None:
        return api_error(404, "patient_not_found", "The demo patients are not seeded.")
    visits = _visits(session, patient)
    session.commit()
    return {
        "patient_label": patient_label(patient),
        "first_name": patient.first_name,
        "visits": visits,
    }


@router.post("/chat")
def chat(req: PortalRequest, session: Session = Depends(get_session)):
    """Open a signed-in pathway chat for the patient; returns the greeting."""
    result = interactive.create_session(
        interactive.SessionRequest(channel="text", patient=req.patient), session
    )
    if isinstance(result, dict):
        patient = session.get(Patient, DEMO_PATIENTS[req.patient])
        result["visits"] = _visits(session, patient)
        session.commit()
    return result


@router.post("/message")
async def message(req: interactive.MessageRequest):
    return await interactive.message(req)


@router.post("/call-token")
def call_token(req: PortalRequest, session: Session = Depends(get_session)):
    """Authorize the web agent for this patient. request_data carries the patient variables and the
    sign-in ticket; the audited record read runs under a portal conversation id."""
    if off := disabled_response():
        return off
    agent_id = live_state.load().get("web_agent_id")
    if not agent_id or not settings.api_key() or not settings.tool_secret():
        return api_error(503, "not_configured", "The web agent is not set up.")
    patient = session.get(Patient, DEMO_PATIENTS[req.patient])
    if patient is None:
        return api_error(404, "patient_not_found", "The demo patients are not seeded.")
    session.commit()
    sess = store.create(VENDOR, "call", req.patient)
    try:
        store.count_message(sess)  # a call start counts against the shared hourly budget
    except LimitError as exc:
        store.sessions.pop(sess.id, None)
        return api_error(429, "limit", str(exc))
    conv = sess.conversation_id
    try:
        data = interactive._request_data(session, patient)
        token = interactive.make_client().authorize_web_agent(agent_id, data)
    except (BlandError, httpx.HTTPError) as exc:
        log.warning("web agent authorize failed: %s", type(exc).__name__)
        store.sessions.pop(sess.id, None)
        return api_error(503, "agent_unavailable", interactive.UNAVAILABLE)
    portal_link.note_portal(patient.id, conv)
    emit(session, conv, "call.started", "bland-tools", "Call started",
         {"direction": "inbound", "channel": "web"})  # fmt: skip
    run_tool(
        session, "list_appointments", conv, {"patient_id": patient.id},
        lambda: patients.list_appointments(session, patient.id),
    )  # fmt: skip
    visits = _visits(session, patient)
    session.commit()
    return {
        "token": token,
        "agent_id": agent_id,
        "patient_label": patient_label(patient),
        "conversation_id": conv,
        "visits": visits,
    }


__all__ = ["router", "run_in_threadpool"]
