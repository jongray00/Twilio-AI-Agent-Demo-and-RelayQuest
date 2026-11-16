"""HTTP and WebSocket surface for the Twilio channel.

Mounted by app.main at /twilio/* (webhooks, validated by X-Twilio-Signature) and
/admin/twilio/* (admin token). Handlers stay thin; the logic lives in sms, waitlist_sms, voice.
"""

import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Response, WebSocket
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlmodel import Session, select
from twilio.twiml.messaging_response import MessagingResponse

from app.catalog import normalize_phone
from app.db import get_session
from app.models import Patient
from app.routers.admin import require_admin
from app.services.idempotency import idempotent
from app.twilio import (
    classic,
    crm,
    feed,
    interactive,
    live,
    media_stream,
    sms,
    testkit,
    verify,
    visitor,
    voice,
    waitlist_sms,
    web,
)
from app.twilio.gateway import NotConfigured, get_gateway
from app.twilio.models import SmsConversation
from app.twilio.ops import ops_router
from app.twilio.signature import verify_twilio_signature, verify_ws_signature

log = logging.getLogger(__name__)

router = APIRouter(prefix="/twilio", tags=["twilio"])
admin_router = APIRouter(
    prefix="/admin/twilio", tags=["twilio-admin"], dependencies=[Depends(require_admin)]
)

router.include_router(ops_router)
router.include_router(interactive.router)
router.include_router(web.router)
router.include_router(visitor.router)
# prep-guide build: each module owns its own sub-prefix (see docs/PREP-GUIDE-BUILD.md)
for _m in (classic, crm, feed, live, verify, media_stream, testkit):
    router.include_router(_m.router)

XML = "application/xml"


def twiml_message(text: str | None) -> Response:
    resp = MessagingResponse()
    if text:
        resp.message(text)
    return Response(str(resp), media_type=XML)


@router.get("/health")
def health():
    return {"ok": True, "module": "twilio"}


@admin_router.get("/health")
def admin_health():
    return {"ok": True, "module": "twilio", "admin": True}


# ---------- SMS ----------


@router.post("/sms/inbound")
async def sms_inbound(
    params: dict = Depends(verify_twilio_signature), session: Session = Depends(get_session)
):
    reply = await sms.handle_inbound_async(session, get_gateway(), params)
    return twiml_message(reply)


@router.post("/sms/status")
def sms_status(
    params: dict = Depends(verify_twilio_signature), session: Session = Depends(get_session)
):
    sms.record_status(session, params)
    return Response(status_code=200)


# ---------- voice ----------


def _conversation_for(session: Session, patient_phone: str, call_sid: str) -> str:
    state = voice.recent_sms_conversation(session, patient_phone)
    return state.conversation_id if state else f"call-{call_sid}"


@router.post("/voice/inbound")
def voice_inbound(
    background: BackgroundTasks,
    params: dict = Depends(verify_twilio_signature),
    session: Session = Depends(get_session),
):
    call_sid = params.get("CallSid", "")
    caller = params.get("From", "")
    conv = _conversation_for(session, caller, call_sid)
    background.add_task(voice.start_recording, get_gateway(), call_sid)
    patient = voice.patient_by_phone(session, caller)
    if not patient:  # unknown number: Ava asks for name and date of birth
        xml = voice.relay_twiml(conv, caller, voice.INBOUND_GREETING, "inbound")
        return Response(xml, media_type=XML)
    greeting, _context = voice.sign_in(session, patient, conv, "inbound")
    xml = voice.relay_twiml(conv, caller, greeting, "inbound", patient.id)
    return Response(xml, media_type=XML)


@router.post("/voice/outbound")
def voice_outbound(
    background: BackgroundTasks,
    conversation_id: str | None = None,
    params: dict = Depends(verify_twilio_signature),
    session: Session = Depends(get_session),
):
    """Twilio requests this when a call we placed is answered. `To` is the patient."""
    call_sid = params.get("CallSid", "")
    patient_phone = params.get("To", "")
    background.add_task(voice.start_recording, get_gateway(), call_sid)
    conv = conversation_id or f"call-{call_sid}"
    patient = voice.patient_by_phone(session, patient_phone)
    if not patient:
        xml = voice.relay_twiml(conv, patient_phone, voice.OUTBOUND_GREETING, "outbound")
        return Response(xml, media_type=XML)
    greeting, _context = voice.sign_in(session, patient, conv, "outbound")
    xml = voice.relay_twiml(conv, patient_phone, greeting, "outbound", patient.id)
    return Response(xml, media_type=XML)


@router.post("/voice/after-relay")
def voice_after_relay(params: dict = Depends(verify_twilio_signature)):
    return Response(voice.after_relay_twiml(params.get("HandoffData")), media_type=XML)


@router.post("/voice/recording-status")
def recording_status(params: dict = Depends(verify_twilio_signature)):
    log.info("recording %s %s", params.get("RecordingSid"), params.get("RecordingStatus"))
    return Response(status_code=200)


@router.websocket("/relay")
async def relay(websocket: WebSocket, _=Depends(verify_ws_signature)):
    await voice.run_relay(websocket)


# ---------- admin ----------

IdemKey = Header(default=None, alias="Idempotency-Key")


class ReminderRequest(BaseModel):
    appointment_id: int
    touch: str = "48h"


class OutboundCallRequest(BaseModel):
    patient_id: int
    conversation_id: str | None = None


class DispatchRequest(BaseModel):
    conversation_id: str


def _require_gateway():
    gateway = get_gateway()
    if not gateway.configured():
        raise HTTPException(503, "Twilio credentials are not configured.")
    return gateway


@admin_router.post("/send-reminder")
def send_reminder(
    req: ReminderRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    gateway = _require_gateway()
    request = req.model_dump()
    try:
        return idempotent(
            session,
            idempotency_key,
            "twilio_send_reminder",
            request,
            lambda: sms.send_reminder(session, gateway, req.appointment_id, req.touch),
        )
    except NotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc


@admin_router.post("/outbound-call")
def outbound_call(req: OutboundCallRequest, session: Session = Depends(get_session)):
    """Place an AI call to a patient. Never called automatically; an admin or an SMS
    'call me' reply triggers it."""
    gateway = _require_gateway()
    patient = session.get(Patient, req.patient_id)
    if not patient:
        raise HTTPException(404, "Patient not found.")
    state = sms.get_state(session, patient.id)
    conv = req.conversation_id or state.conversation_id
    if not sms.consent_allows(session, patient.id, "voice", conv):
        session.commit()
        return JSONResponse({"ok": False, "error": "no_voice_consent"}, status_code=409)
    sid = voice.place_callback(session, gateway, patient, conv)
    if not sid:
        return JSONResponse({"ok": False, "error": "call_failed"}, status_code=502)
    return {"ok": True, "call_sid": sid, "conversation_id": conv}


@admin_router.post("/dispatch-offers")
def dispatch_offers(req: DispatchRequest, session: Session = Depends(get_session)):
    """Text waitlist offers for slots freed in a conversation. The SMS and voice paths do this
    themselves; use this after a cancel made through /tools/cancel."""
    gateway = _require_gateway()
    sent = waitlist_sms.dispatch_offers(session, gateway, req.conversation_id)
    return {"ok": True, "sent": len(sent), "offers": sent}


@admin_router.get("/sms-state")
def sms_state(phone: str, session: Session = Depends(get_session)):
    patient = session.exec(select(Patient).where(Patient.phone == normalize_phone(phone))).first()
    if not patient:
        raise HTTPException(404, "Patient not found.")
    state = session.exec(
        select(SmsConversation).where(SmsConversation.patient_id == patient.id)
    ).first()
    session.commit()
    return {"patient_id": patient.id, "state": state.state if state else None,
            "conversation_id": state.conversation_id if state else None}  # fmt: skip
