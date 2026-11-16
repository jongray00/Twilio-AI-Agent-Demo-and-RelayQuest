import json

import pytest
from sqlmodel import select

from app.models import Appointment, Event, Slot
from app.services import demo_state
from app.services.slots import UPCOMING
from app.timeutil import utcnow
from app.twilio import gateway as gateway_mod
from app.twilio import interactive, voice
from app.twilio.models import SmsConversation, SmsMessage
from tests.conftest import ADMIN
from tests.twilio.conftest import JAMES, MARIA, maria_appointment
from tests.twilio.test_voice import script, text, use


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    probes = []

    async def probe():  # never reach the real model API from tests
        probes.append(1)

    monkeypatch.setattr(interactive, "_probe_llm", probe)
    interactive._health.update(at=0.0, ok=None, reason=None)
    demo_state.store.clear()
    yield probes
    demo_state.store.clear()


@pytest.fixture
def probes(on):
    return on


@pytest.fixture
def real_gateway_guard(monkeypatch):
    """The real gateway is installed, and building its REST client is recorded (and refused)."""
    built: list[int] = []

    def refuse(self):
        built.append(1)
        raise AssertionError("a real Twilio client was constructed")

    monkeypatch.setattr(gateway_mod.TwilioGateway, "_client", refuse)
    gateway_mod.set_gateway(gateway_mod.TwilioGateway())
    return built


def start(client, channel="text", patient="maria"):
    r = client.post("/twilio/interactive/session", json={"channel": channel, "patient": patient}, headers=ADMIN)
    assert r.status_code == 200, r.text
    return r.json()


def say(client, sid, words):
    return client.post("/twilio/interactive/message", json={"session_id": sid, "text": words}, headers=ADMIN)


def active(session, pid):
    return [
        a
        for a in session.exec(select(Appointment).where(Appointment.patient_id == pid)).all()
        if a.status in UPCOMING
    ]


# ---------- contract and gate ----------


def test_contract_shapes(tclient):
    status = tclient.get("/twilio/interactive/status").json()
    assert status["enabled"] is True and status["text"] == "ok"
    assert status["voice"] in ("ok", "unavailable")
    s = start(tclient)
    assert set(s) == {"session_id", "conversation_id", "channel", "patient_label", "greeting"}
    assert s["conversation_id"].startswith("web-twilio-text-")
    assert s["patient_label"] == "Maria L."
    assert s["greeting"].startswith("Hi Maria, it's Lakeshore Family Health.")
    m = say(tclient, s["session_id"], "HELP").json()
    assert set(m) == {"conversation_id", "replies", "ended"}
    assert m["conversation_id"] == s["conversation_id"] and m["ended"] is False
    assert tclient.post("/twilio/interactive/reset", json={}, headers=ADMIN).json() == {"ok": True}
    miss = say(tclient, "nope", "hi")
    assert miss.status_code == 404 and miss.json()["error"] == "session_not_found"


def test_responses_carry_no_phone_or_dob(tclient, session):
    from app.models import Patient

    phone = session.get(Patient, MARIA).phone
    s = start(tclient)
    blob = str(s) + str(say(tclient, s["session_id"], "R").json())
    assert phone not in blob and "1988" not in blob


def test_gate_off(tclient, monkeypatch):
    monkeypatch.delenv("INTERACTIVE_ENABLED")
    assert tclient.get("/twilio/interactive/status").json()["enabled"] is False
    for path, body in (("session", {"channel": "text", "patient": "maria"}),
                       ("message", {"session_id": "x", "text": "hi"}), ("reset", {})):  # fmt: skip
        assert tclient.post(f"/twilio/interactive/{path}", json=body, headers=ADMIN).status_code == 404


def test_session_cap_429(tclient):
    s = start(tclient)
    for _ in range(30):
        assert say(tclient, s["session_id"], "HELP").status_code == 200
    r = say(tclient, s["session_id"], "HELP")
    assert r.status_code == 429 and r.json()["error"] == "limit" and r.json()["message"]


def test_global_cap_429(tclient, monkeypatch):
    monkeypatch.setattr(demo_state, "HOURLY_MESSAGE_CAP", 2)
    a, b = start(tclient), start(tclient, patient="james")
    assert say(tclient, a["session_id"], "HELP").status_code == 200
    assert say(tclient, b["session_id"], "HELP").status_code == 200
    assert say(tclient, a["session_id"], "HELP").status_code == 429


# ---------- text: the real SMS handler, nothing sent ----------


def test_text_r_then_2_reschedules_with_zero_real_sends(tclient, session, real_gateway_guard):
    before = maria_appointment(session)
    s = start(tclient)
    r1 = say(tclient, s["session_id"], "R").json()
    assert "reply with a number" in r1["replies"][0]["text"]
    r2 = say(tclient, s["session_id"], "2").json()
    assert "Your visit is now" in r2["replies"][0]["text"]
    assert len(r2["replies"]) == 1

    mine = active(session, MARIA)
    assert len(mine) == 1 and mine[0].slot_id != before.slot_id
    assert mine[0].conversation_id == s["conversation_id"]
    assert real_gateway_guard == []  # no real Twilio client was ever built
    assert gateway_mod.get_gateway().__class__ is gateway_mod.TwilioGateway
    # James (waitlisted) was offered the freed slot, captured and never sent
    offers = session.exec(
        select(SmsMessage).where(
            SmsMessage.patient_id == JAMES, SmsMessage.kind.like("waitlist_offer%")
        )
    ).all()
    assert len(offers) == 1 and offers[0].status == "queued"
    assert (
        session.exec(select(SmsConversation).where(SmsConversation.patient_id == JAMES))
        .first()
        .state
        == "offered"
    )


def test_james_session_shows_the_captured_offer_and_can_claim_it(tclient, session):
    m = start(tclient)
    say(tclient, m["session_id"], "R")
    say(tclient, m["session_id"], "1")
    j = start(tclient, patient="james")
    assert "earlier opening is available" in j["greeting"]
    r = say(tclient, j["session_id"], "YES").json()
    assert "you are booked" in r["replies"][0]["text"]


def test_text_free_text_uses_classifier_fallback(tclient):
    s = start(tclient)
    r = say(tclient, s["session_id"], "can I pick a different day please").json()
    assert "reply with a number" in r["replies"][0]["text"]


def test_ops_filter_follows_one_session(tclient):
    a = start(tclient)
    say(tclient, a["session_id"], "R")
    b = start(tclient, patient="james")
    say(tclient, b["session_id"], "C")
    events = tclient.get(f"/twilio/ops/events?conversation_id={a['conversation_id']}").json()
    assert events["count"] > 0
    assert {e["conversation_id"] for e in events["events"]} == {a["conversation_id"]}
    assert any(e["type"] == "tool.called" for e in events["events"])  # scope includes web- ids
    summary = tclient.get(f"/twilio/ops/summary?conversation_id={b['conversation_id']}").json()
    assert summary["conversations"] == 1
    none = tclient.get("/twilio/ops/events?conversation_id=web-twilio-text-unknown").json()
    assert none["count"] == 0


# ---------- voice: Ava with typed turns ----------


def future_slot(session):
    taken = select(Appointment.slot_id).where(Appointment.status != "cancelled")
    return session.exec(
        select(Slot).where(Slot.start > utcnow(), Slot.id.not_in(taken)).order_by(Slot.start)
    ).all()[60]


def test_voice_books_through_tools(tclient, session, monkeypatch, real_gateway_guard):
    slot = future_slot(session)
    appt = maria_appointment(session)
    monkeypatch.setattr(
        voice,
        "llm_stream",
        script(
            text("Happy to help, which time works?"),
            [use("hold_slot", slot_id=slot.id)],
            text("Shall I go ahead?"),
            [use("reschedule", appointment_id=appt.id, new_slot_id=slot.id)],
            text("All set, you are moved."),
        ),
    )
    s = start(tclient, "voice")
    assert s["greeting"].startswith("Hi Maria, this is Ava, an AI assistant at Lakeshore")
    assert s["conversation_id"].startswith("web-twilio-voice-")
    r1 = say(tclient, s["session_id"], "I need to move my visit").json()
    assert "which time" in r1["replies"][0]["text"]
    r2 = say(tclient, s["session_id"], "the first one").json()
    assert "go ahead" in r2["replies"][0]["text"]
    r3 = say(tclient, s["session_id"], "yes").json()
    assert "All set" in r3["replies"][0]["text"] and r3["ended"] is False
    assert [a.slot_id for a in active(session, MARIA)] == [slot.id]
    assert real_gateway_guard == []
    types = {
        e.type
        for e in session.exec(
            select(Event).where(Event.conversation_id == s["conversation_id"])
        ).all()
    }
    assert {"call.started", "voice.turn", "appointment.rescheduled"} <= types


def test_voice_llm_failure_is_503_and_retryable(tclient, monkeypatch):
    async def boom(messages, tools=None, system=None, **_):
        raise RuntimeError("no key")
        yield

    monkeypatch.setattr(voice, "llm_stream", boom)
    s = start(tclient, "voice")
    r = say(tclient, s["session_id"], "hello")
    assert r.status_code == 503 and r.json()["error"] == "agent_unavailable"
    monkeypatch.setattr(voice, "llm_stream", script(text("Hello again.")))
    ok = say(tclient, s["session_id"], "hello")
    assert ok.status_code == 200 and ok.json()["replies"][0]["text"] == "Hello again."


def test_voice_handoff_ends_session(tclient, monkeypatch):
    monkeypatch.setattr(
        voice, "llm_stream",
        script([use("handoff_to_front_desk", reason="asked", summary="wants a person")]),
    )  # fmt: skip
    s = start(tclient, "voice")
    r = say(tclient, s["session_id"], "let me talk to a person").json()
    assert r["ended"] is True and "front desk" in r["replies"][0]["text"]


def test_reset_restores_maria_and_clears_voice_memory(tclient, session):
    before = maria_appointment(session)
    s = start(tclient)
    say(tclient, s["session_id"], "R")
    say(tclient, s["session_id"], "1")
    assert active(session, MARIA)[0].slot_id != before.slot_id
    assert tclient.post("/twilio/interactive/reset", json={}, headers=ADMIN).json() == {"ok": True}
    assert [a.slot_id for a in active(session, MARIA)] == [before.slot_id]
    assert [a.slot_id for a in active(session, JAMES)]
    state = session.exec(select(SmsConversation).where(SmsConversation.patient_id == JAMES)).first()
    assert state.state == "idle"


# ---------- fix round 1 ----------


def conv_events(session, conv):
    return [
        (e.type, e.component, e.label)
        for e in session.exec(
            select(Event).where(Event.conversation_id == conv).order_by(Event.id)
        ).all()
    ]


def test_text_start_looks_up_the_record_then_sends_the_reminder(tclient, session):
    s = start(tclient)
    events = conv_events(session, s["conversation_id"])
    calls = [e[2] for e in events if e[0] == "tool.called"]
    assert calls == ["list_appointments", "consent_check"]  # the record lookup comes first
    assert ("sms.sent", "messaging", "SMS sent") in events
    assert events[-1] == ("sms.sent", "messaging", "SMS sent")  # nothing else follows it
    first_text = say(tclient, s["session_id"], "R").json()
    assert first_text["replies"]


def test_capture_sids_are_unique_across_turns(tclient, session):
    m = start(tclient)
    say(tclient, m["session_id"], "R")
    say(tclient, m["session_id"], "1")
    j = start(tclient, patient="james")
    say(tclient, j["session_id"], "R")
    say(tclient, j["session_id"], "1")
    sids = [
        r.sid for r in session.exec(select(SmsMessage)).all() if r.sid and r.direction == "outbound"
    ]
    assert len(sids) >= 2 and len(sids) == len(set(sids))


def summary(client):
    return client.get("/twilio/ops/summary").json()


def test_failed_voice_turn_leaves_no_handoff_or_turn_behind(tclient, session, monkeypatch):
    from app.models import Event as Ev

    async def boom(messages, tools=None, system=None, **_):
        raise RuntimeError("model down")
        yield

    s = start(tclient, "voice")
    before = summary(tclient)
    monkeypatch.setattr(voice, "llm_stream", boom)
    assert say(tclient, s["session_id"], "hello").status_code == 503
    after = summary(tclient)
    assert after["handoffs"] == before["handoffs"] == 0
    assert after["contained_pct"] == before["contained_pct"]
    types = {
        e.type for e in session.exec(select(Ev).where(Ev.conversation_id == s["conversation_id"]))
    }
    assert not types & {"handoff.requested", "voice.turn", "voice.error"}
    from app.twilio.models import VoiceTurn

    assert session.exec(select(VoiceTurn)).all() == []


def test_voice_goodbye_ends_the_call(tclient, monkeypatch):
    monkeypatch.setattr(voice, "llm_stream", script(text("You are all set. Goodbye.")))
    s = start(tclient, "voice")
    r = say(tclient, s["session_id"], "No, that is all").json()
    assert r["ended"] is True
    again = say(tclient, s["session_id"], "hello?").json()
    assert again["ended"] is True and again["replies"] == []


def test_interactive_offers_go_to_demo_patients_only(tclient, session):
    from app.models import Provider, Slot
    from app.services import waitlist
    from tests.twilio.conftest import add_waitlisted_patient

    other = add_waitlisted_patient(session, 50)
    s = start(tclient)
    say(tclient, s["session_id"], "R")
    say(tclient, s["session_id"], "1")
    offered = [
        e.payload["patient_id"]
        for e in session.exec(select(Event).where(Event.type == "waitlist.offered"))
    ]
    assert offered and set(offered) == {JAMES}
    assert (
        session.exec(select(SmsConversation).where(SmsConversation.patient_id == 50)).first()
        is None
    )

    # the same match from a non-web conversation still reaches the other waitlisted patient
    slot = session.get(Slot, 561 if False else maria_appointment(session).slot_id)
    prov = session.get(Provider, slot.provider_id)
    wide = {e.patient_id for e in waitlist.matching_entries(session, slot, prov, MARIA, "call-1")}
    web = {e.patient_id for e in waitlist.matching_entries(session, slot, prov, MARIA, "web-x-1")}
    assert 50 in wide and other and web <= {JAMES}


def test_reset_expires_pending_offers_created_by_web_sessions(tclient, session):
    s = start(tclient)
    say(tclient, s["session_id"], "R")
    say(tclient, s["session_id"], "1")
    state = session.exec(select(SmsConversation).where(SmsConversation.patient_id == JAMES)).first()
    assert state.state == "offered"
    # a stale web-sourced offer sitting on a non-demo patient (as an older build could leave)
    old = {"source_conversation_id": "web-twilio-text-old", "display": "x"}
    session.add(
        SmsConversation(
            patient_id=50,
            conversation_id="sms-50-x",
            state="offered",
            context={"pending_offer": old},
        )
    )
    tclient.post("/twilio/interactive/reset", json={}, headers=ADMIN)
    for pid in (JAMES, 50):
        st = session.exec(select(SmsConversation).where(SmsConversation.patient_id == pid)).first()
        assert st.state == "idle" and not st.context.get("pending_offer")


def test_voice_status_needs_a_real_probe_and_recovers(tclient, monkeypatch, probes):
    from app.llm import adapter

    monkeypatch.setattr(voice, "llm_stream", adapter.stream_chat)
    assert tclient.get("/twilio/interactive/status").json()["voice"] == "ok"
    tclient.get("/twilio/interactive/status")
    assert len(probes) == 1  # cached

    async def down():
        raise RuntimeError("unreachable")

    monkeypatch.setattr(interactive, "_probe_llm", down)
    interactive._health["at"] -= interactive.OK_TTL + 1
    bad = tclient.get("/twilio/interactive/status").json()
    assert bad["voice"] == "unavailable" and bad["reason"]

    async def up():
        probes.append(2)

    monkeypatch.setattr(interactive, "_probe_llm", up)
    assert tclient.get("/twilio/interactive/status").json()["voice"] == "unavailable"  # cached
    interactive._health["at"] -= interactive.RETRY_TTL + 1
    assert tclient.get("/twilio/interactive/status").json()["voice"] == "ok"


def test_status_unavailable_without_key(tclient, monkeypatch):
    from app.llm import adapter

    monkeypatch.setattr(voice, "llm_stream", adapter.stream_chat)
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert tclient.get("/twilio/interactive/status").json()["voice"] == "unavailable"


def test_a_503_marks_voice_unavailable_until_a_later_success(tclient, monkeypatch):
    from app.llm import adapter

    async def boom(messages, tools=None, system=None, **_):
        raise RuntimeError("x")
        yield

    monkeypatch.setattr(voice, "llm_stream", boom)
    s = start(tclient, "voice")
    assert say(tclient, s["session_id"], "hi").status_code == 503
    assert interactive._health["ok"] is False
    monkeypatch.setattr(voice, "llm_stream", adapter.stream_chat)  # real path, probe is stubbed
    assert tclient.get("/twilio/interactive/status").json()["voice"] == "unavailable"


@pytest.mark.parametrize(
    "reply,ended",
    [
        ("You are all set. Goodbye.", True),
        ("Thanks for calling Lakeshore. Have a great day!", True),
        ("Okay, take care.", True),
        ("Bye now", True),
        ("I can take care of that for you. What day works?", False),
        ("Bye-week? no", False),
        ("Goodbye for now. Is there anything else?", False),
        ("I will take care of the booking and hold that time.", False),
        ("Have a great day ahead of you with Dr. X on Friday.", False),
    ],
)
def test_goodbye_detection_is_strict(reply, ended):
    assert interactive.says_goodbye(reply) is ended


def test_mid_booking_reply_does_not_end_the_call(tclient, monkeypatch):
    monkeypatch.setattr(
        voice, "llm_stream", script(text("I can take care of that for you. What day works?"))
    )
    s = start(tclient, "voice")
    assert say(tclient, s["session_id"], "book me").json()["ended"] is False


# ---------- voice: signed in before the first word ----------


def test_voice_session_signs_the_patient_in_before_the_first_word(tclient, session, monkeypatch):
    fake = script([use("list_appointments")], text("You have one visit."))
    monkeypatch.setattr(voice, "llm_stream", fake)
    s = start(tclient, "voice")
    greeting = s["greeting"]
    assert greeting.startswith("Hi Maria, this is Ava, an AI assistant at Lakeshore Family Health.")
    assert "This call may be recorded. I see you're set for " in greeting
    assert "Is that what you're calling about?" in greeting
    assert "1988" not in greeting and "appointment_id" not in greeting
    events = session.exec(
        select(Event).where(Event.conversation_id == s["conversation_id"]).order_by(Event.id)
    ).all()
    seq = [(e.type, e.label) for e in events]
    assert seq[0][0] == "call.started"
    assert seq[1] == ("caller.identified", "Caller signed in")
    assert ("tool.called", "list_appointments") in seq[2:4]
    ident = events[1]
    assert ident.component == "voice-agent" and ident.payload == {"patient_id": MARIA}
    # a tool works with no verify_patient: the patient comes from the server
    say(tclient, s["session_id"], "what do I have")
    assert fake.systems[0].count("signed in as Maria") == 1
    assert "never ask for a name or date of birth" in fake.systems[0]
    assert "This caller is not identified yet" not in fake.systems[0]
    assert json.loads(fake.seen[1][-1]["content"][0]["content"])["ok"] is True
    verified = [e for e in events if e.label == "verify_patient"]
    assert verified == []


def test_signed_in_session_ignores_verify_patient(tclient, session, monkeypatch):
    fake = script([use("verify_patient", name="James Carter", dob="1979-09-30")], text("ok"))
    monkeypatch.setattr(voice, "llm_stream", fake)
    s = start(tclient, "voice")
    say(tclient, s["session_id"], "I am James")
    result = json.loads(fake.seen[1][-1]["content"][0]["content"])
    assert result["error"] == "already_signed_in"
    vs = interactive.store.get("twilio", s["session_id"]).extra["vs"]
    assert vs.patient_id == MARIA


def test_session_message_and_reset_need_the_admin_token(tclient):
    """Final review C3: one unauthenticated reset used to purge every visitor's clone."""
    for path, body in (("session", {"channel": "text", "patient": "maria"}),
                       ("message", {"session_id": "x", "text": "hi"}), ("reset", {})):  # fmt: skip
        assert tclient.post(f"/twilio/interactive/{path}", json=body).status_code == 401
    assert tclient.get("/twilio/interactive/status").status_code == 200
