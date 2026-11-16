import json
from xml.etree import ElementTree

import pytest
from sqlmodel import select
from starlette.websockets import WebSocketDisconnect

from app.models import Appointment, Event
from app.twilio import voice
from app.twilio.models import SmsConversation, VoiceTurn
from tests.twilio.conftest import MARIA, load_fixture, phone_of
from tests.twilio.test_sms import event_types, inbound, reply_text

CALL = "CA" + "0" * 32


def script(*rounds):
    """A fake LLM: each call to the stream plays the next scripted round."""
    queue = list(rounds)
    seen: list[list[dict]] = []

    async def fake(messages, tools=None, system=None, **_):
        seen.append(json.loads(json.dumps(messages)))
        seen_system.append(system)
        step = queue.pop(0)
        for item in step(messages) if callable(step) else step:
            yield item
        yield {"type": "done", "stop_reason": "end_turn"}

    seen_system: list[str] = []
    fake.seen, fake.systems = seen, seen_system
    return fake


def text(*parts):
    return [{"type": "text", "text": p} for p in parts]


def use(tool, **args):
    return {"type": "tool_use", "id": f"toolu_{tool}", "name": tool, "input": args}


def last_result(messages) -> dict:
    return json.loads(messages[-1]["content"][0]["content"])


def setup_msg(conv=None):
    msg = load_fixture("relay_setup.json")
    msg.pop("_source"), msg.pop("_note")
    if conv:
        msg["customParameters"]["conversation_id"] = conv
    return msg


def receive_turn(ws):
    """Read messages until the turn closes with last=true."""
    out = []
    while True:
        m = json.loads(ws.receive_text())
        out.append(m)
        if m["type"] == "end" or (m["type"] == "text" and m["last"]):
            return out


def prompt(ws, words, then_end=False):
    ws.send_text(
        json.dumps({"type": "prompt", "voicePrompt": words, "lang": "en-US", "last": True})
    )
    out = receive_turn(ws)
    if then_end:  # the end message follows the closing token
        out.append(json.loads(ws.receive_text()))
    return out


def event_pairs(session, conv):
    rows = session.exec(select(Event).where(Event.conversation_id == conv).order_by(Event.id)).all()
    return [(e.type, e.label) for e in rows]


# ---------- TwiML ----------


def test_inbound_twiml_has_relay_attributes_and_parameters(tclient, session, gw):
    r = tclient.post(
        "/twilio/voice/inbound", data={"CallSid": CALL, "From": phone_of(session, MARIA)}
    )
    assert r.status_code == 200
    root = ElementTree.fromstring(r.text)
    connect = root.find("Connect")
    assert connect.get("action") == "https://demo.example.test/twilio/voice/after-relay"
    relay = connect.find("ConversationRelay")
    assert relay.get("url") == "wss://demo.example.test/twilio/relay"
    assert relay.get("interruptible") == "any"
    assert "Ava, an AI assistant" in relay.get("welcomeGreeting")
    assert "may be recorded" in relay.get("welcomeGreeting")
    params = {p.get("name"): p.get("value") for p in relay.findall("Parameter")}
    assert params["conversation_id"] == f"call-{CALL}"
    assert params["caller"] == phone_of(session, MARIA)
    assert gw.recordings == [CALL]  # recording started through the gateway


def test_inbound_known_number_is_signed_in(tclient, session, gw):
    r = tclient.post(
        "/twilio/voice/inbound", data={"CallSid": CALL, "From": phone_of(session, MARIA)}
    )
    relay = ElementTree.fromstring(r.text).find("Connect").find("ConversationRelay")
    greeting = relay.get("welcomeGreeting")
    assert greeting.startswith("Hi Maria, this is Ava, an AI assistant at Lakeshore Family Health.")
    assert "I see you're set for " in greeting and "Is that what you're calling about?" in greeting
    params = {p.get("name"): p.get("value") for p in relay.findall("Parameter")}
    assert params["patient_id"] == str(MARIA)
    seq = [(t, label) for t, label in event_pairs(session, f"call-{CALL}")]
    assert seq[0] == ("caller.identified", "Caller signed in")
    assert ("tool.called", "list_appointments") in seq


def test_inbound_unknown_number_still_verifies(tclient, session, gw, monkeypatch):
    r = tclient.post("/twilio/voice/inbound", data={"CallSid": CALL, "From": "+15550999999"})
    relay = ElementTree.fromstring(r.text).find("Connect").find("ConversationRelay")
    assert relay.get("welcomeGreeting") == voice.INBOUND_GREETING
    assert "patient_id" not in {p.get("name") for p in relay.findall("Parameter")}
    assert "caller.identified" not in event_types(session, f"call-{CALL}")
    fake = script(text("Hi."))
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-unknown-1")))
        prompt(ws, "hello")
    assert "not identified yet" in fake.systems[0] and "verify_patient" in fake.systems[0]


def test_setup_with_patient_id_signs_in_without_verification(tclient, session, monkeypatch):
    seen = {}
    fake = script(
        [use("list_appointments")],
        lambda m: (seen.update(listed=last_result(m)), text("You are set."))[1],
    )
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        msg = setup_msg("call-signed-in-1")
        msg["customParameters"]["patient_id"] = str(MARIA)
        ws.send_text(json.dumps(msg))
        prompt(ws, "what do I have")
    assert seen["listed"]["ok"] is True and seen["listed"]["appointments"]
    system = fake.systems[0]
    assert "signed in as Maria" in system and "do not call verify_patient" in system
    assert "not identified yet" not in system


def test_inbound_reuses_recent_sms_conversation(tclient, session, gw):
    reply_text(inbound(tclient, session, MARIA, "R"))
    conv = session.exec(select(SmsConversation)).first().conversation_id
    r = tclient.post(
        "/twilio/voice/inbound", data={"CallSid": CALL, "From": phone_of(session, MARIA)}
    )
    assert f'name="conversation_id" value="{conv}"' in r.text.replace("'", '"')


def test_outbound_twiml_uses_conversation_id_and_to(tclient, session, gw):
    r = tclient.post(
        "/twilio/voice/outbound?conversation_id=sms-1-abc",
        data={"CallSid": CALL, "To": phone_of(session, MARIA), "Direction": "outbound-api"},
    )
    assert "Hi Maria, this is Ava" in r.text
    assert "calling about your text message" in r.text
    assert "sms-1-abc" in r.text
    assert f'name="patient_id" value="{MARIA}"' in r.text.replace("'", '"')
    assert ("caller.identified", "Caller signed in") in event_pairs(session, "sms-1-abc")


def test_outbound_unknown_number_keeps_the_generic_greeting(tclient, gw):
    r = tclient.post(
        "/twilio/voice/outbound?conversation_id=sms-2-abc",
        data={"CallSid": CALL, "To": "+15550999999", "Direction": "outbound-api"},
    )
    assert voice.OUTBOUND_GREETING in r.text


def test_after_relay_handoff_and_hangup(tclient, monkeypatch):
    monkeypatch.delenv("FRONT_DESK_CLIENT", raising=False)  # no softphone: ring FRONT_DESK_PHONE
    plain = tclient.post(
        "/twilio/voice/after-relay", data={"CallSid": CALL, "SessionStatus": "ended"}
    )
    assert "<Hangup" in plain.text and "<Dial" not in plain.text
    data = json.dumps({"reason": "billing", "summary": "x", "urgent": False})
    handoff = tclient.post("/twilio/voice/after-relay", data={"HandoffData": data})
    assert "Connecting you with our front desk now." in handoff.text
    assert "<Dial>+15550100102</Dial>" in handoff.text
    urgent = tclient.post(
        "/twilio/voice/after-relay", data={"HandoffData": json.dumps({"urgent": True})}
    )
    assert "call 911" in urgent.text


def test_voice_webhooks_reject_bad_signature(client):
    assert client.post("/twilio/voice/inbound", data={"CallSid": CALL}).status_code == 403


def test_outbound_call_admin_endpoint(tclient, session, gw):
    from tests.conftest import ADMIN

    r = tclient.post("/admin/twilio/outbound-call", json={"patient_id": MARIA}, headers=ADMIN)
    assert r.status_code == 200 and len(gw.calls) == 1
    assert gw.calls[0]["time_limit"] == 600
    assert (
        tclient.post("/admin/twilio/outbound-call", json={"patient_id": MARIA}).status_code == 401
    )


# ---------- WebSocket agent ----------


def test_streaming_tools_and_booking(tclient, session, monkeypatch):
    def after_verify(messages):
        assert last_result(messages)["verified"] is True
        return [use("find_slots", visit_type="follow_up")]

    def after_slots(messages):
        slots = last_result(messages)["slots"]
        return [use("hold_slot", slot_id=slots[0]["slot_id"])] + text("ok")

    fake = script(
        text("Thanks. ", "What is your name and birth date?"),
        [use("verify_patient", name="Maria Lopez", dob="1988-04-12")],
        after_verify,
        after_slots,
        text("Done."),
    )
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-1")))
        first = prompt(ws, "I need an appointment")
        assert [m["token"] for m in first[:-1]] == ["Thanks. ", "What is your name and birth date?"]
        assert all(m["last"] is False for m in first[:-1])
        assert first[-1] == {"type": "text", "token": "", "last": True}

        second = prompt(ws, "Maria Lopez, April 12 1988")
        tokens = "".join(m["token"] for m in second)
        assert tokens.startswith("One moment. ")  # filler before the slow tool
        assert tokens.endswith("Done.")
    types = event_types(session, "call-test-1")
    for t in ("call.started", "tool.called", "slot.held", "voice.turn"):
        assert t in types
    turns = session.exec(select(VoiceTurn).where(VoiceTurn.conversation_id == "call-test-1")).all()
    assert len(turns) == 2 and all(t.latency_ms >= 0 for t in turns)
    ev = session.exec(
        select(Event).where(Event.conversation_id == "call-test-1", Event.type == "voice.turn")
    ).first()
    assert ev.component == "voice-agent" and "latency_ms" in ev.payload


def test_tools_require_verification_and_ownership(tclient, session, monkeypatch):
    seen = {}

    def grab(key):
        def step(messages):
            seen[key] = last_result(messages)
            return []

        return step

    james_appt = session.exec(select(Appointment).where(Appointment.patient_id == 2)).first()
    fake = script(
        [use("list_appointments")],
        lambda m: (
            seen.update(unverified=last_result(m)),
            [use("verify_patient", name="Maria Lopez", dob="1988-04-12")],
        )[1],
        lambda m: [use("cancel", appointment_id=james_appt.id)],
        lambda m: (seen.update(foreign=last_result(m)), text("Sorry."))[1],
    )
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-2")))
        prompt(ws, "what do I have")
    assert seen["unverified"]["error"] == "not_verified"
    assert seen["foreign"]["error"] == "appointment_not_found"
    assert session.get(Appointment, james_appt.id).status == "booked"


def test_interrupt_trims_history_to_spoken_text(tclient, session, monkeypatch):
    fake = script(
        text("I can offer Friday at nine, or Monday at ten."),
        text("Friday works."),
    )
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-3")))
        prompt(ws, "any times?")
        interrupt = load_fixture("relay_interrupt.json")
        interrupt.pop("_source"), interrupt.pop("_note")
        ws.send_text(json.dumps(interrupt))
        prompt(ws, "Friday")
    history = fake.seen[1]
    assistant = [m for m in history if m["role"] == "assistant"]
    assert assistant[0]["content"] == "I can offer Friday at nine, or"
    row = session.exec(
        select(VoiceTurn).where(VoiceTurn.conversation_id == "call-test-3", VoiceTurn.turn == 1)
    ).first()
    assert row.interrupted and row.agent_text == "I can offer Friday at nine, or"
    assert "voice.interrupt" in event_types(session, "call-test-3")


def test_interrupt_mid_generation_cancels_the_stream(tclient, session, monkeypatch):
    import asyncio

    state = {"cancelled": False}

    async def slow(messages, tools=None, system=None, **_):
        yield {"type": "text", "text": "Let me think about "}
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            state["cancelled"] = True
            raise
        yield {"type": "done", "stop_reason": "end_turn"}

    monkeypatch.setattr(voice, "llm_stream", slow)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-4")))
        ws.send_text(json.dumps({"type": "prompt", "voicePrompt": "hello", "last": True}))
        assert json.loads(ws.receive_text())["token"] == "Let me think about "
        ws.send_text(json.dumps({"type": "interrupt", "utteranceUntilInterrupt": "Let me"}))
    assert state["cancelled"] is True


def test_handoff_sends_end_with_handoff_data(tclient, session, monkeypatch):
    fake = script(
        [
            use(
                "handoff_to_front_desk",
                reason="urgent_symptoms",
                summary="Chest pain reported",
                urgent=True,
            )
        ]
        + text("Please hang up and call 911. "),
    )
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-5")))
        msgs = prompt(ws, "I have chest pain", then_end=True)
    end = msgs[-1]
    assert end["type"] == "end"
    data = json.loads(end["handoffData"])  # docs: handoffData is a string
    assert data["reason"] == "urgent_symptoms" and data["urgent"] is True
    assert data["conversation_id"] == "call-test-5"
    assert "handoff.requested" in event_types(session, "call-test-5")


def test_setup_injects_sms_summary_into_system_prompt(tclient, session, monkeypatch):
    reply_text(inbound(tclient, session, MARIA, "R"))
    conv = session.exec(select(SmsConversation)).first().conversation_id
    fake = script(text("Hi."))
    monkeypatch.setattr(voice, "llm_stream", fake)
    with tclient.websocket_connect("/twilio/relay") as ws:
        msg = setup_msg(conv)
        msg["customParameters"]["caller"] = phone_of(session, MARIA)  # env phones vary
        ws.send_text(json.dumps(msg))
        prompt(ws, "hello")
    system = fake.systems[0]
    assert "asked to reschedule their visit" in system
    assert "do not reveal" in system
    assert "no markdown" in system and "911" in system


def test_dtmf_zero_hands_off_and_error_is_logged(tclient, session, monkeypatch):
    monkeypatch.setattr(voice, "llm_stream", script())
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-6")))
        err = load_fixture("relay_error.json")
        err.pop("_source"), err.pop("_note")
        ws.send_text(json.dumps(err))
        ws.send_text(json.dumps({"type": "dtmf", "digit": "0"}))
        end = json.loads(ws.receive_text())
    assert end["type"] == "end" and "caller_pressed_0" in end["handoffData"]
    assert "call.error" in event_types(session, "call-test-6")


def test_agent_error_hands_off(tclient, session, monkeypatch):
    async def boom(messages, tools=None, system=None, **_):
        raise RuntimeError("llm down")
        yield

    monkeypatch.setattr(voice, "llm_stream", boom)
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-7")))
        msgs = prompt(ws, "hello", then_end=True)
    assert msgs[-1]["type"] == "end" and "agent_error" in msgs[-1]["handoffData"]


def test_relay_websocket_rejects_missing_signature(client):
    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/twilio/relay"):
        pass


def test_call_ended_event_is_written(tclient, session, monkeypatch):
    import time

    monkeypatch.setattr(voice, "llm_stream", script())
    with tclient.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup_msg("call-test-8")))
        ws.send_text(json.dumps({"type": "dtmf", "digit": "0"}))
        assert json.loads(ws.receive_text())["type"] == "end"
        for _ in range(50):  # the session closes itself after sending end
            if "call.ended" in event_types(session, "call-test-8"):
                break
            time.sleep(0.05)
        assert "call.ended" in event_types(session, "call-test-8")
