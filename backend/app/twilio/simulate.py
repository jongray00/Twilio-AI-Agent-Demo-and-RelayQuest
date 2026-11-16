"""Scripted simulations that drive the real handlers and write replay files.

python -m app.twilio.simulate --scenario {sms-reschedule,waitlist-backfill,call-me-continuity|all}

Everything runs against a fresh temporary database (never data/lakeshore.db). The real FastAPI
routes, core services, consent checks, waitlist logic and WebSocket agent loop execute; only
the vendor edges are replaced: Twilio signature validation (FastAPI dependency overrides set
inside run_scenario, so there is no flag that can be enabled in a deployed app), outbound
Twilio REST calls (FakeGateway), and the LLM (deterministic scripts).

Each step has a target time. Events produced during a step are placed at the step's target
plus their real offset within the step, which gives a human-paced timeline. The replay's
meta.json says `simulated: true`; no audio is produced.
"""

import argparse
import asyncio
import json
import os
import sys
import tempfile
import time
from collections.abc import Callable
from datetime import date, timedelta
from pathlib import Path
from xml.etree import ElementTree

from fastapi.testclient import TestClient
from sqlmodel import select

from app import db
from app.llm import adapter
from app.models import Appointment, Consent, Event, Patient, WaitlistEntry
from app.timeutil import utcnow
from app.twilio import gateway as gateway_mod
from app.twilio import replay_files as rf
from app.twilio import sms, voice
from app.twilio.fakes import FakeGateway
from app.twilio.models import SmsConversation
from app.twilio.signature import allow_ws, form_params, verify_twilio_signature, verify_ws_signature

SCENARIO_NAMES = ["sms-reschedule", "waitlist-backfill", "call-me-continuity"]
ADMIN = {"X-Admin-Token": "sim-admin"}
MARIA, JAMES = 1, 2
FIRST_TOKEN_DELAYS = [0.55, 0.7, 0.62, 0.8, 0.58]  # seconds, cycled; the measured latency
CHUNK_DELAY = 0.03


# ---------- timeline ----------


class Timeline:
    """Maps real wall-clock times to the human-paced target times of the scripted steps."""

    def __init__(self) -> None:
        self.marks: list[tuple] = []

    def step(self, target_ms: int) -> None:
        now = utcnow()
        if self.marks:
            prev_wall, prev_target = self.marks[-1]
            real_ms = (now - prev_wall).total_seconds() * 1000
            if prev_target + real_ms >= target_ms:
                raise RuntimeError(
                    f"step at {prev_target} ms ran {real_ms:.0f} ms, past the next target {target_ms}"  # noqa: E501
                )
        self.marks.append((now, target_ms))

    def t_ms(self, wall) -> int:
        chosen = self.marks[0]
        for mark in self.marks:
            if mark[0] <= wall:
                chosen = mark
        return max(0, int(chosen[1] + (wall - chosen[0]).total_seconds() * 1000))


# ---------- scripted LLM ----------


class ScriptedLLM:
    """Plays one prepared round per LLM call and sleeps like a real model would."""

    def __init__(self, rounds: list[Callable], paced: bool) -> None:
        self.rounds = list(rounds)
        self.paced = paced
        self.calls = 0

    async def __call__(self, messages, tools=None, system=None, **_):
        step = self.rounds.pop(0)
        delay = FIRST_TOKEN_DELAYS[self.calls % len(FIRST_TOKEN_DELAYS)]
        self.calls += 1
        if self.paced:
            await asyncio.sleep(delay)
        for item in step(messages):
            if item["type"] == "text":
                # Stream in word-sized pieces like a real token stream.
                words = item["text"].split(" ")
                for i, word in enumerate(words):
                    yield {"type": "text", "text": word + (" " if i < len(words) - 1 else "")}
                    if self.paced:
                        await asyncio.sleep(CHUNK_DELAY)
            else:
                yield item
        yield {"type": "done", "stop_reason": "end_turn"}


def say(text: str) -> Callable:
    return lambda _m: [{"type": "text", "text": text}]


def call_tool(tool: str, **args) -> dict:
    return {"type": "tool_use", "id": f"toolu_{tool}", "name": tool, "input": args}


def tool_result(messages: list[dict]) -> dict:
    return json.loads(messages[-1]["content"][0]["content"])


# ---------- the simulation environment ----------


class Sim:
    def __init__(self, client: TestClient, gw: FakeGateway, tl: Timeline, paced: bool) -> None:
        self.client, self.gw, self.tl, self.paced = client, gw, tl, paced
        self.sid_count = 0
        self.sms_cursor = 0

    # SMS helpers
    def inbound(self, patient_id: int, body: str) -> str:
        self.sid_count += 1
        with db.new_session() as s:
            phone = s.get(Patient, patient_id).phone
            s.commit()
        r = self.client.post(
            "/twilio/sms/inbound",
            data={
                "MessageSid": f"SMin{self.sid_count:030x}",
                "From": phone,
                "To": "+15550100100",
                "Body": body,
            },
        )
        assert r.status_code == 200, r.text
        return r.text

    def reminder(self, appointment_id: int) -> None:
        r = self.client.post(
            "/admin/twilio/send-reminder",
            json={"appointment_id": appointment_id, "touch": "48h"},
            headers=ADMIN,
        )
        assert r.status_code == 200, r.text

    def new_outbound(self) -> list[dict]:
        out = self.gw.sms[self.sms_cursor :]
        self.sms_cursor = len(self.gw.sms)
        return out

    def status(self, sids: list[str], status: str) -> None:
        for sid in sids:
            r = self.client.post(
                "/twilio/sms/status", data={"MessageSid": sid, "MessageStatus": status}
            )
            assert r.status_code == 200

    def deliver(self, batch: list[dict], base_ms: int) -> None:
        self.tl.step(base_ms)
        self.status([m["sid"] for m in batch], "sent")
        self.tl.step(base_ms + 1500)
        self.status([m["sid"] for m in batch], "delivered")

    # voice helpers
    def start_call(self, conv: str, patient_id: int):
        with db.new_session() as s:
            phone = s.get(Patient, patient_id).phone
            s.commit()
        url = self.gw.calls[-1]["url"]
        path = url.split("sim.example.test", 1)[1]
        r = self.client.post(
            path,
            data={
                "CallSid": self.gw.calls[-1]["sid"],
                "To": phone,
                "From": "+15550100100",
                "Direction": "outbound-api",
            },
        )
        assert r.status_code == 200, r.text
        relay = ElementTree.fromstring(r.text).find("Connect/ConversationRelay")
        params = {p.get("name"): p.get("value") for p in relay.findall("Parameter")}
        assert params["conversation_id"] == conv
        return relay, params


def wait_for(check: Callable[[], bool], what: str, timeout: float = 15.0) -> None:
    """The server finishes some work (event writes) just after the client sees its reply."""
    deadline = time.monotonic() + timeout
    while not check():
        if time.monotonic() > deadline:
            raise RuntimeError(f"timed out waiting for {what}")
        time.sleep(0.1)


def count_events(conv: str, type: str) -> int:
    with db.new_session() as s:
        n = len(
            s.exec(select(Event).where(Event.conversation_id == conv, Event.type == type)).all()
        )
        s.commit()
        return n


def seed_fresh(db_path: str) -> None:
    from app.seed import seed

    db.reset_engine()
    seed(db.get_engine())


def maria_appointment_id() -> int:
    with db.new_session() as s:
        appt = s.exec(select(Appointment).where(Appointment.patient_id == MARIA)).first()
        s.commit()
        return appt.id


def other_waitlisted_patient() -> int:
    """A synthetic patient with SMS consent, placed second in line behind James."""
    with db.new_session() as s:
        james = s.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == JAMES)).first()
        taken = {e.patient_id for e in s.exec(select(WaitlistEntry)).all()} | {MARIA, JAMES}
        granted = [
            c.patient_id
            for c in s.exec(
                select(Consent)
                .where(Consent.channel == "sms", Consent.granted)
                .order_by(Consent.patient_id)
            ).all()
        ]
        pid = next(p for p in granted if p not in taken)
        s.add(
            WaitlistEntry(
                patient_id=pid,
                visit_type=james.visit_type,
                clinic_id=james.clinic_id,
                earliest_date=james.earliest_date,
                latest_date=james.latest_date,
                created_at=james.created_at + timedelta(days=1),  # right behind James
            )
        )
        s.commit()
    return pid


def patient_by_phone(phone: str) -> int:
    with db.new_session() as s:
        p = s.exec(select(Patient).where(Patient.phone == phone)).first()
        s.commit()
        return p.id


# ---------- scenarios ----------


def scenario_sms_reschedule(sim: Sim) -> str:
    appt_id = maria_appointment_id()
    sim.tl.step(0)
    sim.reminder(appt_id)
    sim.deliver(sim.new_outbound(), 1800)
    sim.tl.step(14500)
    sim.inbound(MARIA, "R")
    sim.tl.step(33000)
    sim.inbound(MARIA, "2")
    sim.deliver(sim.new_outbound(), 36000)  # the freed slot is offered to the waitlist
    sim.tl.step(40000)
    return sms_conv()


def scenario_waitlist_backfill(sim: Sim) -> str:
    other_waitlisted_patient()
    appt_id = maria_appointment_id()
    sim.tl.step(0)
    sim.reminder(appt_id)
    sim.deliver(sim.new_outbound(), 1800)
    sim.tl.step(13000)
    sim.inbound(MARIA, "X")
    offers = [m for m in sim.new_outbound() if "earlier opening" in m["body"]]
    assert len(offers) >= 2, "expected at least two waitlist offers"
    sim.deliver(offers, 16000)
    first, second = (patient_by_phone(m["to"]) for m in offers[:2])
    sim.tl.step(27500)
    sim.inbound(first, "YES")
    sim.tl.step(44000)
    sim.inbound(second, "YES")
    sim.tl.step(50000)
    return sms_conv()


def sms_conv() -> str:
    with db.new_session() as s:
        state = s.exec(select(SmsConversation).where(SmsConversation.patient_id == MARIA)).first()
        s.commit()
        return state.conversation_id


def first_words(text: str, n: int) -> str:
    return " ".join(text.split()[:n])


def scenario_call_me(sim: Sim) -> str:
    appt_id = maria_appointment_id()
    sim.tl.step(0)
    sim.reminder(appt_id)
    sim.deliver(sim.new_outbound(), 1800)
    sim.tl.step(12000)
    sim.inbound(MARIA, "R")
    sim.tl.step(27000)
    sim.inbound(MARIA, "Actually, could you call me instead?")
    assert len(sim.gw.calls) == 1, "call me should place one outbound call"
    conv = sms_conv()

    ctx: dict = {}

    def after_list(m):
        appt = tool_result(m)["appointments"][0]
        ctx["appt"] = appt
        day_after = (date.fromisoformat(appt["start"][:10]) + timedelta(days=1)).isoformat()
        return [
            call_tool(
                "find_slots",
                visit_type=appt["visit_type"],
                provider="X",
                clinic="North",
                after=day_after,
            )
        ]

    def offer_two(m):
        slots = tool_result(m)["slots"][:2]
        ctx["slots"] = slots
        return [
            {
                "type": "text",
                "text": (
                    f"Sure. I can move your visit on {ctx['appt']['display']}. "
                    f"I can move it to {slots[0]['display']}, or {slots[1]['display']}. "
                    "Which works better?"
                ),
            }
        ]

    def hold_first(_m):
        return [call_tool("hold_slot", slot_id=ctx["slots"][0]["slot_id"])]

    def read_back(_m):
        return [
            {
                "type": "text",
                "text": f"Just to confirm, move your visit to {ctx['slots'][0]['display']}. Shall I go ahead?",  # noqa: E501
            }
        ]

    def move(_m):
        return [
            call_tool(
                "reschedule",
                appointment_id=ctx["appt"]["appointment_id"],
                new_slot_id=ctx["slots"][0]["slot_id"],
            )
        ]

    def done(m):
        assert tool_result(m)["rescheduled"] is True
        return [{"type": "text", "text": "All set. Your visit is moved. Is there anything else?"}]

    llm = ScriptedLLM(
        [
            lambda _m: [call_tool("list_appointments")],
            after_list,
            offer_two,
            hold_first,
            read_back,
            move,
            done,
            say("You're welcome, Maria. Take care."),
        ],
        sim.paced,
    )
    voice.llm_stream = llm

    sim.tl.step(32000)
    relay, params = sim.start_call(conv, MARIA)
    setup = {
        "type": "setup",
        "callSid": sim.gw.calls[-1]["sid"],
        "direction": "outbound-api",
        "customParameters": params,
    }

    def receive_turn(ws) -> str:
        tokens = []
        while True:
            m = json.loads(ws.receive_text())
            if m["type"] == "text":
                tokens.append(m["token"])
                if m["last"]:
                    return "".join(tokens)

    turns = {"n": 0}

    def prompt(ws, words: str) -> str:
        ws.send_text(
            json.dumps({"type": "prompt", "voicePrompt": words, "lang": "en-US", "last": True})
        )
        reply = receive_turn(ws)
        turns["n"] += 1
        wait_for(lambda: count_events(conv, "voice.turn") >= turns["n"], "voice.turn event")
        return reply

    with sim.client.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup))
        wait_for(lambda: count_events(conv, "call.started") == 1, "call.started event")
        sim.tl.step(43000)
        offer = prompt(ws, "Hi, yes, I was trying to move my appointment.")
        sim.tl.step(62000)
        ws.send_text(
            json.dumps(
                {
                    "type": "interrupt",
                    "utteranceUntilInterrupt": first_words(offer, 22),
                    "durationUntilInterruptMs": 5200,
                }
            )
        )
        prompt(ws, "The first one is good.")
        sim.tl.step(76000)
        prompt(ws, "Yes, please.")
        sim.tl.step(86000)
        prompt(ws, "No, that's all. Thank you.")
        sim.tl.step(93000)
    sim.deliver(sim.new_outbound(), 94000)  # freed slot offered to the waitlist
    sim.tl.step(100000)
    return conv


SCENARIO_RUNNERS = {
    "sms-reschedule": scenario_sms_reschedule,
    "waitlist-backfill": scenario_waitlist_backfill,
    "call-me-continuity": scenario_call_me,
}


# ---------- harness ----------


def classify_script(text: str) -> dict:
    return {"intent": "call_me" if "call" in text.lower() else "other"}


async def fake_complete_json(system, user, schema_hint, max_tokens=512):
    return classify_script(user)


def run_scenario(name: str, out_root: Path | None = None, paced: bool = True) -> dict:
    """Run one scenario on a throwaway database and write its replay folder."""
    from app.main import app

    env_keys = ["LAKESHORE_DB", "ADMIN_TOKEN", "PUBLIC_BASE_URL", "TWILIO_AUTH_TOKEN",
                "FRONT_DESK_PHONE"]  # fmt: skip
    saved_env = {k: os.environ.get(k) for k in env_keys}
    saved = (
        voice.llm_stream,
        adapter.complete_json,
        sms.new_conversation_id,
        gateway_mod.get_gateway(),
    )
    out_dir = (out_root or rf.REPLAY_ROOT) / name
    with tempfile.TemporaryDirectory(prefix="lakeshore-sim-") as tmp:
        try:
            os.environ.update(
                LAKESHORE_DB=str(Path(tmp) / "lakeshore.db"),
                ADMIN_TOKEN="sim-admin",
                PUBLIC_BASE_URL="https://sim.example.test",
                TWILIO_AUTH_TOKEN="sim-auth-token",
                FRONT_DESK_PHONE="+15550100102",
            )
            seed_fresh(os.environ["LAKESHORE_DB"])
            gw = FakeGateway()
            gateway_mod.set_gateway(gw)
            adapter.complete_json = fake_complete_json
            sms.new_conversation_id = lambda patient_id: f"sim-{name}"
            app.dependency_overrides[verify_twilio_signature] = form_params
            app.dependency_overrides[verify_ws_signature] = allow_ws
            tl = Timeline()
            with TestClient(app) as client:
                conv = SCENARIO_RUNNERS[name](Sim(client, gw, tl, paced))
            result = write_files(name, conv, tl, out_dir)
        finally:
            app.dependency_overrides.pop(verify_twilio_signature, None)
            app.dependency_overrides.pop(verify_ws_signature, None)
            voice.llm_stream, adapter.complete_json, sms.new_conversation_id = saved[:3]
            gateway_mod.set_gateway(saved[3])
            for key, value in saved_env.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
            db.reset_engine()
    return result


def write_files(name: str, conv: str, tl: Timeline, out_dir: Path) -> dict:
    info = rf.SCENARIOS[name]
    with db.new_session() as session:
        convs = rf.related_conversations(session, conv)
        events = rf.events_for(session, convs)
        t_ms = tl.t_ms
        event_rows = rf.build_events(events, t_ms, session)
        messages = rf.build_messages(session, convs, t_ms)
        transcript = rf.build_transcript(session, convs, events, t_ms)
        schedule = rf.build_schedule(session, events, info["schedule_title"])
        session.commit()
    shift = rf.normalize(event_rows, messages, transcript)
    duration = tl.marks[-1][1] + 2000 - shift
    files = {
        "meta.json": rf.build_meta(name, duration, True, bool(schedule["rows"])),
        "events.json": event_rows,
        "messages.json": messages,
        "transcript.json": transcript or None,
        "schedule.json": schedule,
    }
    written = rf.write_replay(out_dir, files)
    return {
        "scenario": name,
        "out_dir": str(out_dir),
        "files": written,
        "events": len(event_rows),
        "messages": len(messages),
        "transcript_lines": len(transcript),
        "duration_ms": duration,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scenario", required=True, choices=[*SCENARIO_NAMES, "all"])
    parser.add_argument("--out-root", type=Path, help="default: web/public/replays/twilio")
    args = parser.parse_args(argv)
    names = SCENARIO_NAMES if args.scenario == "all" else [args.scenario]
    for name in names:
        r = run_scenario(name, args.out_root)
        print(
            f"{name}: {r['events']} events, {r['messages']} messages, "
            f"{r['transcript_lines']} transcript lines, {r['duration_ms'] / 1000:.0f}s -> {r['out_dir']}"  # noqa: E501
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
