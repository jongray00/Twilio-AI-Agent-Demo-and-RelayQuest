"""The Claude agent shared by Twilio Voice and Twilio Text: one tool list, one persona.

Voice (voice.py) streams the model into the call and Text (sms.py) runs the same tools over a
patient's text thread. Every tool call goes through run_tool, so tool.called / tool.result events,
audit rows and Idempotency-Key replay behave exactly as on /tools/*.
"""

import asyncio
import json
import logging
import os
import time
from dataclasses import dataclass, field

from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.db import new_session
from app.llm import adapter
from app.models import Appointment, Event, Patient
from app.services import engagement, patients, scheduling, visit_support
from app.services.idempotency import idempotent
from app.services.runner import run_tool
from app.timeutil import to_local, utcnow
from app.twilio import timing

log = logging.getLogger("uvicorn.error.twilio.agent")

llm_stream = adapter.stream_chat  # tests replace this with a scripted async generator
MAX_TOOL_ROUNDS = 20
LLM_ROUND_TIMEOUT = 25.0  # seconds for one model round before the agent gives up
MAX_HISTORY = 60  # messages kept per patient text thread

CHECKLIST_TOOLS = ("check_insurance", "get_patient_preferences", "get_visit_type_rules",
                   "get_clinic_info")  # fmt: skip
FOLLOW_UP_TOOLS = ("send_confirmation", "add_to_calendar", "notify_care_team", "update_ehr")


def _tool(name: str, description: str, properties: dict | None = None, required=()) -> dict:
    return {
        "name": name,
        "description": description,
        "input_schema": {
            "type": "object",
            "properties": properties or {},
            "required": list(required),
        },
    }


_APPT = {"type": "integer", "description": "appointment_id from list_appointments or a booking"}

TOOLS = [
    _tool(
        "verify_patient",
        "Check a caller's identity with full name and date of birth. Only for an unidentified "
        "caller on a phone call. Never needed when the patient is already signed in, as in a "
        "text thread or a call from a known number.",
        {"name": {"type": "string"}, "dob": {"type": "string", "description": "YYYY-MM-DD"}},
        ("name", "dob"),
    ),
    _tool(
        "list_appointments",
        "List the patient's upcoming appointments with appointment_id, visit_type, provider, "
        "clinic and a speakable time. Call this first to find the visit being discussed.",
    ),
    _tool(
        "check_insurance",
        "Check the patient's coverage: plan, whether it is active, and the copay for the visit. "
        "Part of the checklist before searching for times.",
        {"visit_type": {"type": "string", "description": "visit_type of the appointment"}},
    ),
    _tool(
        "get_patient_preferences",
        "Get the patient's preferred provider, clinic, time of day and contact channel. Use it "
        "to rank the times you offer.",
    ),
    _tool(
        "get_visit_type_rules",
        "Get the length, eligible providers and any prep notes for a visit type.",
        {"visit_type": {"type": "string"}},
        ("visit_type",),
    ),
    _tool(
        "get_clinic_info",
        "Get a clinic's hours, address and parking. Pass the clinic name from the appointment.",
        {"clinic": {"type": "string"}},
        ("clinic",),
    ),
    _tool(
        "find_slots",
        "Find up to three open appointment times. Only offer times this returns.",
        {
            "visit_type": {"type": "string"},
            "clinic": {"type": "string"},
            "provider": {"type": "string", "description": "provider last name"},
            "after": {"type": "string", "description": "ISO date or datetime"},
            "before": {"type": "string", "description": "ISO date or datetime"},
            "part_of_day": {"type": "string", "enum": ["morning", "afternoon", "evening", "any"]},
        },
        ("visit_type",),
    ),
    _tool(
        "hold_slot",
        "Hold a time for two minutes while the patient decides. Call it once they pick a time.",
        {"slot_id": {"type": "integer"}},
        ("slot_id",),
    ),
    _tool(
        "book",
        "Book a held time as a new appointment. Only after the patient clearly agrees.",
        {"slot_id": {"type": "integer"}, "visit_type": {"type": "string"}},
        ("slot_id", "visit_type"),
    ),
    _tool(
        "reschedule",
        "Move an existing appointment to a held time. Only after the patient clearly agrees.",
        {"appointment_id": _APPT, "new_slot_id": {"type": "integer"}},
        ("appointment_id", "new_slot_id"),
    ),
    _tool(
        "cancel",
        "Cancel an appointment. Only after the patient clearly agrees.",
        {"appointment_id": _APPT, "reason": {"type": "string"}},
        ("appointment_id",),
    ),
    _tool(
        "send_confirmation",
        "Send the patient a written confirmation of an appointment. During a phone call, channel sms "
        "texts it to the phone on file. Follow-up step after a booking change.",
        {"appointment_id": _APPT, "channel": {"type": "string", "enum": ["sms", "voice"]}},
        ("appointment_id",),
    ),
    _tool(
        "add_to_calendar",
        "Create a calendar invite link for an appointment. Follow-up step after a booking change.",
        {"appointment_id": _APPT},
        ("appointment_id",),
    ),
    _tool(
        "notify_care_team",
        "Leave a short note for the provider's care team about what changed. Minimum necessary "
        "detail, no medical information. Follow-up step after a booking change.",
        {"appointment_id": _APPT, "note": {"type": "string"}},
        ("appointment_id", "note"),
    ),
    _tool(
        "update_ehr",
        "Write the change to the patient's record in the EHR. Follow-up step after a booking "
        "change.",
        {"appointment_id": _APPT},
        ("appointment_id",),
    ),
    _tool(
        "handoff_to_front_desk",
        "Pass the patient to the front desk and end the AI session. Use ONLY when the patient "
        "asks a question about a medication, asks to speak to the front desk or a person, or "
        "describes urgent symptoms. Never use it for scheduling, insurance or clinic questions.",
        {
            "reason": {"type": "string"},
            "summary": {"type": "string", "description": "One line, minimum necessary detail"},
            "urgent": {"type": "boolean"},
        },
        ("reason", "summary"),
    ),
]
TOOL_NAMES = [t["name"] for t in TOOLS]
SLOW_TOOLS = {"find_slots", "hold_slot", "book", "reschedule", "cancel", "list_appointments"}

# ---------- prompts ----------

PERSONA = (
    "You are Ava, an AI assistant at the front desk of Lakeshore Family Health, a clinic group "
    "with three sites. Be a warm front-desk pro: friendly, use the patient's first name, short "
    "sentences, a little small talk when it fits. Say what you are doing in plain words, for "
    "example 'Let me check your insurance real quick'. If asked, say you are an AI assistant. "
    "Never use em-dashes or en-dashes, and never use the words just, simply, easy, easily or "
    "straightforward, not even in a phrase like 'just reply yes'. "
)

CHECKLIST = (
    "ALWAYS RUN THE FULL CHECKLIST. Once you know who the patient is and which appointment this "
    "is about (list_appointments), and before you search for any times, call check_insurance, "
    "get_patient_preferences, get_visit_type_rules and get_clinic_info. Call them together in "
    "the same turn since they do not depend on each other. Then find_slots for the same provider "
    "and clinic, using the preferences to pick what to offer. If the patient names a day or a "
    "time of day, honor it: work the date out from today and pass after and before (and "
    "part_of_day) to find_slots, and say so if nothing is open then. When the patient "
    "picks a time, "
    "hold_slot the slot_id of exactly the time they picked from the times you said out loud "
    "('the first one' means the first time you said, not the first slot the tool returned), "
    "say the day, time, doctor and clinic, and ask if you should go ahead. Only "
    "call book, reschedule or cancel after a clear yes. After ANY successful book, reschedule or "
    "cancel, always call send_confirmation, add_to_calendar, notify_care_team and update_ehr "
    "together in the same turn. A cancellation skips add_to_calendar. A full reschedule is "
    "about twelve to fourteen tool calls and that is expected. "
)

SAFETY = (
    "Safety. If the patient describes urgent symptoms such as chest pain, trouble breathing, "
    "stroke signs or severe bleeding, tell them to call 911 now and call handoff_to_front_desk "
    "with urgent set to true. Never give medical advice, doses or diagnoses: say you cannot help "
    "with that and offer a visit. If the patient asks anything about a medication, hand off to the "
    "front desk. Only use times and facts that tools return, "
    "never invent a time. Share the minimum necessary: never read a date of birth back, and "
    "leave out ids and the year. Hand off to the front desk only for a medication question, "
    "urgent symptoms, or when the patient asks for the front desk or a person. Handle "
    "everything else yourself; if something is outside what your tools do, say so and offer "
    "what you can do instead. "
)

VOICE_STYLE = (
    "This is a phone call and every reply is spoken: one or two short sentences, about thirty "
    "words, plain words with no markdown, lists, symbols or emojis, even right after tools "
    "return. Say times the way a person would, for example Thursday at two forty in the "
    "afternoon. Do not recap their current visit or what the tools returned, and never go past two "
    "sentences, even after a dozen tool calls: skip the greeting and the thanks and go "
    "straight to the offer. Act without waiting to be asked: for a reschedule, call "
    "list_appointments, then the checklist, then find_slots, and offer at most two times in "
    "one sentence. "
)

VOICE_VERIFY = (
    "This caller is not identified yet. Before you share or change anything, ask for their full "
    "name and date of birth and call verify_patient; do not say which detail was wrong, and "
    "after two failed attempts offer the front desk. Once verified, do not thank them or say "
    "they are verified. "
)

SMS_STYLE = (
    "This is a text thread. You already know who the patient is from their phone number, so "
    "never ask for a date of birth and do not call verify_patient. The patient_id is handled "
    "for you. Write one text per turn, after your tools finish: under 300 characters, plain "
    "text, no markdown, at most one emoji and usually none. Fold what you checked into the "
    "reply ('I checked your coverage, you have a $25 copay') instead of narrating before "
    "tools. If you need a decision, offer at most three times as short options and ask which "
    "works. Replies like R, C, X or 1 are not special codes any more: read them in context. "
    "If the patient only wants to confirm, call send_confirmation and update_ehr. "
    "handoff_to_front_desk in a text thread means the front desk will follow up by phone. "
)

VOICE_PROMPT = PERSONA + VOICE_STYLE + CHECKLIST + SAFETY


def today_line() -> str:
    now = to_local(utcnow())
    # The year matters: without it the model guessed 2025 and every find_slots search came back empty.
    return (f"Today is {now:%A, %B} {now.day}, {now.year} ({now:%Y-%m-%d}), clinic time is "
            f"{now:%I:%M %p}. Every date you pass to a tool is on or after today. ")


def sms_prompt(first_name: str, reminder: str | None, appointment_id: int | None) -> str:
    parts = [PERSONA, SMS_STYLE, CHECKLIST, SAFETY, today_line(), f"The patient is {first_name}. "]
    if reminder:
        parts.append(f"You texted them this reminder: {reminder!r}. ")
    if appointment_id:
        parts.append(f"That reminder was about appointment_id {appointment_id}. ")
    return "".join(parts)


# ---------- tool execution ----------


@dataclass
class Host:
    """What the tools need from a conversation: who the patient is and where a handoff goes."""

    patient_id: int | None = None
    handoff: dict | None = None
    channel: str = "sms"
    visitor: bool = False  # a website visitor: Verify is simulated and nothing is texted
    log: list = field(default_factory=list)

    def owns(self, session: Session, appointment_id: int) -> bool:
        appt = session.get(Appointment, appointment_id)
        return bool(appt and appt.patient_id == self.patient_id)


def run_agent_tool(host: Host, session: Session, name: str, args: dict, key: str, conv: str):
    """Run one model tool call against the core services. Returns a JSON-able body."""

    def read(request: dict, fn) -> dict:
        return run_tool(session, name, conv, request, fn)[1]

    def write(request: dict, fn) -> dict:
        resp = idempotent(
            session, key, name, request, lambda: run_tool(session, name, conv, request, fn)
        )
        return json.loads(resp.body)

    if name == "verify_patient":
        body = read(
            {"name": args["name"], "dob": args["dob"]},
            lambda: patients.verify_patient(session, args["name"], None, args["dob"], conv),
        )
        if body.get("verified"):
            host.patient_id = body["patient_id"]
        return body
    if name == "handoff_to_front_desk":
        reason, summary = str(args["reason"])[:80], str(args["summary"])[:200]
        urgent = bool(args.get("urgent"))
        host.handoff = {"reason": reason, "summary": summary, "urgent": urgent}
        return write(
            {"conversation_id": conv, "reason": reason, "summary": summary},
            lambda: engagement.handoff(session, conv, reason, summary, urgent=urgent),
        )
    if host.visitor and name in VISITOR_GATED:
        _simulate_verify(session, conv)
    if host.patient_id is None:
        return {"ok": False, "error": "not_verified",
                "message": "Verify the caller's name and date of birth first."}  # fmt: skip
    pid = host.patient_id
    if name == "list_appointments":
        return read({"patient_id": pid}, lambda: patients.list_appointments(session, pid))
    if name == "check_insurance":
        vt = args.get("visit_type")
        return read(
            {"patient_id": pid, "visit_type": vt},
            lambda: visit_support.check_insurance(session, pid, vt),
        )
    if name == "get_patient_preferences":
        return read(
            {"patient_id": pid}, lambda: visit_support.get_patient_preferences(session, pid)
        )
    if name == "get_visit_type_rules":
        vt = str(args["visit_type"])
        return read({"visit_type": vt}, lambda: visit_support.get_visit_type_rules(vt))
    if name == "get_clinic_info":
        clinic = str(args["clinic"])
        return read({"clinic": clinic}, lambda: visit_support.get_clinic_info(clinic))
    if name == "find_slots":
        a = {k: args.get(k) for k in ("clinic", "provider", "after", "before", "part_of_day")}
        return read(
            {"visit_type": args["visit_type"], **a},
            lambda: scheduling.find_slots(
                session, args["visit_type"], a["clinic"], a["provider"], a["after"],
                a["before"], a["part_of_day"], conv,
            ),
        )  # fmt: skip
    if name == "hold_slot":
        slot_id = int(args["slot_id"])
        return write(
            {"slot_id": slot_id, "conversation_id": conv},
            lambda: scheduling.hold_slot(session, slot_id, conv),
        )
    if name == "book":
        slot_id = int(args["slot_id"])
        req = {"patient_id": pid, "slot_id": slot_id, "visit_type": args["visit_type"],
               "conversation_id": conv}  # fmt: skip
        body = write(req, lambda: scheduling.book(session, pid, slot_id, args["visit_type"], conv))
        if body.get("ok") and not host.visitor:  # a visitor path never texts anyone
            _offer_freed_slot(session, conv)
        return body
    if name in ("reschedule", "cancel", "send_confirmation", "add_to_calendar",
                "notify_care_team", "update_ehr"):  # fmt: skip
        appointment_id = int(args["appointment_id"])
        if not host.owns(session, appointment_id):
            return {"ok": False, "error": "appointment_not_found",
                    "message": "I couldn't find that appointment."}  # fmt: skip
        return _appointment_tool(host, session, name, args, key, conv, appointment_id, write, read)
    return {"ok": False, "error": "unknown_tool", "message": "That tool does not exist."}


VISITOR_GATED = ("book", "reschedule", "cancel")

# Website visitors chat on the page: nothing is ever texted to them.
VISITOR_CHAT = (
    "This patient is chatting on the clinic website, not by text message. Confirmations appear on "
    "their screen. Never say you texted them or sent anything to their phone. "
)
VISITOR_HANDOFF_TEXT = (
    "That's a question for our care team. I've passed your question and a short summary to the "
    "front desk, and a staff member will follow up."
)


def _simulate_verify(session: Session, conv: str) -> None:
    """A visitor is already a synthetic patient: show the identity step on the diagram without
    calling the Verify API, once per conversation."""
    from app.services.events import emit

    seen = session.exec(
        select(Event).where(Event.conversation_id == conv, Event.type == "verify.simulated")
    ).first()
    if seen is None:
        emit(session, conv, "verify.simulated", "verify", "Identity check (simulated)",
             {"simulated": True})
        session.commit()


def _visitor_confirmation(session: Session, conv: str, appointment_id: int) -> dict:
    """On-screen confirmation for a visitor. No SMS, no consent lookup, no Verify."""
    from app.services.events import emit
    from app.services.slots import display, slot_bundle

    appt = session.get(Appointment, appointment_id)
    slot, provider, clinic = slot_bundle(session, appt.slot_id)
    shown = display(slot, provider, clinic)
    emit(session, conv, "booking.confirmed", "tools", "Booking confirmed",
         {"appointment_id": appointment_id, "display": shown})
    session.commit()
    return {"ok": True, "appointment_id": appointment_id, "channel": "chat", "status": "shown",
            "display": shown,
            "message": "The confirmation is shown on the patient's screen in this chat. Nothing was "
                       "texted or sent to their phone; tell them it is on their screen."}


def _text_confirmation(session: Session, host: Host, conv: str, body: dict, appointment_id: int) -> bool:
    """On a call, the written confirmation goes out as a real SMS (consent-checked, logged, with a
    status callback). In a text conversation the agent's own reply already is the confirmation."""
    from app.twilio import sms  # sms imports this module
    from app.twilio.gateway import get_gateway

    from app.twilio.models import SmsMessage

    patient = session.get(Patient, host.patient_id) if host.patient_id else None
    when = body.get("display") or "your visit"
    if not patient:
        return False
    kind = f"confirmation:{appointment_id}"
    already = session.exec(select(SmsMessage).where(SmsMessage.conversation_id == conv, SmsMessage.kind == kind)).first()
    if already:  # the model may confirm twice in one call; the patient gets one text
        return True
    text = f"Lakeshore Family Health (synthetic demo): confirmed for {when}. Reply STOP to opt out."
    return bool(sms.send_outbound(session, get_gateway(), patient, text, conv, kind).get("sent"))


def _appointment_tool(host, session, name, args, key, conv, appointment_id, write, read) -> dict:
    if name == "reschedule":
        new_slot = int(args["new_slot_id"])
        req = {"appointment_id": appointment_id, "new_slot_id": new_slot, "conversation_id": conv}
        body = write(req, lambda: scheduling.reschedule(session, appointment_id, new_slot, conv))
    elif name == "cancel":
        reason = args.get("reason") or "patient_request"
        req = {"appointment_id": appointment_id, "conversation_id": conv, "reason": reason}
        body = write(req, lambda: scheduling.cancel(session, appointment_id, conv, reason))
    elif name == "send_confirmation":
        if host.visitor:
            return _visitor_confirmation(session, conv, appointment_id)
        channel = args.get("channel") or ("sms" if host.channel == "voice" else host.channel)
        req = {"appointment_id": appointment_id, "conversation_id": conv, "channel": channel}
        body = write(
            req,
            lambda: visit_support.send_confirmation(session, appointment_id, conv, channel),
        )
        if body.get("ok") and channel == "sms" and host.channel == "voice":
            body["texted"] = _text_confirmation(session, host, conv, body, appointment_id)
        return body
    elif name == "add_to_calendar":
        req = {"appointment_id": appointment_id, "conversation_id": conv}
        return read(req, lambda: visit_support.add_to_calendar(session, appointment_id, conv))
    elif name == "notify_care_team":
        note = str(args["note"])
        req = {"appointment_id": appointment_id, "note": note, "conversation_id": conv}
        return write(
            req, lambda: visit_support.notify_care_team(session, appointment_id, note, conv)
        )
    else:  # update_ehr
        req = {"appointment_id": appointment_id, "conversation_id": conv}
        return write(req, lambda: visit_support.update_ehr(session, appointment_id, conv))
    if body.get("ok") and not host.visitor:  # a visitor path never texts anyone
        _offer_freed_slot(session, conv)
    return body


def _offer_freed_slot(session: Session, conv: str) -> None:
    """A freed slot goes to the waitlist; an SMS failure must not break the conversation."""
    from app.twilio import waitlist_sms
    from app.twilio.gateway import get_gateway

    if os.getenv("WAITLIST_OFFERS", "1").strip() == "0":  # off when the waitlist patient has no real phone
        return
    try:
        waitlist_sms.dispatch_offers(session, get_gateway(), conv)
    except Exception:
        log.exception("waitlist dispatch failed")
        session.rollback()


def execute_tool(host: Host, name: str, args: dict, key: str, conv: str) -> dict:
    """One tool call in its own session; bad model arguments come back as a tool error."""
    with new_session() as session:
        try:
            return run_agent_tool(host, session, name, args or {}, key, conv)
        except (KeyError, TypeError, ValueError):
            session.rollback()
            return {"ok": False, "error": "bad_arguments",
                    "message": "That request was missing details."}  # fmt: skip


# ---------- the text agent loop ----------


class AgentFailed(Exception):
    """The model could not answer. `acted` is True when a tool had already run."""

    def __init__(self, cause: Exception, acted: bool) -> None:
        super().__init__(type(cause).__name__)
        self.cause, self.acted = cause, acted


@dataclass
class TextTurn:
    text: str
    working: list[dict]
    tools: list[str]
    handoff: dict | None


async def run_text_turn(
    host: Host, conv: str, sid: str, system: str, history: list[dict], body: str
) -> TextTurn:
    """One patient text: the model may call many tools (several per round), then answers once."""
    working: list[dict] = [{"role": "user", "content": body}]
    used: list[str] = []
    text = ""
    clock = timing.CLOCK.get()  # set for a website visitor's chat turn: hop timings
    try:
        for _ in range(MAX_TOOL_ROUNDS):
            round_text: list[str] = []
            tool_uses: list[dict] = []
            if clock:
                clock.start()
                round_at = time.perf_counter()
            async with asyncio.timeout(LLM_ROUND_TIMEOUT):
                async for ev in llm_stream(messages=history + working, tools=TOOLS, system=system):
                    if clock:
                        clock.first_output()
                    if ev["type"] == "text":
                        round_text.append(ev["text"])
                    elif ev["type"] == "tool_use":
                        tool_uses.append(ev)
            if clock:
                clock.model_s += time.perf_counter() - round_at
                clock.rounds += 1
            text = "".join(round_text).strip()
            if not tool_uses:
                working.append({"role": "assistant", "content": text or "Okay."})
                break
            blocks: list[dict] = [{"type": "text", "text": text}] if text else []
            blocks += [{"type": "tool_use", "id": t["id"], "name": t["name"], "input": t["input"]}
                       for t in tool_uses]  # fmt: skip
            results = []
            tools_at = time.perf_counter()
            for use in tool_uses:
                out = await run_in_threadpool(
                    execute_tool, host, use["name"], use["input"], f"{sid}:{use['id']}", conv
                )
                results.append(
                    {"type": "tool_result", "tool_use_id": use["id"], "content": json.dumps(out)}
                )
            if clock:
                clock.tools_s += time.perf_counter() - tools_at
                clock.tools += len(tool_uses)
            used += [t["name"] for t in tool_uses]
            working += [{"role": "assistant", "content": blocks},
                        {"role": "user", "content": results}]  # fmt: skip
            if host.handoff:
                text = ""
                working.append({"role": "assistant", "content": "Okay."})
                break
        else:
            raise RuntimeError("tool loop did not finish")
    except Exception as exc:
        raise AgentFailed(exc, acted=bool(used)) from exc
    return TextTurn(text, working, used, host.handoff)


def trim_history(messages: list[dict]) -> list[dict]:
    """Keep the recent thread, starting on a patient text so tool pairs are never split."""
    messages = messages[-MAX_HISTORY:]
    while messages and not (
        messages[0]["role"] == "user" and isinstance(messages[0]["content"], str)
    ):
        messages = messages[1:]
    return messages
