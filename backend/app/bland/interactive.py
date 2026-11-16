"""Interactive demo sessions for the web app, through Bland's Pathway Chat API.

Both channels (text and voice tabs) are a pathway chat: text in, the pathway's reply text out. No
phone call is placed and /v1/calls is never used. The pathway's tool nodes reach this backend
through PUBLIC_BASE_URL with the chat id as their call_id; the chat id is mapped to the session's
own conversation id so the operations stream can follow one session. If Bland fails (for example a
negative balance) the endpoints answer 503 agent_unavailable and status reports "unavailable".
"""

import time
from typing import Literal

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from app.bland import pathway_def, settings, ticket, tools
from app.bland.api import Bland, BlandError
from app.bland.models import BlandVerifiedPatient
from app.db import get_session, new_session
from app.models import Patient
from app.services import patients
from app.services.demo_state import (
    DEMO_PATIENTS,
    LimitError,
    api_error,
    disabled_response,
    enabled,
    patient_label,
    restore_demo_state,
    scrub,
    store,
)
from app.services.events import emit
from app.services.runner import run_tool

VENDOR = "bland"
router = APIRouter(prefix="/interactive", tags=["bland-interactive"])

STATUS_TTL = 60.0
UNAVAILABLE = "The voice agent is not available right now."

make_client = Bland  # tests replace this with a client on a mock transport
_chat_to_web: dict[str, str] = {}  # Bland chat id -> web conversation id
_status_cache: dict = {"at": 0.0, "value": None}


def chat_aliases() -> dict[str, str]:
    return dict(_chat_to_web)


class SessionRequest(BaseModel):
    channel: Literal["text", "voice"]
    patient: Literal["maria", "james"]


class MessageRequest(BaseModel):
    session_id: str
    text: str = Field(min_length=1, max_length=500)


def _availability() -> tuple[bool, str | None]:
    if not settings.api_key():
        return False, "No Bland API key is configured."
    if not settings.pathway_id():
        return False, "No Bland pathway is configured."
    try:
        make_client().balance()
    except (BlandError, httpx.HTTPError):
        return False, "The Bland account could not be reached."
    # No balance gate: a chat session with a negative balance was observed to succeed live
    # (2026-11-10). A send that fails still returns 503 agent_unavailable.
    return True, None


def _cached_availability() -> tuple[bool, str | None]:
    if time.monotonic() - _status_cache["at"] > STATUS_TTL or _status_cache["value"] is None:
        _status_cache.update(at=time.monotonic(), value=_availability())
    return _status_cache["value"]


@router.get("/status")
def status():
    if not enabled():
        return {"enabled": False, "text": "unavailable", "voice": "unavailable",
                "reason": "Interactive mode is turned off."}  # fmt: skip
    ok, reason = _cached_availability()
    if ok:
        return {"enabled": True, "text": "ok", "voice": "ok"}
    return {"enabled": True, "text": "unavailable", "voice": "unavailable", "reason": reason}


def _end_nodes() -> set[str]:
    """Names of the pathway's nodes that end the call (End Call, or a transfer)."""
    return {
        n["data"]["name"]
        for n in pathway_def.build()["nodes"]
        if n["type"] in ("End Call", "Transfer Call")
    }


def _ended(data: dict) -> bool:
    return bool(data.get("completed")) or data.get("current_node_name") in _end_nodes()


def _unavailable():
    return api_error(503, "agent_unavailable", UNAVAILABLE)


def _node_event(session: Session, chat_id: str, data: dict) -> None:
    """Record the pathway step Bland is on after a reply (the replay recorder does the same),
    so the live diagram lights the agent pathway and the step's tool."""
    node = data.get("current_node_name")
    if node:
        emit(session, chat_id, "pathway.node", "llm-pathways", node, {"node": node})


def _lines(data: dict) -> list[str]:
    return [t for t in (data.get("assistant_responses") or []) if isinstance(t, str) and t.strip()]


def _request_data(session: Session, patient: Patient) -> dict:
    """The variables the old list-visits webhook step produced, under the same names the pathway
    reads. A plain read (no events, no audit): the audited lookup runs under the chat id once the
    chat exists, because Bland assigns the chat id and request_data is fixed at create."""
    flat = tools.flatten("list_appointments", patients.list_appointments(session, patient.id).body)
    data = {"patient_id": patient.id, "first_name": patient.first_name}
    data["appointment_count"] = flat.get("count", 0)
    for field in pathway_def.APPT_FIELDS:  # unset ones stay empty rather than a literal {{name}}
        data[field] = flat.get(field, "")
    if settings.tool_secret():  # signed proof of sign-in the pathway echoes in each tool request
        data["signin_ticket"] = ticket.make(patient.id)
    return data


def open_signed_in_chat(session: Session, client: Bland, pathway: str, patient: Patient):
    """Start a chat for a patient the app has already signed in: record the verified row, read the
    record through the audited tool path (like the Twilio reminder lookup), then let Greet speak.
    Shared by the Interactive page and the replay recorder. Returns (chat_id, first reply data)."""
    chat_id = client.chat_create(pathway, _request_data(session, patient))
    # Verification is a server decision, recorded before the first message so every
    # patient-scoped tool authorizes for this chat. Bland tools report the chat id as call_id.
    session.add(BlandVerifiedPatient(call_id=chat_id, patient_id=patient.id))
    session.commit()
    emit(session, chat_id, "call.started", "bland-tools", "Chat started",
         {"direction": "inbound", "channel": "web"})  # fmt: skip
    run_tool(
        session, "list_appointments", chat_id, {"patient_id": patient.id},
        lambda: patients.list_appointments(session, patient.id),
    )  # fmt: skip
    first = client.chat_send(chat_id)
    _node_event(session, chat_id, first)
    session.commit()
    return chat_id, first


@router.post("/session")
def create_session(req: SessionRequest, session: Session = Depends(get_session)):
    if off := disabled_response():
        return off
    patient = session.get(Patient, DEMO_PATIENTS[req.patient])
    if patient is None:
        return api_error(404, "patient_not_found", "The demo patients are not seeded.")
    pathway = settings.pathway_id()
    if not pathway:
        return _unavailable()
    try:
        chat_id, first = open_signed_in_chat(session, make_client(), pathway, patient)
        greeting = _lines(first)
    except (BlandError, httpx.HTTPError):
        return _unavailable()
    sess = store.create(VENDOR, req.channel, req.patient, chat_id=chat_id)
    _chat_to_web[chat_id] = sess.conversation_id
    return {
        "session_id": sess.id,
        "conversation_id": sess.conversation_id,
        "channel": sess.channel,
        "patient_label": patient_label(patient),
        "greeting": scrub(" ".join(greeting)) or None,
    }


@router.post("/message")
async def message(req: MessageRequest):
    if off := disabled_response():
        return off
    sess = store.get(VENDOR, req.session_id)
    if sess is None:
        return api_error(404, "session_not_found", "That session has ended. Start a new one.")
    try:
        store.count_message(sess)
    except LimitError as exc:
        return api_error(429, "limit", str(exc))
    try:
        data = await run_in_threadpool(
            lambda: make_client().chat_send(sess.extra["chat_id"], req.text)
        )
    except (BlandError, httpx.HTTPError):
        return _unavailable()
    with new_session() as session:
        _node_event(session, sess.extra["chat_id"], data)
        session.commit()
    return {
        "conversation_id": sess.conversation_id,
        "replies": [{"text": scrub(t)} for t in _lines(data)],
        "ended": _ended(data),
    }


@router.post("/reset")
def reset(session: Session = Depends(get_session)):
    if off := disabled_response():
        return off
    mine = {s.conversation_id for s in store.sessions.values() if s.vendor == VENDOR}
    restore_demo_state(session, mine | set(_chat_to_web))
    return {"ok": True}
