"""The Claude agent behind Twilio Text: full tool set, thread memory, compliance keywords first,
keyword fallback when the model is down. The model is scripted; no network."""

import json

from sqlmodel import select

from app.models import Appointment, Event
from app.twilio import agent, sms
from app.twilio.models import SmsConversation
from tests.twilio.conftest import MARIA, inbound, maria_appointment, phone_of
from tests.twilio.test_sms import conv_of, event_types, reply_text
from tests.twilio.test_voice import script, text, use

CHECKLIST = {"check_insurance", "get_patient_preferences", "get_visit_type_rules",
             "get_clinic_info"}  # fmt: skip
FOLLOW_UP = {"send_confirmation", "add_to_calendar", "notify_care_team", "update_ehr"}


def results(messages) -> list[dict]:
    return [json.loads(r["content"]) for r in messages[-1]["content"]]


def tool_labels(session, conv):
    rows = session.exec(
        select(Event).where(Event.conversation_id == conv, Event.type == "tool.called")
    ).all()
    return [e.label for e in rows if e.label != "consent_check"]


def reschedule_script(appt_id: int):
    """Round script for: identify, checklist, search, then (next text) hold, move, follow-up."""
    appt = {}

    def after_list(messages):
        a = results(messages)[0]["appointments"][0]
        appt.update(a, clinic=a["display"].rsplit(" at ", 1)[1])
        return [use("check_insurance", visit_type=a["visit_type"]),
                {**use("get_patient_preferences"), "id": "t2"},
                {**use("get_visit_type_rules", visit_type=a["visit_type"]), "id": "t3"},
                {**use("get_clinic_info", clinic=appt["clinic"]), "id": "t4"}]  # fmt: skip

    def after_checklist(messages):
        return [use("find_slots", visit_type=appt["visit_type"], clinic=appt["clinic"])]

    def offer(messages):
        slots = results(messages)[0]["slots"]
        appt["slots"] = slots
        return text(
            f"Hi Maria, I can do {slots[0]['display']} or {slots[1]['display']}. Which one?"
        )

    def hold(messages):
        return [use("hold_slot", slot_id=appt["slots"][0]["slot_id"])]

    def move(messages):
        return [use("reschedule", appointment_id=appt_id, new_slot_id=appt["slots"][0]["slot_id"])]

    def follow_up(messages):
        return [
            use("send_confirmation", appointment_id=appt_id),
            {**use("add_to_calendar", appointment_id=appt_id), "id": "t6"},
            {**use("notify_care_team", appointment_id=appt_id, note="Moved by text."), "id": "t7"},
            {**use("update_ehr", appointment_id=appt_id), "id": "t8"},
        ]

    done = text("All set Maria, you are moved. I sent your confirmation and calendar invite.")
    first = [[use("list_appointments")], after_list, after_checklist, offer]
    second = [hold, move, follow_up, done]
    return first, second


def test_text_reply_runs_checklist_search_and_keeps_thread_memory(
    tclient, session, gw, monkeypatch
):
    appt = maria_appointment(session)
    tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id, "touch": "48h"},
                 headers={"X-Admin-Token": "test-admin-token"})  # fmt: skip
    conv = conv_of(session)
    first, second = reschedule_script(appt.id)
    fake = script(*first, *second)
    monkeypatch.setattr(agent, "llm_stream", fake)

    r = inbound(
        tclient, session, MARIA, "hey, something came up Thursday, can I move my appointment?"
    )
    offer = reply_text(r)
    assert offer.startswith("Hi Maria, I can do")
    labels = tool_labels(session, conv)
    # The reminder's record lookup comes first, then the agent's own lookup when the reply arrives.
    assert labels[:2] == ["list_appointments", "list_appointments"]
    assert set(labels[2:6]) == CHECKLIST and labels[6] == "find_slots"
    assert "intent.classified" in event_types(session, conv)

    reply = reply_text(inbound(tclient, session, MARIA, "the first one works"))
    assert reply.startswith("All set Maria")
    # the second text saw the first exchange, including the slot ids the first tool call returned
    seen_second = fake.seen[len(first)]
    assert seen_second[0]["content"].startswith("hey, something came up")
    assert any(m["content"] == "the first one works" for m in seen_second)
    assert any(isinstance(m["content"], list) for m in seen_second)

    labels = tool_labels(session, conv)
    assert labels[-6:-4] == ["hold_slot", "reschedule"] and set(labels[-4:]) == FOLLOW_UP
    assert len(labels) == 13  # 1 reminder lookup + 12 agent calls
    session.expire_all()
    assert session.get(Appointment, appt.id).status == "cancelled"
    # replies go in TwiML; only the reminder and the waitlist offer to James are sent
    assert [m["to"] for m in gw.sms].count(phone_of(session, MARIA)) == 1 and gw.calls == []
    state = session.exec(select(SmsConversation).where(SmsConversation.patient_id == MARIA)).first()
    assert len(state.context["agent_messages"]) > 6


def test_stop_and_help_never_reach_the_model(tclient, session, monkeypatch):
    async def boom(*a, **k):
        raise AssertionError("model called for a compliance keyword")
        yield

    monkeypatch.setattr(agent, "llm_stream", boom)
    assert reply_text(inbound(tclient, session, MARIA, "STOP")) == ""
    assert reply_text(inbound(tclient, session, MARIA, "help")) == ""
    assert "intent.classified" not in event_types(session)


def test_reply_codes_are_read_by_the_model_not_special_cased(tclient, session, monkeypatch):
    fake = script(text("Sure, which day works for you?"))
    monkeypatch.setattr(agent, "llm_stream", fake)
    assert reply_text(inbound(tclient, session, MARIA, "R")) == "Sure, which day works for you?"
    assert fake.seen[0][0] == {"role": "user", "content": "R"}


def test_em_dashes_are_stripped_from_replies(tclient, session, monkeypatch):
    monkeypatch.setattr(agent, "llm_stream", script(text("Sure — one moment – ok.")))
    assert reply_text(inbound(tclient, session, MARIA, "hi")) == "Sure, one moment, ok."


def test_model_down_before_any_tool_uses_keyword_fallback(tclient, session):
    # conftest's llm_stream raises: "R" still gets the numbered options
    assert "1)" in reply_text(inbound(tclient, session, MARIA, "R"))


def test_model_failure_after_a_tool_ran_does_not_guess(tclient, session, monkeypatch):
    async def flaky(messages, tools=None, system=None, **_):
        if len(messages) == 1:
            yield use("list_appointments")
            yield {"type": "done", "stop_reason": "tool_use"}
        else:
            raise RuntimeError("model fell over")

    monkeypatch.setattr(agent, "llm_stream", flaky)
    reply = reply_text(inbound(tclient, session, MARIA, "X"))
    assert "front desk will follow up" in reply
    session.expire_all()
    assert maria_appointment(session).status == "booked"  # "X" was not read as a cancel


def test_tool_loop_is_capped(tclient, session, monkeypatch):
    async def forever(messages, tools=None, system=None, **_):
        yield use("get_clinic_info", clinic="Lakeshore North")
        yield {"type": "done", "stop_reason": "tool_use"}

    monkeypatch.setattr(agent, "llm_stream", forever)
    monkeypatch.setattr(agent, "MAX_TOOL_ROUNDS", 3)
    reply = reply_text(inbound(tclient, session, MARIA, "tell me about the clinic"))
    assert "front desk will follow up" in reply


def test_agent_tools_enforce_ownership(tclient, session, monkeypatch):
    other = session.exec(select(Appointment).where(Appointment.patient_id != MARIA)).first()
    seen = []

    def step(messages):
        seen.append(results(messages)[0])
        return text("Okay.")

    fake = script([use("send_confirmation", appointment_id=other.id)], step)
    monkeypatch.setattr(agent, "llm_stream", fake)
    inbound(tclient, session, MARIA, "confirm it please")
    assert seen[0]["error"] == "appointment_not_found"


def test_shared_tool_list_and_prompts():
    from app.twilio import voice

    assert voice.TOOLS is agent.TOOLS and len(agent.TOOLS) == 16
    assert set(agent.TOOL_NAMES) == {
        "verify_patient", "list_appointments", "find_slots", "hold_slot", "book", "reschedule",
        "cancel", "handoff_to_front_desk", *CHECKLIST, *FOLLOW_UP,
    }  # fmt: skip
    assert all(t["description"] for t in agent.TOOLS)
    for prompt in (agent.VOICE_PROMPT, agent.sms_prompt("Maria", "Hi Maria", 1)):
        assert "—" not in prompt and "–" not in prompt
        assert "check_insurance" in prompt and "update_ehr" in prompt and "911" in prompt
    reminder = sms.REMINDER.format(first_name="Maria", when="Thursday at 2:40 PM", doctor="X")
    assert "STOP" in reminder and "—" not in reminder
    assert not any(w in reminder.lower().split() for w in ("just", "simply", "easy", "easily"))


def test_clean_copy_drops_minimizers_and_dashes():
    assert (
        sms.clean_copy("Okay. Just reply yes \u2014 and simply wait.")
        == "Okay. Reply yes, and wait."
    )
