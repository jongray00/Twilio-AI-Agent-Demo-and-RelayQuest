"""Tool endpoints. Handlers stay thin: validate input, then hand off to services."""

from typing import Literal

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, model_validator
from sqlmodel import Session

from app.db import get_session
from app.services import engagement, patients, scheduling, visit_support, waitlist
from app.services.audit import audit
from app.services.idempotency import idempotent
from app.services.runner import run_tool

router = APIRouter(prefix="/tools", tags=["tools"])
calendar_router = APIRouter(tags=["calendar"])


class ToolRequest(BaseModel):
    conversation_id: str | None = None


class VerifyPatientRequest(ToolRequest):
    name: str | None = None
    phone: str | None = None
    dob: str

    @model_validator(mode="after")
    def _name_or_phone(self):
        if not (self.name or self.phone):
            raise ValueError("Provide name or phone along with dob.")
        return self


class ListAppointmentsRequest(ToolRequest):
    patient_id: int


class FindSlotsRequest(ToolRequest):
    visit_type: str
    clinic: str | None = None
    provider: str | None = None
    after: str | None = None
    before: str | None = None
    part_of_day: Literal["morning", "afternoon", "evening", "any"] | None = None


class HoldSlotRequest(BaseModel):
    slot_id: int
    conversation_id: str


class BookRequest(BaseModel):
    patient_id: int
    slot_id: int
    visit_type: str
    conversation_id: str


class RescheduleRequest(BaseModel):
    appointment_id: int
    new_slot_id: int
    conversation_id: str


class CancelRequest(BaseModel):
    appointment_id: int
    conversation_id: str
    reason: str | None = None


class ConsentCheckRequest(ToolRequest):
    patient_id: int
    channel: Literal["sms", "voice"]


class ClaimWaitlistRequest(BaseModel):
    waitlist_entry_id: int
    slot_id: int
    conversation_id: str


class HandoffRequest(BaseModel):
    conversation_id: str
    reason: str
    summary: str


class CheckInsuranceRequest(ToolRequest):
    patient_id: int
    visit_type: str | None = None


class PatientPreferencesRequest(ToolRequest):
    patient_id: int


class VisitTypeRulesRequest(ToolRequest):
    visit_type: str


class ClinicInfoRequest(ToolRequest):
    clinic: str


class SendConfirmationRequest(BaseModel):
    appointment_id: int
    conversation_id: str
    channel: Literal["sms", "voice"] | None = None


class AddToCalendarRequest(BaseModel):
    appointment_id: int
    conversation_id: str | None = None


class NotifyCareTeamRequest(BaseModel):
    appointment_id: int
    note: str
    conversation_id: str


class UpdateEhrRequest(BaseModel):
    appointment_id: int
    conversation_id: str


def _conv(req: BaseModel, header: str | None) -> str | None:
    return getattr(req, "conversation_id", None) or header


def _read(session, name, req, conv_header, fn) -> JSONResponse:
    status, body = run_tool(session, name, _conv(req, conv_header), req.model_dump(), fn)
    return JSONResponse(body, status_code=status)


def _write(session, name, req, idem_key, fn) -> JSONResponse:
    request = req.model_dump()
    return idempotent(
        session,
        idem_key,
        name,
        request,
        lambda: run_tool(session, name, req.conversation_id, request, fn),
    )


IdemKey = Header(default=None, alias="Idempotency-Key")
ConvHeader = Header(default=None, alias="X-Conversation-Id")


@router.post("/verify_patient")
def verify_patient(
    req: VerifyPatientRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    conv = _conv(req, x_conversation_id)
    return _read(
        session,
        "verify_patient",
        req,
        x_conversation_id,
        lambda: patients.verify_patient(session, req.name, req.phone, req.dob, conv),
    )


@router.post("/list_appointments")
def list_appointments(
    req: ListAppointmentsRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    return _read(
        session,
        "list_appointments",
        req,
        x_conversation_id,
        lambda: patients.list_appointments(session, req.patient_id),
    )


@router.post("/find_slots")
def find_slots(
    req: FindSlotsRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    conv = _conv(req, x_conversation_id)
    return _read(
        session,
        "find_slots",
        req,
        x_conversation_id,
        lambda: scheduling.find_slots(
            session,
            req.visit_type,
            req.clinic,
            req.provider,
            req.after,
            req.before,
            req.part_of_day,
            conv,
        ),
    )


@router.post("/consent_check")
def consent_check(
    req: ConsentCheckRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    conv = _conv(req, x_conversation_id)
    return _read(
        session,
        "consent_check",
        req,
        x_conversation_id,
        lambda: engagement.consent_check(session, req.patient_id, req.channel, conv),
    )


@router.post("/hold_slot")
def hold_slot(
    req: HoldSlotRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "hold_slot",
        req,
        idempotency_key,
        lambda: scheduling.hold_slot(session, req.slot_id, req.conversation_id),
    )


@router.post("/book")
def book(
    req: BookRequest, session: Session = Depends(get_session), idempotency_key: str | None = IdemKey
):
    return _write(
        session,
        "book",
        req,
        idempotency_key,
        lambda: scheduling.book(
            session, req.patient_id, req.slot_id, req.visit_type, req.conversation_id
        ),
    )


@router.post("/reschedule")
def reschedule(
    req: RescheduleRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "reschedule",
        req,
        idempotency_key,
        lambda: scheduling.reschedule(
            session, req.appointment_id, req.new_slot_id, req.conversation_id
        ),
    )


@router.post("/cancel")
def cancel(
    req: CancelRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "cancel",
        req,
        idempotency_key,
        lambda: scheduling.cancel(session, req.appointment_id, req.conversation_id, req.reason),
    )


@router.post("/handoff")
def handoff(
    req: HandoffRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "handoff",
        req,
        idempotency_key,
        lambda: engagement.handoff(session, req.conversation_id, req.reason, req.summary),
    )


@router.post("/claim_waitlist")
def claim_waitlist(
    req: ClaimWaitlistRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "claim_waitlist",
        req,
        idempotency_key,
        lambda: waitlist.claim_offer(
            session, req.waitlist_entry_id, req.slot_id, req.conversation_id
        ),
    )


@router.post("/check_insurance")
def check_insurance(
    req: CheckInsuranceRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    return _read(
        session,
        "check_insurance",
        req,
        x_conversation_id,
        lambda: visit_support.check_insurance(session, req.patient_id, req.visit_type),
    )


@router.post("/get_patient_preferences")
def get_patient_preferences(
    req: PatientPreferencesRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    return _read(
        session,
        "get_patient_preferences",
        req,
        x_conversation_id,
        lambda: visit_support.get_patient_preferences(session, req.patient_id),
    )


@router.post("/get_visit_type_rules")
def get_visit_type_rules(
    req: VisitTypeRulesRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    return _read(
        session,
        "get_visit_type_rules",
        req,
        x_conversation_id,
        lambda: visit_support.get_visit_type_rules(req.visit_type),
    )


@router.post("/get_clinic_info")
def get_clinic_info(
    req: ClinicInfoRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    return _read(
        session,
        "get_clinic_info",
        req,
        x_conversation_id,
        lambda: visit_support.get_clinic_info(req.clinic),
    )


@router.post("/send_confirmation")
def send_confirmation(
    req: SendConfirmationRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "send_confirmation",
        req,
        idempotency_key,
        lambda: visit_support.send_confirmation(
            session, req.appointment_id, req.conversation_id, req.channel or "sms"
        ),
    )


@router.post("/add_to_calendar")
def add_to_calendar(
    req: AddToCalendarRequest,
    session: Session = Depends(get_session),
    x_conversation_id: str | None = ConvHeader,
):
    return _read(
        session,
        "add_to_calendar",
        req,
        x_conversation_id,
        lambda: visit_support.add_to_calendar(
            session, req.appointment_id, _conv(req, x_conversation_id)
        ),
    )


@router.post("/notify_care_team")
def notify_care_team(
    req: NotifyCareTeamRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "notify_care_team",
        req,
        idempotency_key,
        lambda: visit_support.notify_care_team(
            session, req.appointment_id, req.note, req.conversation_id
        ),
    )


@router.post("/update_ehr")
def update_ehr(
    req: UpdateEhrRequest,
    session: Session = Depends(get_session),
    idempotency_key: str | None = IdemKey,
):
    return _write(
        session,
        "update_ehr",
        req,
        idempotency_key,
        lambda: visit_support.update_ehr(session, req.appointment_id, req.conversation_id),
    )


@calendar_router.get("/calendar/{appointment_id}.ics")
def calendar_file(appointment_id: int, session: Session = Depends(get_session)):
    ics = visit_support.ics_for(session, appointment_id)
    if ics is None:
        return JSONResponse({"ok": False, "error": "appointment_not_found"}, status_code=404)
    audit(session, "calendar", "calendar_file", "Appointment", str(appointment_id), None)
    session.commit()
    return Response(ics, media_type="text/calendar")
