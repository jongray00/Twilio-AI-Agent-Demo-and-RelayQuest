"""AI voice agent on Conversation Relay.

Twilio does speech-to-text and text-to-speech; this module only exchanges text with it over
the /twilio/relay WebSocket. Tokens from the LLM stream are forwarded as `text` messages
(last=false) and the turn is closed with an empty `last=true` token. Tools map to core
services and run through run_tool, so every call lands in the event log.
"""

import asyncio
import json
import logging
import time
from datetime import timedelta

from fastapi import WebSocket
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool
from starlette.websockets import WebSocketDisconnect
from twilio.twiml.voice_response import Connect, Dial, VoiceResponse

from app.catalog import normalize_phone
from app.db import new_session
from app.llm import adapter
from app.models import Patient
from app.services import engagement, patients
from app.services.events import emit
from app.services.runner import run_tool
from app.services.slots import slot_bundle
from app.timeutil import utcnow
from app.twilio import agent, config, sms
from app.twilio.models import SmsConversation, VoiceTurn

log = logging.getLogger("uvicorn.error.twilio.voice")

llm_stream = adapter.stream_chat  # tests replace this with a scripted async generator
MAX_CALL_SECONDS = 15 * 60
MAX_TOOL_ROUNDS = agent.MAX_TOOL_ROUNDS
LLM_ROUND_TIMEOUT = 25.0  # seconds for one model round before the agent gives up
FILLER = "One moment. "
APOLOGY = "Sorry, I am having trouble right now. Let me connect you with our front desk."
SMS_CONTEXT_WINDOW = timedelta(hours=24)

INBOUND_GREETING = (
    "Thanks for calling Lakeshore Family Health. This is Ava, an AI assistant. "
    "This call may be recorded. How can I help?"
)
OUTBOUND_GREETING = (
    "Hi, this is Ava, an AI assistant from Lakeshore Family Health, calling about your text "
    "message. This call may be recorded. How can I help?"
)

SYSTEM_PROMPT = agent.VOICE_PROMPT
TOOLS = agent.TOOLS
SLOW_TOOLS = agent.SLOW_TOOLS
INTENT_PHRASES = {
    "reschedule": "asked to reschedule their visit",
    "cancel": "asked about cancelling",
    "confirm": "confirmed their visit",
    "call_me": "asked for a phone call",
}


# ---------- signed-in caller ----------


# Ava speaks with a female ElevenLabs voice ("Rachel"), the example voice in Twilio's ConversationRelay voice docs.
AVA_VOICE = "21m00Tcm4TlvDq8ikWAM"

def patient_by_phone(session: Session, phone: str) -> Patient | None:
    """The number identifies the patient, the same rule the text thread uses."""
    return session.exec(select(Patient).where(Patient.phone == normalize_phone(phone))).first()


def signed_in_greeting(
    patient: Patient, appts: list[dict], session: Session, direction: str
) -> str:
    outbound = direction.startswith("outbound")
    intro = f"Hi {patient.first_name}, this is Ava, an AI assistant at Lakeshore Family Health"
    intro += ", calling about your text message. " if outbound else ". "
    intro += "This call may be recorded. "
    if not appts:
        return intro + "How can I help?"
    slot, provider, _clinic = slot_bundle(session, appts[0]["slot_id"])
    ask = (
        "Is that the visit you'd like to talk about?"
        if outbound
        else ("Is that what you're calling about?")
    )
    return (
        f"{intro}I see you're set for {sms.visit_when(slot)} with Dr. {provider.last_name}. {ask}"
    )


def signed_in_context(patient: Patient, appts: list[dict]) -> str:
    """System prompt line for a caller the server already identified. Never asks for a DOB."""
    visits = "; ".join(
        f"{a['display']} (appointment_id {a['appointment_id']}, visit_type {a['visit_type']})"
        for a in appts
    )
    return (
        f"The caller is signed in as {patient.first_name}: the server identified them, so never "
        "ask for a name or date of birth and do not call verify_patient. Their upcoming visits: "
        f"{visits or 'none'}. Use these ids with the tools. "
    )


def sign_in(
    session: Session, patient: Patient, conversation_id: str, direction: str
) -> tuple[str, str]:
    """Identify the caller before the first word: emit caller.identified, read the record through
    the audited tool path (like the text reminder lookup), and return (greeting, context_line)."""
    emit(session, conversation_id, "caller.identified", "voice-agent", "Caller signed in",
         {"patient_id": patient.id})  # fmt: skip
    session.commit()
    appts = sms.reminder_lookup(session, patient.id, conversation_id)
    return (
        signed_in_greeting(patient, appts, session, direction),
        signed_in_context(patient, appts),
    )


# ---------- TwiML ----------


def relay_twiml(
    conversation_id: str, caller: str, greeting: str, direction: str, patient_id: int | None = None
) -> str:
    connect = Connect(action=config.public_url("/twilio/voice/after-relay"))
    relay = connect.conversation_relay(
        url=config.public_ws_url("/twilio/relay"),
        welcome_greeting=greeting,
        interruptible="any",
        dtmf_detection=True,
        language="en-US",
        tts_provider="ElevenLabs",
        voice=AVA_VOICE,
    )
    relay.parameter(name="conversation_id", value=conversation_id)
    relay.parameter(name="caller", value=caller)
    relay.parameter(name="direction", value=direction)
    if patient_id is not None:
        relay.parameter(name="patient_id", value=str(patient_id))
    response = VoiceResponse()
    response.append(connect)
    return str(response)


def staff_dial(whisper_url: str | None = None, **dial_kwargs) -> Dial | None:
    """Who answers a handoff: the staff browser softphone when FRONT_DESK_CLIENT is set,
    else FRONT_DESK_PHONE, else nobody (None). whisper_url runs on the staff leg first."""
    client, phone = config.front_desk_client_env(), config.front_desk_phone()
    if client:
        dial = Dial(**dial_kwargs)
        dial.client(client, url=whisper_url)
        return dial
    if phone and whisper_url:
        dial = Dial(**dial_kwargs)
        dial.number(phone, url=whisper_url)
        return dial
    return Dial(phone, **dial_kwargs) if phone else None


def after_relay_twiml(handoff_data: str | None) -> str:
    response = VoiceResponse()
    if not handoff_data:
        response.hangup()
        return str(response)
    try:
        data = json.loads(handoff_data)
    except ValueError:
        data = {}
    dial = staff_dial()
    urgent = bool(data.get("urgent"))
    prefix = "If this is an emergency, hang up and call 911. " if urgent else ""
    if dial:
        response.say(prefix + "Connecting you with our front desk now.")
        response.append(dial)
    else:
        response.say(prefix + "Our front desk is not available right now. Please call back soon.")
        response.hangup()
    return str(response)


def recent_sms_conversation(session: Session, phone: str) -> SmsConversation | None:
    patient = session.exec(select(Patient).where(Patient.phone == normalize_phone(phone))).first()
    if not patient:
        return None
    state = session.exec(
        select(SmsConversation).where(SmsConversation.patient_id == patient.id)
    ).first()
    if state and utcnow() - state.updated_at <= SMS_CONTEXT_WINDOW:
        return state
    return None


def place_callback(session: Session, gateway, patient: Patient, conversation_id: str) -> str | None:
    """Start an outbound AI call to the patient. Returns the call SID, or None if it failed."""
    try:
        result = gateway.create_call(
            patient.phone,
            config.public_url(f"/twilio/voice/outbound?conversation_id={conversation_id}"),
            None,
            600,
        )
    except Exception as exc:
        log.warning("outbound call failed: %s", exc)
        return None
    emit(session, conversation_id, "call.outbound", "voice-agent", "Outbound call placed",
         {"call_sid": result["sid"], "patient_id": patient.id})  # fmt: skip
    session.commit()
    return result["sid"]


def start_recording(gateway, call_sid: str) -> None:
    try:
        gateway.start_recording(call_sid, config.public_url("/twilio/voice/recording-status"))
    except Exception as exc:  # a failed recording must not drop the call
        log.warning("start recording failed for %s: %s", call_sid, exc)


# ---------- WebSocket session ----------


def sms_summary(session: Session, caller_phone: str) -> str | None:
    """One line of this caller's own recent text thread. Scoped by the caller's patient id."""
    patient = session.exec(
        select(Patient).where(Patient.phone == normalize_phone(caller_phone))
    ).first()
    if not patient:
        return None
    state = session.exec(
        select(SmsConversation).where(SmsConversation.patient_id == patient.id)
    ).first()
    if not state or utcnow() - state.updated_at > SMS_CONTEXT_WINDOW:
        return None
    phrases = [
        INTENT_PHRASES[i] for i in (state.context or {}).get("intents", []) if i in INTENT_PHRASES
    ]
    if not phrases:
        return None
    return "By text earlier, the patient " + ", then ".join(dict.fromkeys(phrases)) + "."


def _sync_emit(conversation_id: str | None, type: str, label: str, payload: dict) -> None:
    with new_session() as session:
        emit(session, conversation_id, type, "voice-agent", label, payload)
        session.commit()


class VoiceSession:
    def __init__(self, websocket: WebSocket) -> None:
        self.ws = websocket
        self.history: list[dict] = []
        self.turn = 0
        self.patient_id: int | None = None
        self.conversation_id = "call-unknown"
        self.call_sid: str | None = None
        self.base_system = SYSTEM_PROMPT + agent.today_line()
        self.system = self.base_system + agent.VOICE_VERIFY
        self.signed_in = False
        self.handoff: dict | None = None
        self.task: asyncio.Task | None = None
        self.started = time.monotonic()
        self.ended = False
        self.callers: dict[int, str] = {}
        self.committed = 0
        self.closed = 0

    async def send(self, message: dict) -> None:
        await self.ws.send_text(json.dumps(message))

    async def emit(self, type: str, label: str, payload: dict) -> None:
        await run_in_threadpool(_sync_emit, self.conversation_id, type, label, payload)

    # --- inbound messages ---

    async def run(self) -> None:
        close_code: int | None = None
        try:
            while not self.ended:
                message = json.loads(await self.ws.receive_text())
                log.info("relay message type=%s turn=%s", message.get("type"), self.turn)
                try:
                    await self.dispatch(message)
                except WebSocketDisconnect:
                    raise
                except Exception as exc:  # one bad message must not end the call silently
                    log.exception("relay message failed type=%s", message.get("type"))
                    await self.emit("call.error", "Relay message failed",
                                    {"type": message.get("type"), "error": type(exc).__name__})  # fmt: skip  # noqa: E501  # noqa: E501
        except WebSocketDisconnect as exc:
            close_code = exc.code
        finally:
            seconds = round(time.monotonic() - self.started)
            log.info("relay closed code=%s turns=%s seconds=%s ended_by_agent=%s",
                     close_code, self.turn, seconds, self.ended)  # fmt: skip
            if self.task and not self.task.done():
                self.task.cancel()
                await asyncio.gather(self.task, return_exceptions=True)
            await self.emit("call.ended", "Call ended", {"call_sid": self.call_sid,
                            "turns": self.turn, "seconds": seconds,
                            "close_code": close_code})  # fmt: skip

    async def dispatch(self, message: dict) -> None:
        kind = message.get("type")
        if kind == "setup":
            await self.on_setup(message)
        elif kind == "prompt":
            if message.get("last", True) and (message.get("voicePrompt") or "").strip():
                await self.on_prompt(message["voicePrompt"].strip())
        elif kind == "interrupt":
            await self.on_interrupt(message)
        elif kind == "dtmf":
            if message.get("digit") == "0":
                self.handoff = {
                    "reason": "caller_pressed_0",
                    "summary": "Caller asked for a person.",
                    "urgent": False,
                }
                await self.finish_with_handoff()
        elif kind == "error":
            await self.emit("call.error", "Conversation Relay error", {"description": str(message.get("description"))[:200]})  # fmt: skip  # noqa: E501

    def set_signed_in(
        self, patient_id: int, context_line: str, sms_line: str | None = None
    ) -> None:
        """The server knows who is on the line: the agent never verifies."""
        self.patient_id, self.signed_in = patient_id, True
        self.system = self.base_system + context_line
        if sms_line:
            self.system += f" Context from earlier: {sms_line} Use it to be helpful. "

    async def on_setup(self, message: dict) -> None:
        params = message.get("customParameters") or {}
        self.call_sid = message.get("callSid")
        self.conversation_id = params.get("conversation_id") or f"call-{self.call_sid}"
        direction = params.get("direction", "inbound")
        patient_id = (
            int(params["patient_id"]) if str(params.get("patient_id", "")).isdigit() else None
        )
        context_line, signed_line = await run_in_threadpool(
            self._load_context, params.get("caller", ""), patient_id
        )
        if signed_line:
            self.set_signed_in(patient_id, signed_line, context_line)
        elif context_line:
            self.system += (
                f" Context from earlier: {context_line} Use it to be helpful, but do not reveal "
                "any appointment details until the caller is verified."
            )
        greeting = OUTBOUND_GREETING if direction.startswith("outbound") else INBOUND_GREETING
        await self.emit("call.started", "Call started", {"call_sid": self.call_sid,
                        "direction": direction, "greeting": greeting,
                        "sms_context": bool(context_line)})  # fmt: skip

    def _load_context(self, caller: str, patient_id: int | None) -> tuple[str | None, str | None]:
        """The text-thread summary, and the signed-in line when the server named the patient.
        The record read here is a plain service read; the audited one happened in sign_in."""
        with new_session() as session:
            line = sms_summary(session, caller)
            signed = None
            patient = session.get(Patient, patient_id) if patient_id else None
            if patient:
                appts = patients.list_appointments(session, patient.id).body.get("appointments", [])
                signed = signed_in_context(patient, appts)
            session.commit()
            return line, signed

    async def on_prompt(self, text: str) -> None:
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        if time.monotonic() - self.started > MAX_CALL_SECONDS:
            await self.send({"type": "end"})
            self.ended = True
            return
        self.turn += 1
        self.callers[self.turn] = text
        self.task = asyncio.create_task(self.run_turn(self.turn, text, time.perf_counter()))

    async def on_interrupt(self, message: dict) -> None:
        spoken = (message.get("utteranceUntilInterrupt") or "").strip()
        if self.task and not self.task.done() and self.committed != self.turn:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            if spoken:
                self.history.append({"role": "assistant", "content": spoken})
        else:
            if self.task:  # let the turn finish recording before its history is trimmed
                await asyncio.gather(self.task, return_exceptions=True)
            self._trim_last_assistant(spoken)
        await run_in_threadpool(self._mark_interrupted, self.turn, spoken)
        await self.emit("voice.interrupt", "Caller interrupted", {"turn": self.turn,
                        "spoken_chars": len(spoken)})  # fmt: skip

    def _mark_interrupted(self, turn: int, spoken: str) -> None:
        """The transcript should show what the caller heard, not what was generated."""
        with new_session() as session:
            row = session.exec(
                select(VoiceTurn).where(
                    VoiceTurn.conversation_id == self.conversation_id, VoiceTurn.turn == turn
                )
            ).first()
            if row:
                row.agent_text, row.interrupted = spoken, True
            else:  # cancelled before the turn was recorded
                row = VoiceTurn(
                    conversation_id=self.conversation_id, call_sid=self.call_sid, turn=turn,
                    caller_text=self.callers.get(turn, ""), agent_text=spoken, latency_ms=0,
                    gen_ms=0, interrupted=True,
                )  # fmt: skip
            session.add(row)
            session.commit()

    def _trim_last_assistant(self, spoken: str) -> None:
        """Keep only what the caller actually heard of the last answer."""
        for i in range(len(self.history) - 1, -1, -1):
            msg = self.history[i]
            if msg["role"] != "assistant":
                continue
            if isinstance(msg["content"], str):
                if spoken:
                    msg["content"] = spoken
                else:
                    del self.history[i]
            return

    # --- one agent turn ---

    async def run_turn(self, turn: int, text: str, t_prompt: float) -> None:
        """Wrapper that guarantees the caller is never left in silence if the turn crashes."""
        try:
            await self._run_turn(turn, text, t_prompt)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.exception("voice turn crashed turn=%s", turn)
            if self.closed != turn and not self.ended:
                self.handoff = {"reason": "agent_error", "summary": "Voice agent error.",
                                "urgent": False}  # fmt: skip
                await self.send({"type": "text", "token": APOLOGY, "last": False})
                await self.send({"type": "text", "token": "", "last": True})
                self.closed = turn
                try:
                    await run_in_threadpool(self._record_failure, exc, "agent_error")
                finally:
                    await self.finish_with_handoff()

    async def _run_turn(self, turn: int, text: str, t_prompt: float) -> None:
        working: list[dict] = [{"role": "user", "content": text}]
        spoken_parts: list[str] = []
        used_tools: list[str] = []
        first_token_at: float | None = None
        last_token_at = t_prompt

        async def say(token: str) -> None:
            nonlocal first_token_at, last_token_at
            if not token:
                return
            if first_token_at is None:
                first_token_at = time.perf_counter()
            last_token_at = time.perf_counter()
            spoken_parts.append(token)
            await self.send({"type": "text", "token": token, "last": False, "interruptible": True})

        try:
            for _ in range(MAX_TOOL_ROUNDS):
                if spoken_parts and not spoken_parts[-1].endswith((" ", "\n")):
                    await say(" ")  # a new stream after a tool call: keep the sentences apart
                round_text: list[str] = []
                tool_uses: list[dict] = []
                async with asyncio.timeout(LLM_ROUND_TIMEOUT):
                    async for ev in llm_stream(
                        messages=self.history + working, tools=TOOLS, system=self.system
                    ):
                        if ev["type"] == "text":
                            round_text.append(ev["text"])
                            await say(ev["text"])
                        elif ev["type"] == "tool_use":
                            tool_uses.append(ev)
                log.info("turn %s round done tools=%s chars=%s", turn,
                         [t["name"] for t in tool_uses], len("".join(round_text)))  # fmt: skip
                if not tool_uses:
                    working.append({"role": "assistant", "content": "".join(round_text) or "Okay."})
                    break
                if not spoken_parts and any(t["name"] in SLOW_TOOLS for t in tool_uses):
                    round_text.insert(0, FILLER)
                    await say(FILLER)
                blocks: list[dict] = []
                if round_text:
                    blocks.append({"type": "text", "text": "".join(round_text)})
                blocks += [
                    {"type": "tool_use", "id": t["id"], "name": t["name"], "input": t["input"]}
                    for t in tool_uses
                ]
                results = await asyncio.shield(self.run_tools(turn, tool_uses))
                log.info("turn %s tools finished", turn)
                used_tools += [t["name"] for t in tool_uses]
                working.append({"role": "assistant", "content": blocks})
                working.append({"role": "user", "content": results})
                if self.handoff:
                    break
            else:
                await say("Let me get our front desk to help you.")
                self.handoff = self.handoff or {
                    "reason": "tool_loop", "summary": "Agent could not finish the request.", "urgent": False,  # noqa: E501
                }  # fmt: skip
        except asyncio.CancelledError:
            # Keep complete tool_use/tool_result pairs; on_interrupt adds what was spoken instead
            # of any text answer that was still being delivered.
            if working[-1]["role"] == "assistant" and isinstance(working[-1]["content"], str):
                working.pop()
            self.history.extend(working)
            raise
        except Exception as exc:
            log.exception("voice turn failed")
            reason = "llm_timeout" if isinstance(exc, TimeoutError) else "agent_error"
            await say(APOLOGY)
            self.handoff = {"reason": reason, "summary": "Voice agent error.", "urgent": False}
            await run_in_threadpool(self._record_failure, exc, reason)
            working = [working[0], {"role": "assistant", "content": "".join(spoken_parts)}]

        if self.handoff and not spoken_parts:  # the model went straight to the tool
            await say(self._handoff_line())
        self.history.extend(working)
        self.committed = turn  # from here an interrupt trims history instead of cancelling
        await self.send({"type": "text", "token": "", "last": True})
        self.closed = turn
        agent_text = "".join(spoken_parts)
        latency_ms = round(((first_token_at or time.perf_counter()) - t_prompt) * 1000, 1)
        gen_ms = round((last_token_at - (first_token_at or last_token_at)) * 1000, 1)
        await run_in_threadpool(
            self._record_turn, turn, text, agent_text, latency_ms, gen_ms, used_tools
        )
        if self.handoff:
            await self.finish_with_handoff()

    def _handoff_line(self) -> str:
        line = "I'm connecting you with our front desk now."
        if (self.handoff or {}).get("urgent"):
            return "If this is an emergency, please hang up and call 911. " + line
        return line

    def _record_failure(self, exc: Exception, reason: str) -> None:
        """voice.error plus a core handoff record, so the front desk sees why the call moved."""
        with new_session() as session:
            emit(session, self.conversation_id, "voice.error", "voice-agent", "Voice agent error",
                 {"reason": reason, "error": type(exc).__name__,
                  "status_code": getattr(exc, "status_code", None)})  # fmt: skip
            session.commit()
            try:
                run_tool(
                    session, "handoff", self.conversation_id,
                    {"conversation_id": self.conversation_id, "reason": reason,
                     "summary": "Voice agent unavailable; caller sent to front desk."},
                    lambda: engagement.handoff(
                        session, self.conversation_id, reason,
                        "Voice agent unavailable; caller sent to front desk."
                    ),
                )  # fmt: skip
            except Exception:
                log.exception("handoff record failed")
                session.rollback()

    def _record_turn(self, turn, caller_text, agent_text, latency_ms, gen_ms, tools) -> None:
        with new_session() as session:
            session.add(
                VoiceTurn(
                    conversation_id=self.conversation_id, call_sid=self.call_sid, turn=turn,
                    caller_text=caller_text, agent_text=agent_text,
                    latency_ms=latency_ms, gen_ms=gen_ms,
                )
            )  # fmt: skip
            emit(session, self.conversation_id, "voice.turn", "voice-agent", "Voice turn",
                 {"turn": turn, "latency_ms": latency_ms, "gen_ms": gen_ms, "tools": tools})  # fmt: skip  # noqa: E501
            session.commit()

    async def finish_with_handoff(self) -> None:
        data = {**(self.handoff or {}), "conversation_id": self.conversation_id}
        await self.send({"type": "end", "handoffData": json.dumps(data)})
        self.ended = True

    # --- tools ---

    async def run_tools(self, turn: int, tool_uses: list[dict]) -> list[dict]:
        out = []
        for use in tool_uses:
            body = await run_in_threadpool(self.execute_tool, turn, use)
            out.append(
                {"type": "tool_result", "tool_use_id": use["id"], "content": json.dumps(body)}
            )
        return out

    def execute_tool(self, turn: int, use: dict) -> dict:
        name, args = use["name"], use.get("input") or {}
        key = f"{self.call_sid or self.conversation_id}:{turn}:{use['id']}"
        conv = self.conversation_id
        with new_session() as session:
            try:
                return self._tool(session, name, args, key, conv)
            except (KeyError, TypeError, ValueError):
                session.rollback()
                return {
                    "ok": False,
                    "error": "bad_arguments",
                    "message": "That request was missing details.",
                }

    def _tool(self, session: Session, name: str, args: dict, key: str, conv: str) -> dict:
        if self.signed_in and name == "verify_patient":  # the patient comes only from the server
            return {"ok": False, "error": "already_signed_in",
                    "message": "Already signed in; no verification needed."}  # fmt: skip
        host = agent.Host(patient_id=self.patient_id, handoff=self.handoff, channel="sms")
        try:
            return agent.run_agent_tool(host, session, name, args, key, conv)
        finally:
            self.patient_id, self.handoff = host.patient_id, host.handoff


async def run_relay(websocket: WebSocket) -> None:
    await websocket.accept()
    await VoiceSession(websocket).run()
