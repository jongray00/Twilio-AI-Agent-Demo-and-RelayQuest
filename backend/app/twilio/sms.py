"""Two-way SMS: reminders, keyword and free-text replies, STOP handling, status callbacks.

Booking actions call the core services through run_tool (so tool.called / tool.result events,
audit rows and Idempotency-Key replay behave exactly as on /tools/*). Idempotency keys are
derived from the inbound MessageSid, so a webhook retry cannot book twice.
"""

import json
import logging
import re
import uuid
from collections.abc import Callable
from datetime import timedelta

from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.catalog import normalize_phone
from app.models import Appointment, Consent, Patient
from app.services import engagement, patients, scheduling, waitlist
from app.services.events import emit
from app.services.idempotency import idempotent
from app.services.runner import ToolResult, run_tool
from app.services.slots import slot_bundle
from app.timeutil import spoken_time, to_local, utcnow
from app.twilio import agent, config, voice
from app.twilio.intent import keyword_intent
from app.twilio.models import SmsConversation, SmsMessage

log = logging.getLogger("uvicorn.error.twilio.sms")

STOP_WORDS = {"STOP", "STOPALL", "UNSUBSCRIBE", "END", "QUIT", "CANCEL", "REVOKE", "OPTOUT"}
START_WORDS = {"START", "UNSTOP"}
YES_WORDS = {"YES", "Y", "YEP", "YEAH", "YES PLEASE"}
HELP_WORDS = {"HELP", "INFO"}

REMINDER = (
    "Hi {first_name}, it's Lakeshore Family Health. See you {when} with Dr. {doctor}. "
    "Need to move it? Text back and I'll help. Reply STOP to opt out."
)
# Used only when the model is unreachable: the keyword fallback still understands these.
HELP_TEXT = "Reply C to confirm, R to reschedule, X to cancel, or CALL and we will phone you."
STATUS_RANK = {
    "accepted": 0, "scheduled": 0, "queued": 1, "sending": 2, "sent": 3,
    "delivered": 4, "read": 5, "undelivered": 9, "failed": 9, "canceled": 9,
}  # fmt: skip
FAILED = {"undelivered", "failed"}


def patient_label(patient: Patient) -> str:
    return f"{patient.first_name} {patient.last_name[:1]}."


def new_conversation_id(patient_id: int) -> str:
    return f"sms-{patient_id}-{uuid.uuid4().hex[:8]}"


def when_text(slot) -> str:
    loc = to_local(slot.start)
    return f"{loc:%a %b} {loc.day} at {spoken_time(loc)}"


def reminder_lookup(session: Session, patient_id: int, conversation_id: str) -> list[dict]:
    """Before a reminder goes out the agent reads the patient's record through the same audited
    tool path it uses in conversation, so the first event of a thread is the record lookup."""
    _status, body = run_tool(
        session, "list_appointments", conversation_id, {"patient_id": patient_id},
        lambda: patients.list_appointments(session, patient_id),
    )  # fmt: skip
    return body.get("appointments", [])


def visit_when(slot) -> str:
    """How a visit's day and time are said, in a text and on a call."""
    loc = to_local(slot.start)
    soon = (loc.date() - to_local(utcnow()).date()).days <= 6
    day = f"{loc:%A}" if soon else f"{loc:%A, %b} {loc.day}"
    return f"{day} at {spoken_time(loc)}"


def reminder_text(patient: Patient, slot, provider) -> str:
    return REMINDER.format(
        first_name=patient.first_name,
        when=visit_when(slot),
        doctor=provider.last_name,
    )


# ---------- state and logging ----------


def get_state(session: Session, patient_id: int) -> SmsConversation:
    state = session.exec(
        select(SmsConversation).where(SmsConversation.patient_id == patient_id)
    ).first()
    if not state:
        state = SmsConversation(
            patient_id=patient_id, conversation_id=new_conversation_id(patient_id)
        )
        session.add(state)
        session.flush()
    return state


def save_state(session: Session, state: SmsConversation, **context) -> None:
    ctx = dict(state.context or {})
    for key, value in context.items():
        if value is None:
            ctx.pop(key, None)
        else:
            ctx[key] = value
    state.context = ctx
    state.updated_at = utcnow()
    session.add(state)
    session.flush()


def add_intent(state: SmsConversation, name: str) -> list[str]:
    return [*(state.context or {}).get("intents", []), name][-6:]


def log_message(
    session: Session,
    conversation_id: str | None,
    patient_id: int | None,
    direction: str,
    body: str,
    status: str,
    sid: str | None = None,
    kind: str | None = None,
) -> SmsMessage:
    row = SmsMessage(
        conversation_id=conversation_id,
        patient_id=patient_id,
        direction=direction,
        body=body,
        status=status,
        sid=sid,
        kind=kind,
    )
    session.add(row)
    session.flush()
    return row


def call_tool(
    session: Session,
    name: str,
    conversation_id: str,
    request: dict,
    key: str | None,
    fn: Callable[[], ToolResult],
) -> tuple[int, dict]:
    resp = idempotent(
        session, key, name, request, lambda: run_tool(session, name, conversation_id, request, fn)
    )
    return resp.status_code, json.loads(resp.body)


def consent_allows(session: Session, patient_id: int, channel: str, conversation_id: str) -> bool:
    _, body = run_tool(
        session,
        "consent_check",
        conversation_id,
        {"patient_id": patient_id, "channel": channel},
        lambda: engagement.consent_check(session, patient_id, channel, conversation_id),
    )
    return bool(body.get("allowed"))


# ---------- outbound ----------


def send_outbound(
    session: Session, gateway, patient: Patient, body: str, conversation_id: str, kind: str
) -> dict:
    """Consent check, then send through the gateway, then log and emit."""
    if not consent_allows(session, patient.id, "sms", conversation_id):
        log_message(session, conversation_id, patient.id, "outbound", body, "blocked", kind=kind)
        session.commit()
        return {"sent": False, "reason": "no_sms_consent"}
    try:
        result = gateway.send_sms(patient.phone, body, config.public_url("/twilio/sms/status"))
    except Exception as exc:  # TwilioRestException, httpx errors, missing credentials
        code = getattr(exc, "code", None)
        log.warning("outbound sms failed kind=%s error=%s code=%s", kind, type(exc).__name__, code)
        log_message(
            session, conversation_id, patient.id, "outbound", body, "failed", kind=kind
        ).error_code = str(code) if code else None
        emit(
            session,
            conversation_id,
            "sms.failed",
            "messaging",
            "SMS send failed",
            {"patient_id": patient.id, "kind": kind, "error_code": code,
             "error": type(exc).__name__},
        )  # fmt: skip
        session.commit()
        return {"sent": False, "reason": "send_failed", "error_code": code}
    log_message(
        session,
        conversation_id,
        patient.id,
        "outbound",
        body,
        result["status"],
        result["sid"],
        kind,
    )
    emit(
        session,
        conversation_id,
        "sms.sent",
        "messaging",
        "SMS sent",
        {"message_sid": result["sid"], "patient_id": patient.id, "kind": kind,
         "status": result["status"]},
    )  # fmt: skip
    if kind.startswith("reminder"):  # a new reminder starts a fresh agent thread
        save_state(session, get_state(session, patient.id), reminder=body, agent_messages=None)
    session.commit()
    return {"sent": True, "sid": result["sid"], "status": result["status"]}


def _reply(
    session: Session, patient: Patient, conversation_id: str, text: str, kind: str = "reply"
) -> str | None:
    """A TwiML reply is an outbound message too, so it passes the same consent check."""
    if not consent_allows(session, patient.id, "sms", conversation_id):
        log_message(session, conversation_id, patient.id, "outbound", text, "blocked", kind=kind)
        return None
    log_message(session, conversation_id, patient.id, "outbound", text, "replied", kind=kind)
    emit(
        session,
        conversation_id,
        "sms.sent",
        "messaging",
        "SMS reply",
        {"patient_id": patient.id, "kind": kind, "via": "twiml"},
    )
    return text


def send_reminder(
    session: Session, gateway, appointment_id: int, touch: str, key: str | None = None
) -> tuple[int, dict]:
    appt = session.get(Appointment, appointment_id)
    if not appt:
        return 404, {"ok": False, "error": "appointment_not_found"}
    patient = session.get(Patient, appt.patient_id)
    slot, provider, _clinic = slot_bundle(session, appt.slot_id)
    state = get_state(session, patient.id)
    state.conversation_id = new_conversation_id(patient.id)
    state.state = "idle"
    save_state(session, state, appointment_id=appt.id, options=None, pending_offer=None)
    session.commit()
    reminder_lookup(session, patient.id, state.conversation_id)
    body = reminder_text(patient, slot, provider)
    result = send_outbound(
        session, gateway, patient, body, state.conversation_id, f"reminder:{touch}"
    )
    return (200 if result["sent"] else 409), {
        "ok": result["sent"],
        "conversation_id": state.conversation_id,
        **result,
    }


# ---------- status callbacks ----------


def record_status(session: Session, params: dict) -> dict:
    sid = params.get("MessageSid") or params.get("SmsSid")
    status = (params.get("MessageStatus") or params.get("SmsStatus") or "").lower()
    row = session.exec(
        select(SmsMessage).where(SmsMessage.sid == sid, SmsMessage.direction == "outbound")
    ).first()
    if not row:
        return {"ok": True, "matched": False}
    # Callbacks can arrive out of order and repeat. A status that would move the message
    # backwards, or that we already hold, changes nothing and emits nothing.
    if status == row.status or STATUS_RANK.get(status, 0) < STATUS_RANK.get(row.status, 0):
        return {"ok": True, "matched": True, "status": row.status, "ignored": True}
    row.status = status
    row.error_code = params.get("ErrorCode") or row.error_code
    session.add(row)
    emit(
        session,
        row.conversation_id,
        "sms.status",
        "messaging",
        f"SMS {status}",
        {"message_sid": sid, "status": status, "error_code": params.get("ErrorCode")},
    )
    if status in FAILED:
        emit(
            session,
            row.conversation_id,
            "fallback.voice",
            "messaging",
            "SMS failed, voice fallback",
            {
                "message_sid": sid,
                "patient_id": row.patient_id,
                "error_code": params.get("ErrorCode"),
            },
        )
    session.commit()
    return {"ok": True, "matched": True, "status": row.status}


# ---------- inbound ----------


def _norm(body: str) -> str:
    return re.sub(r"[^A-Z0-9 ]", "", body.upper()).strip()


def needs_llm(body: str, state: SmsConversation | None = None) -> bool:
    """True when the text is not one of the documented keyword replies."""
    token = _norm(body)
    known = {"C", "R", "X", "1", "2", "3", "CALL", "CONFIRM", *YES_WORDS, *STOP_WORDS,
             *START_WORDS, *HELP_WORDS}  # fmt: skip
    return token not in known


def set_consent(session: Session, patient: Patient, granted: bool, source: str, conv: str) -> None:
    session.add(Consent(patient_id=patient.id, channel="sms", granted=granted, source=source))
    emit(
        session,
        conv,
        "consent.updated",
        "consent",
        "SMS consent granted" if granted else "SMS consent revoked",
        {"patient_id": patient.id, "channel": "sms", "granted": granted, "source": source},
    )


def _current_appointment(session: Session, state: SmsConversation, patient: Patient) -> dict | None:
    ctx = state.context or {}
    _, body = call_tool(
        session, "list_appointments", state.conversation_id, {"patient_id": patient.id}, None,
        lambda: patients.list_appointments(session, patient.id),
    )  # fmt: skip
    rows = body.get("appointments", [])
    wanted = ctx.get("appointment_id")
    for row in rows:
        if row["appointment_id"] == wanted:
            return row
    return rows[0] if rows else None


def begin_inbound(session: Session, gateway, params: dict):
    """Dedupe, find the patient, log the text and run the compliance keywords.

    Returns (reply, pending). pending is None when the text is fully handled here (a repeat,
    an unknown number, STOP/START/HELP, or a waitlist claim); otherwise it carries what the
    agent needs and `reply` is unused.
    """
    sid = params.get("MessageSid") or params.get("SmsMessageSid") or ""
    body = (params.get("Body") or "").strip()
    phone = normalize_phone(params.get("From", ""))

    dup = session.exec(
        select(SmsMessage).where(SmsMessage.sid == sid, SmsMessage.direction == "inbound")
    ).first()
    if dup:
        return dup.reply, None

    patient = session.exec(select(Patient).where(Patient.phone == phone)).first()
    if not patient:
        emit(session, None, "sms.received", "messaging", "SMS from unknown number",
             {"message_sid": sid, "matched": False})  # fmt: skip
        log_message(session, None, None, "inbound", body, "received", sid)
        session.commit()
        return None, None

    state = get_state(session, patient.id)
    conv = state.conversation_id
    row = log_message(session, conv, patient.id, "inbound", body, "received", sid)
    state.last_inbound_sid = sid
    emit(session, conv, "sms.received", "messaging", "SMS received",
         {"message_sid": sid, "patient_id": patient.id, "chars": len(body)})  # fmt: skip
    session.commit()

    handled, reply = _deterministic(session, gateway, patient, state, params, sid, body)
    if handled:
        row.reply = reply
        session.add(row)
        session.commit()
        return reply, None
    return None, {"row": row, "patient": patient, "state": state, "sid": sid, "body": body,
                  "params": params}  # fmt: skip


def finish_inbound(session: Session, pending: dict, reply: str | None) -> None:
    row = pending["row"]
    row.reply = reply
    session.add(row)
    session.commit()


def handle_inbound(
    session: Session, gateway, params: dict, intent_hint: str | None = None
) -> str | None:
    """The model-free path: compliance keywords, then the keyword fallback flows."""
    reply, pending = begin_inbound(session, gateway, params)
    if pending is None:
        return reply
    reply = _keyword_flow(session, gateway, pending, intent_hint)
    finish_inbound(session, pending, reply)
    return reply


async def handle_inbound_async(session: Session, gateway, params: dict) -> str | None:
    """One inbound text. STOP/START/HELP stay deterministic; everything else goes to the agent,
    and if the model is down the keyword fallback answers instead."""
    reply, pending = await run_in_threadpool(begin_inbound, session, gateway, params)
    if pending is None:
        return reply
    reply = await _agent_reply(session, gateway, pending)
    await run_in_threadpool(finish_inbound, session, pending, reply)
    return reply


def clean_copy(text: str) -> str:
    """Patient-facing copy rules the model sometimes slips on: no dashes, no minimizers."""
    text = re.sub(r"\s*[\u2014\u2013]\s*", ", ", text)
    text = re.sub(
        r"(^|[.!?]\s+|\n)(just|simply)\s+(\w)",
        lambda m: m.group(1) + m.group(3).upper(),
        text,
        flags=re.I,
    )
    return re.sub(r"\b(just|simply)\s+", "", text, flags=re.I).strip()


def _agent_context(session: Session, pending: dict) -> tuple[agent.Host, str, list[dict]]:
    patient, state = pending["patient"], pending["state"]
    ctx = state.context or {}
    system = agent.sms_prompt(patient.first_name, ctx.get("reminder"), ctx.get("appointment_id"))
    from app.twilio import visitor  # visitor imports web, which imports this module

    host = agent.Host(patient_id=patient.id, channel="sms",
                      visitor=visitor.is_visitor_conversation(session, state.conversation_id))
    if host.visitor:  # website chat: nothing is texted, confirmations show on screen
        system += agent.VISITOR_CHAT
    emit(session, state.conversation_id, "intent.classified", "agent-llm", "Intent read",
         {"intent": "free_text"})  # fmt: skip
    session.commit()
    return host, system, ctx.get("agent_messages", [])


async def _agent_reply(session: Session, gateway, pending: dict) -> str | None:
    patient, state, body, sid = (
        pending["patient"],
        pending["state"],
        pending["body"],
        pending["sid"],
    )
    conv = state.conversation_id
    host, system, history = await run_in_threadpool(_agent_context, session, pending)
    try:
        turn = await agent.run_text_turn(host, conv, sid, system, history, body)
    except agent.AgentFailed as failed:
        log.warning("text agent failed (%r); acted=%s", failed.cause, failed.acted)
        if failed.acted:  # a tool already ran, so a keyword guess could act twice
            text = "Sorry, I hit a snag on my end. Our front desk will follow up with you."
            return await run_in_threadpool(_reply, session, patient, conv, text)
        return await run_in_threadpool(_keyword_flow, session, gateway, pending, None)

    def finish() -> str | None:
        state.state = "idle"
        history_now = agent.trim_history([*history, *turn.working])
        save_state(session, state, agent_messages=history_now,
                   intents=add_intent(state, "agent"))  # fmt: skip
        session.commit()
        if host.visitor and turn.handoff:  # the turn ends at the handoff tool with no text of its own
            text = agent.VISITOR_HANDOFF_TEXT
        else:
            text = clean_copy(turn.text) or "All set. Text me any time if you need anything else."
        return _reply(session, patient, conv, text)

    return await run_in_threadpool(finish)


def _deterministic(session, gateway, patient, state, params, sid, body) -> tuple[bool, str | None]:
    """Compliance keywords, a waitlist claim, and a numbered pick from the keyword fallback."""
    conv = state.conversation_id
    token = _norm(body)
    ctx = state.context or {}
    opt = (params.get("OptOutType") or "").upper()

    # Twilio Advanced Opt-Out answers these itself, so our TwiML reply stays empty.
    if opt == "STOP" or token in STOP_WORDS:
        set_consent(session, patient, False, "sms_stop", conv)
        return True, None
    if opt in ("START", "HELP") or token in START_WORDS | HELP_WORDS:
        if opt == "START" or token in START_WORDS:
            set_consent(session, patient, True, "sms_start", conv)
        return True, None

    # The agent has no call tool, so asking for a call is routed here, not left to the model.
    if token == "CALL" or re.search(r"\b(call|phone|ring) me\b", body, re.I):
        state.context = {**ctx, "intents": add_intent(state, "call_me")}
        session.add(state)
        return True, _call_me(session, gateway, patient, state, sid)
    if ctx.get("pending_offer") and token in YES_WORDS:
        return True, _claim_offer(session, patient, state, sid)
    if state.state == "awaiting_choice" and token in {"1", "2", "3"}:
        return True, _choose_option(session, gateway, patient, state, sid, int(token))
    return False, None


def _keyword_flow(session, gateway, pending: dict, intent_hint: str | None) -> str | None:
    """The model-down fallback: reply codes and a keyword intent guess."""
    patient, state, sid, body = (
        pending["patient"],
        pending["state"],
        pending["sid"],
        pending["body"],
    )
    conv = state.conversation_id
    token = _norm(body)
    ctx = state.context or {}
    intent = {"C": "confirm", "CONFIRM": "confirm", "R": "reschedule", "X": "cancel",
              "CALL": "call_me"}.get(token)  # fmt: skip
    from_free_text = intent is None
    if token in YES_WORDS:
        intent = "confirm"
    if intent is None:
        intent = intent_hint or keyword_intent(body)
        emit(session, conv, "intent.classified", "agent-llm", "Intent read",
             {"intent": intent, "source": "keywords"})  # fmt: skip
    state.context = {**ctx, "intents": add_intent(state, intent)}
    session.add(state)

    if intent == "confirm":
        return _confirm(session, patient, state, sid)
    if intent == "cancel":
        return _cancel(session, gateway, patient, state, sid, ask_first=from_free_text)
    if intent == "reschedule":
        return _offer_options(session, patient, state)
    if intent == "call_me":
        return _call_me(session, gateway, patient, state, sid)
    return _reply(
        session, patient, conv,
        f"Lakeshore Family Health: sorry, I did not catch that. {HELP_TEXT}", "fallback",
    )  # fmt: skip


def safe_dispatch(session: Session, gateway, conversation_id: str) -> None:
    """Offer a freed slot to the waitlist after the patient's reply is decided. Nothing that
    goes wrong here may change that reply."""
    from app.twilio import waitlist_sms

    try:
        waitlist_sms.dispatch_offers(session, gateway, conversation_id)
    except Exception:
        log.exception("waitlist dispatch failed")
        session.rollback()


def _no_appointment(session, patient, conv) -> str | None:
    return _reply(
        session, patient, conv,
        "Lakeshore Family Health: I do not see an upcoming visit for you. Reply CALL and we will phone you.",  # noqa: E501
    )  # fmt: skip


def _confirm(session, patient, state, sid) -> str | None:
    conv = state.conversation_id
    appt = _current_appointment(session, state, patient)
    if not appt:
        return _no_appointment(session, patient, conv)

    # Confirm is not a core tool yet; it still goes through run_tool, idempotency and audit.
    # See LEDGER.md (core confirm-tool follow-up).
    def confirm() -> ToolResult:
        row = session.get(Appointment, appt["appointment_id"])
        if row.status == "booked":
            row.status = "confirmed"
            row.updated_at = utcnow()
            session.add(row)
            session.flush()
            emit(session, conv, "appointment.confirmed", "ehr", "Appointment confirmed",
                 {"appointment_id": row.id, "patient_id": patient.id, "slot_id": row.slot_id,
                  "display": appt["display"]})  # fmt: skip
        return ToolResult(
            200, {"ok": True, "status": row.status, "display": appt["display"]},
            "Appointment", str(row.id), "ehr",
        )  # fmt: skip

    status, result = call_tool(
        session, "confirm_appointment", conv,
        {"appointment_id": appt["appointment_id"]}, f"{sid}:confirm", confirm,
    )  # fmt: skip
    state.state = "idle"
    save_state(session, state, options=None)
    return _reply(
        session,
        patient,
        conv,
        f"Lakeshore Family Health: thank you, you are confirmed for {result['display']}.",
    )


def _cancel(session, gateway, patient, state, sid, ask_first: bool) -> str | None:
    conv = state.conversation_id
    appt = _current_appointment(session, state, patient)
    if not appt:
        return _no_appointment(session, patient, conv)
    if ask_first:  # a classifier guess should not cancel a visit on its own
        save_state(session, state, appointment_id=appt["appointment_id"])
        return _reply(
            session, patient, conv,
            f"Lakeshore Family Health: to cancel your visit on {appt['display']}, reply X. "
            "To pick a new time, reply R.",
        )  # fmt: skip
    request = {
        "appointment_id": appt["appointment_id"],
        "conversation_id": conv,
        "reason": "patient_sms",
    }
    status, result = call_tool(
        session, "cancel", conv, request, f"{sid}:cancel",
        lambda: scheduling.cancel(session, appt["appointment_id"], conv, "patient_sms"),
    )  # fmt: skip
    if status != 200:
        return _reply(
            session,
            patient,
            conv,
            f"Lakeshore Family Health: {result.get('message', 'sorry, that did not work.')}",
        )
    state.state = "idle"
    save_state(session, state, options=None, appointment_id=None)
    session.commit()
    reply = _reply(
        session, patient, conv,
        f"Lakeshore Family Health: your visit on {result['display']} is cancelled. "
        "Call us any time to book a new one.",
    )  # fmt: skip
    safe_dispatch(session, gateway, conv)
    return reply


def _offer_options(session, patient, state) -> str | None:
    conv = state.conversation_id
    appt = _current_appointment(session, state, patient)
    if not appt:
        return _no_appointment(session, patient, conv)
    slot, provider, clinic = slot_bundle(session, appt["slot_id"])
    day_after = (slot.local_date + timedelta(days=1)).isoformat()

    def search(provider_name: str | None) -> dict:
        request = {"visit_type": appt["visit_type"], "clinic": clinic.name,
                   "provider": provider_name, "after": day_after}  # fmt: skip
        return call_tool(
            session, "find_slots", conv, request, None,
            lambda: scheduling.find_slots(
                session, appt["visit_type"], clinic.name, provider_name, day_after, None, None, conv
            ),
        )[1]  # fmt: skip

    # Same doctor and clinic from the next day on; widen to any doctor if that is empty.
    found = search(provider.last_name)
    if not found.get("slots"):
        found = search(None)
    options = [
        {"slot_id": s["slot_id"], "display": s["display"]}
        for s in found.get("slots", [])
        if s["slot_id"] != appt["slot_id"]
    ][:3]
    if not options:
        return _reply(
            session, patient, conv,
            "Lakeshore Family Health: I could not find open times. Reply CALL and we will phone you.",  # noqa: E501
        )  # fmt: skip
    state.state = "awaiting_choice"
    save_state(session, state, appointment_id=appt["appointment_id"], options=options)
    lines = " ".join(f"{i}) {o['display']}." for i, o in enumerate(options, 1))
    return _reply(
        session,
        patient,
        conv,
        f"Lakeshore Family Health: reply with a number to move your visit. {lines}",
    )


def _choose_option(session, gateway, patient, state, sid, number: int) -> str | None:
    conv = state.conversation_id
    ctx = state.context or {}
    options = ctx.get("options", [])
    if number > len(options):
        return _reply(session, patient, conv, "Lakeshore Family Health: please reply with one of the numbers listed, or R for new times.")  # fmt: skip  # noqa: E501
    option, appointment_id = options[number - 1], ctx["appointment_id"]
    status, held = call_tool(
        session, "hold_slot", conv, {"slot_id": option["slot_id"], "conversation_id": conv},
        f"{sid}:hold", lambda: scheduling.hold_slot(session, option["slot_id"], conv),
    )  # fmt: skip
    if status == 200:
        request = {"appointment_id": appointment_id, "new_slot_id": option["slot_id"],
                   "conversation_id": conv}  # fmt: skip
        status, result = call_tool(
            session, "reschedule", conv, request, f"{sid}:reschedule",
            lambda: scheduling.reschedule(session, appointment_id, option["slot_id"], conv),
        )  # fmt: skip
    if status != 200:
        state.state = "idle"
        save_state(session, state, options=None)
        return _reply(session, patient, conv, "Lakeshore Family Health: sorry, that time was just taken and your original visit is unchanged. Reply R for new times.")  # fmt: skip  # noqa: E501
    state.state = "idle"
    save_state(session, state, options=None)
    session.commit()
    reply = _reply(
        session,
        patient,
        conv,
        f"Lakeshore Family Health: done. Your visit is now {result['display']}.",
    )
    safe_dispatch(session, gateway, conv)
    return reply


def _claim_offer(session, patient, state, sid) -> str | None:
    offer = (state.context or {})["pending_offer"]
    offer_conv = state.conversation_id  # the claim belongs to the claimant's own conversation
    request = {"waitlist_entry_id": offer["waitlist_entry_id"], "slot_id": offer["slot_id"],
               "conversation_id": offer_conv}  # fmt: skip
    status, result = call_tool(
        session, "claim_waitlist", offer_conv, request, f"{sid}:claim",
        lambda: waitlist.claim_offer(
            session, offer["waitlist_entry_id"], offer["slot_id"], offer_conv
        ),
    )  # fmt: skip
    state.state = "idle"
    save_state(session, state, pending_offer=None)
    if status == 200:
        text = f"Lakeshore Family Health: you are booked for {result['display']}."
        if result.get("cancelled_display"):
            text += f" Your visit on {result['cancelled_display']} was released."
        return _reply(session, patient, offer_conv, text, "waitlist_claimed")
    if result.get("error") == "opening_filled":
        return _reply(session, patient, offer_conv, waitlist.FILLED_MESSAGE, "waitlist_filled")
    return _reply(session, patient, offer_conv, f"Lakeshore Family Health: {result.get('message', 'sorry, that did not work.')}", "waitlist_error")  # fmt: skip  # noqa: E501


def _call_me(session, gateway, patient, state, sid) -> str | None:
    conv = state.conversation_id
    summary = "Patient asked for a call by text."
    call_tool(
        session, "handoff", conv,
        {"conversation_id": conv, "reason": "patient_requested_call", "summary": summary},
        f"{sid}:handoff",
        lambda: engagement.handoff(session, conv, "patient_requested_call", summary),
    )  # fmt: skip
    state.state = "idle"
    save_state(session, state, options=None)
    session.commit()
    if consent_allows(session, patient.id, "voice", conv):
        placed = voice.place_callback(session, gateway, patient, conv)
        if placed:
            return _reply(
                session, patient, conv,
                "Lakeshore Family Health: our AI assistant is calling you now. "
                "If you miss it, a team member will call you.",
            )  # fmt: skip
    return _reply(session, patient, conv, "Lakeshore Family Health: a team member will call you.")
