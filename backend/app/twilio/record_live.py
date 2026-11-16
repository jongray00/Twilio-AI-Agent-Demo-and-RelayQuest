"""Record the Presentation replays from REAL runs of the conversational agents (capture mode).

python -m app.twilio.record_live --scenario {sms-reschedule,call-me-continuity|all}

Spends Anthropic tokens (ANTHROPIC_API_KEY from backend/.env) and nothing else. Each scenario
runs on a fresh temporary database (never data/lakeshore.db) with a FakeGateway, so no text is
sent and no call is placed. The real FastAPI routes, the shared 16-tool agent, the core tool
services and the Conversation Relay WebSocket loop all execute; only the Twilio edges are
replaced (signature checks overridden inside the run, REST sends captured). The patient's lines
are scripted, the agent's words and tool calls are whatever the model did. Times are the real
wall clock, with a human pause before each patient line so the pacing reads naturally.

meta.json says `simulated: true` because Twilio itself is not involved (no real carrier, no
real phone), exactly like simulate.py; the player labels it a simulated run.
"""

import argparse
import json
import logging
import os
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from xml.etree import ElementTree

from fastapi.testclient import TestClient

from app import db
from app.llm import adapter
from app.models import Patient
from app.timeutil import utcnow
from app.twilio import gateway as gateway_mod
from app.twilio import replay_files as rf
from app.twilio.fakes import FakeGateway
from app.twilio.signature import allow_ws, form_params, verify_twilio_signature, verify_ws_signature
from app.twilio.simulate import (
    MARIA,
    Sim,
    Timeline,
    count_events,
    maria_appointment_id,
    seed_fresh,
    sms_conv,
    wait_for,
)

SCENARIO_NAMES = ["sms-reschedule", "call-me-continuity"]
ENV_KEYS = ["LAKESHORE_DB", "ADMIN_TOKEN", "PUBLIC_BASE_URL", "TWILIO_AUTH_TOKEN",
            "FRONT_DESK_PHONE"]  # fmt: skip
log = logging.getLogger("record_live")


def pause(seconds: float) -> None:
    time.sleep(seconds)


def read_pause(text: str, floor: float = 4.0) -> None:
    """A patient reads a text (about 3.5 words a second) and types a reply."""
    pause(max(floor, len(text.split()) / 3.5 + 3.0))


def listen_pause(spoken: str, floor: float = 3.0) -> None:
    """The caller hears the agent finish speaking (about 2.6 words a second), then answers."""
    pause(max(floor, len(spoken.split()) / rf.WORDS_PER_SECOND + 1.2))


# ---------- scenarios ----------


class Texter:
    """Patient side of a text thread: send a line, return what the agent texted back."""

    def __init__(self, sim: Sim, patient_id: int) -> None:
        self.sim, self.patient_id = sim, patient_id

    def say(self, body: str) -> str:
        twiml = self.sim.inbound(self.patient_id, body)
        reply = (ElementTree.fromstring(twiml).findtext("Message") or "").strip()
        print(f"  PATIENT: {body}\n  AGENT:   {reply}")
        return reply


def start_reminder(sim: Sim) -> str:
    sim.reminder(maria_appointment_id())
    sent = sim.new_outbound()
    sim.status([m["sid"] for m in sent], "sent")
    pause(1.2)
    sim.status([m["sid"] for m in sent], "delivered")
    body = sent[0]["body"]
    print(f"  REMINDER: {body}")
    return body


def run_sms_reschedule(sim: Sim) -> str:
    reminder = start_reminder(sim)
    texter = Texter(sim, MARIA)
    read_pause(reminder, 8.0)
    reply = texter.say("Hi, I can't make that time anymore. Can we move it to early next week?")
    read_pause(reply)
    reply = texter.say("The second one works for me.")
    read_pause(reply)
    reply = texter.say("Yes please, go ahead.")
    read_pause(reply, 5.0)
    texter.say("Perfect, thank you!")
    pause(4.0)
    return sms_conv()


def run_call_me(sim: Sim) -> str:
    reminder = start_reminder(sim)
    texter = Texter(sim, MARIA)
    read_pause(reminder, 8.0)
    reply = texter.say("Hi, I can't make that time anymore. Can I move it to early next week?")
    read_pause(reply)
    reply = texter.say("Actually, could you call me instead? Easier to talk it through.")
    conv = sms_conv()
    assert len(sim.gw.calls) == 1, "expected one outbound call"
    read_pause(reply, 3.0)
    run_call(sim, conv)
    deliver_new(sim)
    return conv


def run_call(sim: Sim, conv: str) -> None:
    with db.new_session() as s:
        phone = s.get(Patient, MARIA).phone
        s.commit()
    call = sim.gw.calls[-1]
    path = call["url"].split("sim.example.test", 1)[1]
    r = sim.client.post(
        path,
        data={"CallSid": call["sid"], "To": phone, "From": "+15550100100",
              "Direction": "outbound-api"},
    )  # fmt: skip
    assert r.status_code == 200, r.text
    relay = ElementTree.fromstring(r.text).find("Connect/ConversationRelay")
    params = {p.get("name"): p.get("value") for p in relay.findall("Parameter")}
    assert params["conversation_id"] == conv
    greeting = relay.get("welcomeGreeting") or ""
    print(f"  CALL GREETING: {greeting}")
    setup = {"type": "setup", "callSid": call["sid"], "direction": "outbound-api",
             "customParameters": params}  # fmt: skip

    def turn(ws, words: str, n: int) -> str:
        ws.send_text(json.dumps({"type": "prompt", "voicePrompt": words, "lang": "en-US",
                                 "last": True}))  # fmt: skip
        tokens: list[str] = []
        while True:
            m = json.loads(ws.receive_text())
            if m["type"] == "text":
                tokens.append(m["token"])
                if m["last"]:
                    break
            elif m["type"] == "end":
                break
        wait_for(lambda: count_events(conv, "voice.turn") >= n, "voice.turn event", 60)
        said = "".join(tokens)
        print(f"  CALLER:  {words}\n  AGENT:   {said}")
        return said

    lines = [
        "Hi, yes, I texted about moving my appointment to early next week.",
        "The first one is good.",
        "Yes, please do.",
        "No, that's all. Thank you!",
    ]
    with sim.client.websocket_connect("/twilio/relay") as ws:
        ws.send_text(json.dumps(setup))
        wait_for(lambda: count_events(conv, "call.started") == 1, "call.started event")
        listen_pause(greeting, 4.0)
        said = ""
        for n, words in enumerate(lines, 1):
            if n > 1:
                listen_pause(said)
            said = turn(ws, words, n)
        pause(2.0)


def deliver_new(sim: Sim) -> None:
    batch = sim.new_outbound()
    if batch:
        sim.status([m["sid"] for m in batch], "sent")
        pause(1.0)
        sim.status([m["sid"] for m in batch], "delivered")


RUNNERS: dict[str, Callable[[Sim], str]] = {
    "sms-reschedule": run_sms_reschedule,
    "call-me-continuity": run_call_me,
}


# ---------- harness ----------


def record(name: str, out_root: Path | None = None) -> dict:
    from app.main import app
    from app.twilio import simulate

    saved_env = {k: os.environ.get(k) for k in ENV_KEYS}
    saved_gw = gateway_mod.get_gateway()
    out_dir = (out_root or rf.REPLAY_ROOT) / name
    with tempfile.TemporaryDirectory(prefix="lakeshore-record-") as tmp:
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
            adapter._client = None  # the cached async client is bound to one event loop
            app.dependency_overrides[verify_twilio_signature] = form_params
            app.dependency_overrides[verify_ws_signature] = allow_ws
            tl = Timeline()
            with TestClient(app) as client:
                sim = simulate.Sim(client, gw, tl, paced=False)
                conv = RUNNERS[name](sim)
                time.sleep(0.5)
            result = write_files(name, conv, out_dir)
        finally:
            app.dependency_overrides.pop(verify_twilio_signature, None)
            app.dependency_overrides.pop(verify_ws_signature, None)
            gateway_mod.set_gateway(saved_gw)
            adapter._client = None
            for key, value in saved_env.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
            db.reset_engine()
    return result


def write_files(name: str, conv: str, out_dir: Path) -> dict:
    info = rf.SCENARIOS[name]
    with db.new_session() as session:
        convs = rf.related_conversations(session, conv)
        events = rf.events_for(session, convs)
        t0 = events[0].t
        t_ms = rf.make_t_ms(t0)
        event_rows = rf.build_events(events, t_ms, session)
        messages = rf.build_messages(session, convs, t_ms)
        transcript = rf.build_transcript(session, convs, events, t_ms)
        schedule = rf.build_schedule(session, events, info["schedule_title"])
        session.commit()
    rf.normalize(event_rows, messages, transcript)
    duration = rf.duration_of(event_rows, messages, transcript)
    files = {
        "meta.json": rf.build_meta(name, duration, True, bool(schedule["rows"])),
        "events.json": event_rows,
        "messages.json": messages,
        "transcript.json": transcript or None,
        "schedule.json": schedule,
    }
    written = rf.write_replay(out_dir, files)
    tools = [e["label"] for e in event_rows if e["type"] == "tool.called"]
    return {"scenario": name, "out_dir": str(out_dir), "files": written, "tools": tools,
            "events": len(event_rows), "messages": len(messages),
            "transcript_lines": len(transcript), "duration_ms": duration,
            "recorded_at": utcnow().isoformat()}  # fmt: skip


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scenario", required=True, choices=[*SCENARIO_NAMES, "all"])
    parser.add_argument("--out-root", type=Path, help="default: web/public/replays/twilio")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.WARNING)
    for name in SCENARIO_NAMES if args.scenario == "all" else [args.scenario]:
        print(f"\n=== {name} ===")
        r = record(name, args.out_root)
        print(
            f"{name}: {r['events']} events, {r['messages']} messages, "
            f"{r['transcript_lines']} transcript lines, {r['duration_ms'] / 1000:.0f}s"
        )
        print("tool.called: " + " ".join(r["tools"]))
        print(f"-> {r['out_dir']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
