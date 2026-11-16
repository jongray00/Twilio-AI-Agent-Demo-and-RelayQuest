"""POST /bland/tools/*: Bland custom tools wrapping the core scheduling services.

Bland sends the request body built from each tool's body template (see tools_spec.json) with
`call_id` filled from the built-in `{{call_id}}` variable. Business failures (slot taken, wrong
DOB) return HTTP 200 with `ok: false` and a speakable `message`, because Bland discards the body of
a failed tool call and keeps only `ok` and `message` (docs.bland.ai/agents/tools.md).
"""

import hashlib
import json
import re
import secrets
import time
from collections.abc import Callable
from datetime import date, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, model_validator
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.bland import outbound, portal_link, settings, ticket
from app.bland.models import BlandVerifiedPatient
from app.db import get_session
from app.models import Appointment, IdempotencyRecord, WaitlistEntry
from app.services import engagement, patients, scheduling, visit_support, waitlist
from app.services.audit import audit
from app.services.events import emit
from app.services.runner import ToolResult, run_tool
from app.services.slots import slot_bundle

router = APIRouter(prefix="/tools", tags=["bland-tools"])

MAX_OPTIONS = 3
DEFAULT_NOTE = "Visit updated by the front desk assistant."


def require_tool_secret(x_tool_secret: str | None = Header(default=None, alias="X-Tool-Secret")):
    expected = settings.tool_secret()
    if not expected:
        raise HTTPException(503, "Bland tools are disabled: BLAND_TOOL_SECRET is not set.")
    if not x_tool_secret or not secrets.compare_digest(x_tool_secret.encode(), expected.encode()):
        raise HTTPException(401, "Invalid tool secret.")


def _unset(v) -> bool:
    """Blank, or a template Bland left unresolved (an optional variable the agent never filled)."""
    if not isinstance(v, str):
        return False
    v = v.strip()
    return not v or (v.startswith("{{") and v.endswith("}}"))


class BlandRequest(BaseModel):
    """Blank or unresolved template values are treated as missing."""

    call_id: str | None = None
    # Signed proof the server signed this patient in (web calls); never logged or hashed.
    signin_ticket: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _blank_to_none(cls, data):
        if isinstance(data, dict):
            return {k: (None if _unset(v) else v) for k, v in data.items()}
        return data


class VerifyReq(BlandRequest):
    """Every field is optional here: a caller may give half the details, and the tool answers
    with a flat error the pathway can act on instead of a 422 that Bland cannot read."""

    name: str | None = None
    phone: str | None = None
    dob: str | None = None


class ListReq(BlandRequest):
    patient_id: int


class FindReq(BlandRequest):
    visit_type: str
    clinic: str | None = None
    provider: str | None = None
    after: str | None = None
    before: str | None = None
    part_of_day: str | None = None


class HoldReq(BlandRequest):
    slot_id: int


class BookReq(BlandRequest):
    patient_id: int
    slot_id: int
    visit_type: str


class RescheduleReq(BlandRequest):
    appointment_id: int
    new_slot_id: int


class CancelReq(BlandRequest):
    appointment_id: int
    reason: str | None = None


class HandoffReq(BlandRequest):
    reason: str
    summary: str


class ClaimReq(BlandRequest):
    waitlist_entry_id: int
    slot_id: int


class InsuranceReq(BlandRequest):
    patient_id: int
    visit_type: str | None = None


class PreferencesReq(BlandRequest):
    patient_id: int


class RulesReq(BlandRequest):
    visit_type: str | None = None


class ClinicInfoReq(BlandRequest):
    clinic: str | None = None


class ConfirmReq(BlandRequest):
    appointment_id: int
    channel: str | None = None


class CalendarReq(BlandRequest):
    appointment_id: int


class CareTeamReq(BlandRequest):
    appointment_id: int
    note: str | None = None


class EhrReq(BlandRequest):
    appointment_id: int


class PrepareReq(BlandRequest):
    patient_id: int
    visit_type: str | None = None
    provider: str | None = None
    clinic: str | None = None
    part_of_day: str | None = None
    after: str | None = None
    action: str | None = None
    appointment_id: int | None = None


class WrapUpReq(BlandRequest):
    appointment_id: int
    channel: str | None = None
    note: str | None = None


_DOB_FORMATS = (
    "%Y-%m-%d",
    "%m/%d/%Y",
    "%B %d %Y",
    "%B %d, %Y",
    "%b %d %Y",
    "%b %d, %Y",
    "%d %B %Y",
)


def normalize_dob(raw: str) -> str:
    """Bland's extracted DOB is free text; core wants ISO. Unparseable input passes through."""
    text = " ".join(raw.replace("th,", ",").split())
    for fmt in _DOB_FORMATS:
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    try:
        return date.fromisoformat(text).isoformat()
    except ValueError:
        return raw


VERIFY_GAPS = {
    "missing_name": "I still need your full name.",
    "missing_dob": "I still need your date of birth.",
    "invalid_dob": "I didn't catch that date of birth. Please say the month, day and year.",
}


def _verify_gap(req: "VerifyReq", dob: str | None) -> tuple[str, str] | None:
    """(error, message) when name or date of birth is absent or garbled, else None."""
    if not ((req.name and any(c.isalpha() for c in req.name)) or req.phone):
        error = "missing_name"
    elif not req.dob:
        error = "missing_dob"
    else:
        try:
            date.fromisoformat(dob or "")
            return None
        except ValueError:
            error = "invalid_dob"
    return error, VERIFY_GAPS[error]


_WITH = re.compile(r"with Dr\. (\S+) at (.+)$")


def idem_key(call_id: str, tool: str, args: dict) -> str:
    digest = hashlib.sha256(json.dumps(args, sort_keys=True, default=str).encode()).hexdigest()
    return f"{call_id}:{tool}:{digest[:16]}"


def _options(prefix: str, items: list[dict], id_key: str) -> dict:
    out: dict = {}
    for i, item in enumerate(items[:MAX_OPTIONS], start=1):
        out[f"{prefix}{i}_display"] = item["display"]
        out[f"{prefix}{i}_{id_key}"] = item[id_key]
    return out


def _speak_options(slots: list[dict]) -> str:
    texts = [s["display"] for s in slots[:2]]
    return " or ".join(texts) if texts else ""


def _flat_failure(body: dict) -> dict:
    out = {
        "ok": False,
        "error": body.get("error", "error"),
        "message": body.get("message", "Something went wrong."),
    }
    alts = body.get("alternatives") or []
    out["count"] = len(alts)
    out.update(_options("option_", alts, "slot_id"))
    return out


SUPPORT_TOOLS = {
    "check_insurance",
    "get_patient_preferences",
    "get_visit_type_rules",
    "get_clinic_info",
    "send_confirmation",
    "add_to_calendar",
    "notify_care_team",
    "update_ehr",
}


def _support_message(tool: str, body: dict) -> str:
    if tool == "get_patient_preferences":
        who, where = body.get("preferred_provider"), body.get("preferred_clinic")
        part = body.get("preferred_part_of_day")
        bits = [b for b in (who, where, f"{part} visits" if part and part != "any" else None) if b]
        return f"Their usual is {', '.join(bits)}." if bits else "No stated preferences."
    if tool == "get_visit_type_rules":
        prep = body.get("prep_notes") or ""
        return f"That visit is {body['duration_minutes']} minutes. {prep}".strip()
    if tool == "get_clinic_info":
        return (
            f"{body['clinic']} is at {body['address']}. Hours: {body['hours']}. {body['parking']}"
        )
    if tool == "update_ehr":
        return "The chart is updated."
    return "Done."


def flatten(tool: str, body: dict) -> dict:
    """Core response -> flat, speech-ready fields."""
    if not body.get("ok"):
        out = _flat_failure(body)
        if tool == "verify_patient":
            out["verified"] = False
        return out
    if tool == "verify_patient":
        if body.get("verified"):
            first = body["first_name"]
            return {**body, "message": f"Thanks, {first}. You're verified."}
        return {**body, "patient_id": None, "first_name": None}
    if tool == "list_appointments":
        appts = body["appointments"]
        out = {"ok": True, "count": body["count"], "message": body.get("message")}
        for i, a in enumerate(appts[:MAX_OPTIONS], start=1):
            out[f"appointment_{i}_id"] = a["appointment_id"]
            out[f"appointment_{i}_display"] = a["display"]
            out[f"appointment_{i}_slot_id"] = a["slot_id"]
            out[f"appointment_{i}_visit_type"] = a["visit_type"]
            who = _WITH.search(a["display"])  # "... with Dr. X at Lakeshore North"
            if who:
                out[f"appointment_{i}_provider"] = who.group(1)
                out[f"appointment_{i}_clinic"] = who.group(2)
        if appts and not out["message"]:
            out["message"] = f"You have {appts[0]['display']}."
        return out
    if tool == "find_slots":
        slots = body["slots"]
        out = {"ok": True, "count": body["count"], "visit_type": body["visit_type"]}
        out.update(_options("option_", slots, "slot_id"))
        out["message"] = (
            f"I have {_speak_options(slots)}." if slots else body.get("message", "No open times.")
        )
        return out
    if tool == "hold_slot":
        return {
            "ok": True,
            "held": True,
            "slot_id": body["slot_id"],
            "display": body["display"],
            "hold_seconds": body["hold_seconds"],
            "message": f"I've held {body['display']} for you.",
        }
    if tool == "reschedule":
        return {
            "ok": True,
            "rescheduled": True,
            "appointment_id": body["appointment_id"],
            "display": body["display"],
            "message": body["message"],
        }
    if tool == "cancel":
        return {
            "ok": True,
            "cancelled": True,
            "appointment_id": body["appointment_id"],
            "display": body["display"],
            "message": body["message"],
        }
    if tool in SUPPORT_TOOLS:  # already flat; speakable summaries for the ones without one
        return {**body, "message": body.get("message") or _support_message(tool, body)}
    # book, handoff, claim_waitlist: core bodies are already flat; drop internals
    keep = {"ok", "booked", "claimed", "appointment_id", "display", "message", "handoff_id"}
    keep |= {"cancelled_display"}
    return {k: v for k, v in body.items() if k in keep}


def _write(
    session: Session,
    tool: str,
    req: BlandRequest,
    fn: Callable[[], ToolResult],
    after: Callable[[int, dict], None] | None = None,
    cache: bool = True,
) -> JSONResponse:
    """Run a write tool. Only successful results are stored under the idempotency key, so a
    failed attempt (hold_required, slot taken) never poisons a later retry of the same args.
    `after` only runs on first execution. `cache=False` skips replay entirely (hold_slot, whose
    state can expire between calls)."""
    args = req.model_dump(exclude={"call_id", "signin_ticket"})
    key, endpoint = idem_key(req.call_id, tool, args), f"bland:{tool}"
    if cache:
        rec = session.exec(
            select(IdempotencyRecord).where(
                IdempotencyRecord.key == key, IdempotencyRecord.endpoint == endpoint
            )
        ).first()
        session.commit()
        if rec:
            return JSONResponse(
                json.loads(rec.response_body),
                status_code=rec.status_code,
                headers={"Idempotent-Replayed": "true"},
            )
    status, body = _run(session, tool, req.call_id, args, fn)
    if after:
        after(status, body)
    if cache and body.get("success"):
        request_hash = hashlib.sha256(json.dumps(args, sort_keys=True).encode()).hexdigest()
        session.add(
            IdempotencyRecord(
                key=key,
                endpoint=endpoint,
                request_hash=request_hash,
                status_code=status,
                response_body=json.dumps(body),
            )
        )
        try:
            session.commit()
        except IntegrityError:  # a concurrent identical request stored it first
            session.rollback()
    else:
        session.commit()
    return JSONResponse(body, status_code=status)


def denied(session: Session, tool: str, call_id: str | None, patient_id: int | None, why: str):
    """Audited, speech-friendly refusal for a patient-scoped tool on an unverified call."""
    audit(session, f"tool:{tool}", f"{tool}_denied", "Patient", str(patient_id), call_id)
    emit(
        session,
        call_id,
        "tool.denied",
        "bland-tools",
        f"{tool} denied: {why}",
        {"tool": tool, "reason": why},
    )
    session.commit()
    message = (
        "I need to verify your name and date of birth before I can do that."
        if why == "not_verified"
        else "I couldn't find that for you."
    )
    return JSONResponse(
        {"ok": False, "success": False, "error": why, "message": message}, status_code=200
    )


def _is_verified(session: Session, call_id: str | None, patient_id: int) -> bool:
    if not call_id:
        return False
    return (
        session.exec(
            select(BlandVerifiedPatient).where(
                BlandVerifiedPatient.call_id == call_id,
                BlandVerifiedPatient.patient_id == patient_id,
            )
        ).first()
        is not None
    )


def authorize(
    session: Session,
    tool: str,
    call_id: str | None,
    patient_id: int | None,
    signin_ticket: str | None = None,
) -> JSONResponse | None:
    """None when this call has verified `patient_id` (a verified row, or a valid sign-in ticket
    for that patient); otherwise the refusal response. An unknown owner (patient_id None) is
    refused the same way as a foreign one."""
    if patient_id is None:
        return denied(session, tool, call_id, None, "forbidden")
    if ticket.valid(signin_ticket, patient_id):
        portal_link.link_call(call_id, patient_id)
        return None
    if not _is_verified(session, call_id, patient_id):
        return denied(session, tool, call_id, patient_id, "not_verified")
    return None


def appointment_owner(session: Session, appointment_id: int) -> int | None:
    appt = session.get(Appointment, appointment_id)
    return appt.patient_id if appt else None


def _run(session, tool, call_id, args, fn) -> tuple[int, dict]:
    t0 = time.perf_counter()
    emit(
        session,
        call_id,
        "tool.requested",
        "bland-tools",
        f"Bland requested {tool}",
        {"tool": tool, "call_id": call_id},
    )
    status, body = run_tool(session, tool, call_id, args, fn)
    flat = flatten(tool, body)
    flat["success"] = bool(flat.get("ok"))
    flat["latency_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return 200, flat


def _read(session: Session, tool: str, req: BlandRequest, fn) -> JSONResponse:
    args = req.model_dump(exclude={"call_id", "signin_ticket"})
    status, body = _run(session, tool, req.call_id, args, fn)
    return JSONResponse(body, status_code=status)


def _need_call_id(req: BlandRequest) -> None:
    if not req.call_id:
        raise HTTPException(422, "call_id is required (map it from {{call_id}}).")


Dep = [Depends(require_tool_secret)]
Sess = Depends(get_session)


@router.post("/verify_patient", dependencies=Dep)
def verify_patient(req: VerifyReq, session: Session = Sess):
    dob = normalize_dob(req.dob) if req.dob else None

    def run() -> ToolResult:
        missing = _verify_gap(req, dob)
        if missing:  # not an attempt: the pathway re-asks for just the missing piece
            error, message = missing
            body = {"ok": False, "error": error, "message": message}
            return ToolResult(200, body, "Patient", None, "ehr")
        result = patients.verify_patient(session, req.name, req.phone, dob, req.call_id)
        if result.body.get("verified") and req.call_id:
            pid = result.body["patient_id"]
            if not _is_verified(session, req.call_id, pid):
                session.add(BlandVerifiedPatient(call_id=req.call_id, patient_id=pid))
        return result

    return _read(session, "verify_patient", req, run)


@router.post("/list_appointments", dependencies=Dep)
def list_appointments(req: ListReq, session: Session = Sess):
    if refusal := authorize(
        session, "list_appointments", req.call_id, req.patient_id, req.signin_ticket
    ):
        return refusal
    return _read(
        session,
        "list_appointments",
        req,
        lambda: patients.list_appointments(session, req.patient_id),
    )


@router.post("/find_slots", dependencies=Dep)
def find_slots(req: FindReq, session: Session = Sess):
    pod = req.part_of_day.lower() if req.part_of_day else None
    if pod not in (None, "morning", "afternoon", "evening", "any"):
        pod = None
    return _read(
        session,
        "find_slots",
        req,
        lambda: scheduling.find_slots(
            session,
            req.visit_type,
            req.clinic,
            req.provider,
            req.after,
            req.before,
            pod,
            req.call_id,
        ),
    )


@router.post("/hold_slot", dependencies=Dep)
def hold_slot(req: HoldReq, session: Session = Sess):
    _need_call_id(req)
    # not replayable: a hold expires, so a cached "held" could outlive the real hold
    return _write(
        session,
        "hold_slot",
        req,
        lambda: scheduling.hold_slot(session, req.slot_id, req.call_id),
        cache=False,
    )


@router.post("/book", dependencies=Dep)
def book(req: BookReq, session: Session = Sess):
    _need_call_id(req)
    if refusal := authorize(session, "book", req.call_id, req.patient_id, req.signin_ticket):
        return refusal
    return _write(
        session,
        "book",
        req,
        lambda: scheduling.book(session, req.patient_id, req.slot_id, req.visit_type, req.call_id),
    )


def _offer_freed_slot_calls(
    session: Session, background: BackgroundTasks, appointment_id: int, call_id: str
) -> None:
    """Queue waitlist offer calls for the slot an appointment just vacated."""
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return
    slot, provider, _clinic = slot_bundle(session, appt.slot_id)
    entries = waitlist.matching_entries(session, slot, provider, appt.patient_id, call_id)
    offers = [(e.id, e.patient_id, slot.id) for e in entries]
    if offers:
        background.add_task(outbound.waitlist_offer_calls, offers, call_id)


@router.post("/reschedule", dependencies=Dep)
def reschedule(req: RescheduleReq, background: BackgroundTasks, session: Session = Sess):
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "reschedule", req.call_id, owner, req.signin_ticket):
        return refusal

    def after(_status: int, body: dict) -> None:
        if body.get("rescheduled"):
            _offer_freed_slot_calls(session, background, req.appointment_id, req.call_id)

    return _write(
        session,
        "reschedule",
        req,
        lambda: scheduling.reschedule(session, req.appointment_id, req.new_slot_id, req.call_id),
        after,
    )


@router.post("/cancel", dependencies=Dep)
def cancel(req: CancelReq, background: BackgroundTasks, session: Session = Sess):
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "cancel", req.call_id, owner, req.signin_ticket):
        return refusal

    def after(_status: int, body: dict) -> None:
        if body.get("cancelled"):
            _offer_freed_slot_calls(session, background, req.appointment_id, req.call_id)

    return _write(
        session,
        "cancel",
        req,
        lambda: scheduling.cancel(session, req.appointment_id, req.call_id, req.reason),
        after,
    )


@router.post("/handoff", dependencies=Dep)
def handoff(req: HandoffReq, session: Session = Sess):
    _need_call_id(req)
    return _write(
        session,
        "handoff",
        req,
        lambda: engagement.handoff(session, req.call_id, req.reason, req.summary),
    )


@router.post("/claim_waitlist", dependencies=Dep)
def claim_waitlist(req: ClaimReq, session: Session = Sess):
    _need_call_id(req)
    entry = session.get(WaitlistEntry, req.waitlist_entry_id)
    if refusal := authorize(
        session,
        "claim_waitlist",
        req.call_id,
        entry.patient_id if entry else None,
        req.signin_ticket,
    ):
        return refusal
    return _write(
        session,
        "claim_waitlist",
        req,
        lambda: waitlist.claim_offer(session, req.waitlist_entry_id, req.slot_id, req.call_id),
    )


@router.post("/check_insurance", dependencies=Dep)
def check_insurance(req: InsuranceReq, session: Session = Sess):
    if refusal := authorize(
        session, "check_insurance", req.call_id, req.patient_id, req.signin_ticket
    ):
        return refusal
    return _read(
        session,
        "check_insurance",
        req,
        lambda: visit_support.check_insurance(session, req.patient_id, req.visit_type),
    )


@router.post("/get_patient_preferences", dependencies=Dep)
def get_patient_preferences(req: PreferencesReq, session: Session = Sess):
    if refusal := authorize(
        session, "get_patient_preferences", req.call_id, req.patient_id, req.signin_ticket
    ):
        return refusal
    return _read(
        session,
        "get_patient_preferences",
        req,
        lambda: visit_support.get_patient_preferences(session, req.patient_id),
    )


@router.post("/get_visit_type_rules", dependencies=Dep)
def get_visit_type_rules(req: RulesReq, session: Session = Sess):
    return _read(
        session,
        "get_visit_type_rules",
        req,
        lambda: visit_support.get_visit_type_rules(req.visit_type or ""),
    )


@router.post("/get_clinic_info", dependencies=Dep)
def get_clinic_info(req: ClinicInfoReq, session: Session = Sess):
    return _read(
        session, "get_clinic_info", req, lambda: visit_support.get_clinic_info(req.clinic or "")
    )


@router.post("/send_confirmation", dependencies=Dep)
def send_confirmation(req: ConfirmReq, session: Session = Sess):
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "send_confirmation", req.call_id, owner, req.signin_ticket):
        return refusal
    channel = req.channel if req.channel in ("sms", "voice") else "sms"
    return _write(
        session,
        "send_confirmation",
        req,
        lambda: visit_support.send_confirmation(session, req.appointment_id, req.call_id, channel),
    )


@router.post("/add_to_calendar", dependencies=Dep)
def add_to_calendar(req: CalendarReq, session: Session = Sess):
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "add_to_calendar", req.call_id, owner, req.signin_ticket):
        return refusal
    return _read(
        session,
        "add_to_calendar",
        req,
        lambda: visit_support.add_to_calendar(session, req.appointment_id, req.call_id),
    )


@router.post("/notify_care_team", dependencies=Dep)
def notify_care_team(req: CareTeamReq, session: Session = Sess):
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "notify_care_team", req.call_id, owner, req.signin_ticket):
        return refusal
    return _write(
        session,
        "notify_care_team",
        req,
        lambda: visit_support.notify_care_team(
            session, req.appointment_id, req.note or DEFAULT_NOTE, req.call_id
        ),
    )


@router.post("/update_ehr", dependencies=Dep)
def update_ehr(req: EhrReq, session: Session = Sess):
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "update_ehr", req.call_id, owner, req.signin_ticket):
        return refusal
    return _write(
        session,
        "update_ehr",
        req,
        lambda: visit_support.update_ehr(session, req.appointment_id, req.call_id),
    )


_META = {"ok", "success", "error", "message", "latency_ms"}


def _body(resp: JSONResponse) -> dict:
    return json.loads(resp.body)


def _merge(steps: list[dict]) -> dict:
    """One flat body from several sub-tool bodies, in order. A failed step contributes no fields
    (its alternatives would pollute count and options) and never stops the others."""
    out: dict = {}
    for body in steps:
        if body.get("success"):
            out.update({k: v for k, v in body.items() if k not in _META})
    return out


def _fill_from_visit(session: Session, req: PrepareReq) -> None:
    """Moving or cancelling an existing visit: take its visit type, doctor and clinic from the
    record (server side) when the pathway did not fill them. Uses the named appointment if it
    belongs to this patient, else the patient's only upcoming visit. The read is audited."""
    if (req.action or "").strip().lower() not in {"reschedule", "move", "cancel"}:
        return
    if req.visit_type and req.provider and req.clinic:
        return
    appts = patients.list_appointments(session, req.patient_id).body.get("appointments", [])
    chosen = [a for a in appts if a["appointment_id"] == req.appointment_id] or (
        appts if len(appts) == 1 else []
    )
    if not chosen:
        return
    a = chosen[0]
    audit(session, "tool:prepare", "read", "Appointment", str(a["appointment_id"]), req.call_id)
    req.appointment_id = a["appointment_id"]
    req.visit_type = req.visit_type or a["visit_type"]
    if who := _WITH.search(a["display"]):
        req.provider = req.provider or who.group(1)
        req.clinic = req.clinic or who.group(2)


@router.post("/prepare", dependencies=Dep)
def prepare(req: PrepareReq, session: Session = Sess):
    """Every pre-offer check in one Webhook step: insurance, preferences, visit-type rules, clinic
    info, then the open-time search (skipped for a cancel). Each runs through its own audited
    tool endpoint, so each emits its own tool.called and tool.result in order under the call id."""
    _need_call_id(req)
    if refusal := authorize(session, "prepare", req.call_id, req.patient_id, req.signin_ticket):
        return refusal
    _fill_from_visit(session, req)
    who = {"call_id": req.call_id, "signin_ticket": req.signin_ticket}
    steps = [
        _body(
            check_insurance(
                InsuranceReq(**who, patient_id=req.patient_id, visit_type=req.visit_type), session
            )
        ),
        _body(get_patient_preferences(PreferencesReq(**who, patient_id=req.patient_id), session)),
        _body(get_visit_type_rules(RulesReq(**who, visit_type=req.visit_type), session)),
        _body(get_clinic_info(ClinicInfoReq(**who, clinic=req.clinic), session)),
    ]
    out = _merge(steps)
    out.update(  # echo the visit back so later steps (hold, reschedule, cancel) have it
        chosen_appointment_id=req.appointment_id,
        chosen_visit_type=req.visit_type,
        chosen_provider=req.provider,
        chosen_clinic=req.clinic,
    )
    if (req.action or "").strip().lower() == "cancel":
        out.update(success=True, next_step="cancel", message="Checks done.")
        return JSONResponse(out)
    if not req.visit_type:  # a new visit with no kind named yet: Help asks, then searches
        out.update(
            success=False,
            next_step="retry",
            error="visit_type_missing",
            message="Ask what kind of visit they need.",
        )
        return JSONResponse(out)
    find = _body(
        find_slots(
            FindReq(
                **who,
                visit_type=req.visit_type or "",
                clinic=req.clinic,
                provider=req.provider,
                part_of_day=req.part_of_day,
                after=req.after,
            ),
            session,
        )
    )
    out.update(_merge([find]))
    out["success"] = bool(find.get("success"))
    out["next_step"] = "offer" if out["success"] else "retry"
    out["message"] = find.get("message")
    if not out["success"]:
        out["error"] = find.get("error", "error")
        out.update({k: v for k, v in find.items() if k == "count" or k.startswith("option_")})
    return JSONResponse(out)


@router.post("/wrap_up", dependencies=Dep)
def wrap_up(req: WrapUpReq, session: Session = Sess):
    """Every follow-up after a booking change in one Webhook step: confirmation, calendar invite,
    care-team note, EHR update, each through its own audited tool endpoint, in order."""
    _need_call_id(req)
    owner = appointment_owner(session, req.appointment_id)
    if refusal := authorize(session, "wrap_up", req.call_id, owner, req.signin_ticket):
        return refusal
    who = {"call_id": req.call_id, "signin_ticket": req.signin_ticket}
    aid = req.appointment_id
    steps = [
        _body(
            send_confirmation(ConfirmReq(**who, appointment_id=aid, channel=req.channel), session)
        ),
        _body(add_to_calendar(CalendarReq(**who, appointment_id=aid), session)),
        _body(notify_care_team(CareTeamReq(**who, appointment_id=aid, note=req.note), session)),
        _body(update_ehr(EhrReq(**who, appointment_id=aid), session)),
    ]
    out = _merge(steps)
    out["success"] = all(b.get("success") for b in steps)
    failed = next((b for b in steps if not b.get("success")), None)
    out["message"] = failed.get("message") if failed else "Follow-ups done."
    if failed:
        out["error"] = failed.get("error", "error")
    return JSONResponse(out)
