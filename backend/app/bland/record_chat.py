"""Record a replay from a REAL Pathway Chat run (no phone call, /v1/calls is never used).

python -m app.bland.record_chat start  --state S.json [--patient maria|james]
python -m app.bland.record_chat say    --state S.json "I'd like to book a follow up"
python -m app.bland.record_chat finish --state S.json --scenario inbound-booking [--out-root DIR]

`start` signs the patient in and opens a chat on the live pathway the same way the Interactive
page does (verified row, audited record read, request_data), and stores the greeting; each
`say` sends one patient line and stores Bland's reply and the node it ended on (with wall-clock
times); `finish` reads the events the pathway's tool calls wrote to this backend's database
under the chat id (the backend must be running and reachable through PUBLIC_BASE_URL while the
chat runs) and writes meta/events/transcript/schedule JSON, phone-scrubbed, in the replay
contract.

Chat is text, so the replay clock is built here: the patient speaks for a natural time after the
agent's previous line, then the real round trip (Bland latency plus every tool call, with their
real offsets) plays out, then the agent speaks its reply. Bland's node name after each reply is
added as a pathway.node event. Reset demo state afterwards (POST /bland/interactive/reset).
"""

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

from app.bland import live_state
from app.bland.api import Bland
from app.bland.scenario_meta import SCENARIOS, metric_for
from app.bland.scrub import scrub
from app.bland.simulate import REPLAY_ROOT, schedule
from app.config import demo_patient_phone, demo_waitlist_phone
from app.timeutil import utcnow

AGENT_WPS, PATIENT_WPS = 2.6, 2.4  # words per second when speaking
THINK_MS = 1300  # the patient's pause after the agent stops


def speech_ms(text: str, wps: float) -> int:
    return int(max(len(text.split()) / wps, 1.0) * 1000)


def _turn(data: dict, patient: str | None, sent: datetime, got: datetime) -> dict:
    lines = [t for t in data.get("assistant_responses") or [] if isinstance(t, str) and t.strip()]
    return {
        "patient": patient,
        "agent": lines,
        "node": data.get("current_node_name"),
        "completed": bool(data.get("completed")),
        "sent": sent.isoformat(),
        "got": got.isoformat(),
    }


def load(path: Path) -> dict:
    return json.loads(path.read_text())


def save(path: Path, state: dict) -> None:
    path.write_text(json.dumps(state, indent=2))


def show(turn: dict) -> None:
    if turn["patient"]:
        print(f"PATIENT: {turn['patient']}")
    for line in turn["agent"]:
        print(f"AGENT: {line}")
    print(f"[node: {turn['node']}  completed: {turn['completed']}]")


def build(state: dict, scenario: str) -> dict:
    """Replay files from the stored turns plus the backend's events for this chat."""
    from app.db import new_session
    from app.services.events import list_events

    chat_id = state["chat_id"]
    with new_session() as s:
        rows = list_events(s, chat_id)
        s.commit()

    # Replay clock: one window per turn, [send_wall, got_wall] mapped to [send_ms, got_ms].
    windows, transcript, node_events = [], [], []
    cursor = 0
    for i, turn in enumerate(state["turns"]):
        sent = datetime.fromisoformat(turn["sent"])
        got = datetime.fromisoformat(turn["got"])
        if turn["patient"]:
            start = cursor + THINK_MS if i else cursor
            end = start + speech_ms(turn["patient"], PATIENT_WPS)
            transcript.append({"t_ms": start, "end_ms": end, "speaker": "patient",
                               "text": turn["patient"]})  # fmt: skip
            send_ms = end
        else:
            send_ms = cursor
        got_ms = send_ms + int((got - sent).total_seconds() * 1000)
        windows.append((sent, got, send_ms, got_ms))
        at = got_ms
        for line in turn["agent"]:
            end = at + speech_ms(line, AGENT_WPS)
            transcript.append({"t_ms": at, "end_ms": end, "speaker": "agent", "text": line})
            at = end + 250
        cursor = max(at, got_ms)
        if turn["node"]:
            node_events.append({"t_ms": got_ms, "type": "pathway.node", "component": "llm-pathways",
                                "label": turn["node"], "payload": {"node": turn["node"]}})  # fmt: skip  # noqa: E501

    def replay_ms(wall: datetime) -> int:
        chosen = windows[0]
        for w in windows:
            if w[0] <= wall:
                chosen = w
        sent, got, send_ms, got_ms = chosen
        return send_ms + min(max(int((wall - sent).total_seconds() * 1000), 0), got_ms - send_ms)

    events = [{"t_ms": 0, "type": "call.started", "component": "bland-tools",
               "label": "Chat started", "payload": {"direction": "inbound", "channel": "chat"}}]  # fmt: skip  # noqa: E501
    for e in rows:
        if e.type in ("call.started", "pathway.node"):  # built here from the chat turns instead
            continue
        events.append({"t_ms": replay_ms(e.t), "type": e.type, "component": e.component,
                       "label": e.label, "payload": e.payload or {}})  # fmt: skip
    events += node_events
    events.sort(key=lambda e: e["t_ms"])
    transcript.sort(key=lambda t: t["t_ms"])

    slot = next(
        (e["payload"].get("slot_id") for e in events
         if e["type"] in ("appointment.booked", "appointment.rescheduled", "slot.held")
         and e["payload"].get("slot_id")),
        None,
    )  # fmt: skip
    if slot is None:  # nothing booked: anchor on the first time find_slots offered
        for e in events:
            offered = (
                (e["payload"].get("result") or {}).get("slots")
                if e["label"] == "find_slots"
                else None
            )
            if offered:
                slot = offered[0]["slot_id"]
                break
    if slot is None:
        raise SystemExit("No slot id in the events to anchor the schedule.")
    sched = schedule([chat_id], slot)
    copy = SCENARIOS[scenario]
    duration = max([e["t_ms"] for e in events] + [t["end_ms"] for t in transcript]) + 2500
    meta = {
        "scenario": scenario,
        "title": copy["title"],
        "story": copy["story"],
        "metric": metric_for(scenario, events),
        "talking_points": copy["talking_points"],
        "simulated": True,
        "duration_ms": duration,
        "schedule_title": sched["title"],
    }
    return {"meta": meta, "events": events, "transcript": transcript, "schedule": sched}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name in ("start", "say", "finish"):
        p = sub.add_parser(name)
        p.add_argument("--state", type=Path, required=True)
        if name == "start":
            p.add_argument("--patient", choices=["maria", "james"], default="maria")
        if name == "say":
            p.add_argument("message")
        if name == "finish":
            p.add_argument("--scenario", required=True, choices=list(SCENARIOS))
            p.add_argument("--out-root", type=Path, default=REPLAY_ROOT)
    args = parser.parse_args(argv)
    client = Bland()
    if args.cmd == "start":
        from app.bland.interactive import open_signed_in_chat
        from app.db import new_session
        from app.models import Patient
        from app.services.demo_state import DEMO_PATIENTS

        sent = utcnow()
        with new_session() as s:
            patient = s.get(Patient, DEMO_PATIENTS[args.patient])
            chat_id, data = open_signed_in_chat(s, client, live_state.load()["pathway_id"], patient)
        turn = _turn(data, None, sent, utcnow())
        save(args.state, {"chat_id": chat_id, "turns": [turn]})
        show(turn)
    elif args.cmd == "say":
        state = load(args.state)
        sent = utcnow()
        data = client.chat_send(state["chat_id"], args.message)
        turn = _turn(data, args.message, sent, utcnow())
        state["turns"].append(turn)
        save(args.state, state)
        show(turn)
    else:
        state = load(args.state)
        out = build(state, args.scenario)
        extra = (demo_patient_phone(), demo_waitlist_phone())
        folder = args.out_root / args.scenario
        folder.mkdir(parents=True, exist_ok=True)
        for fname in ("meta", "events", "transcript", "schedule"):
            (folder / f"{fname}.json").write_text(json.dumps(scrub(out[fname], extra), indent=2))
        tools = [e["label"] for e in out["events"] if e["type"] == "tool.called"]
        print(f"{len(out['events'])} events, {len(out['transcript'])} transcript lines -> {folder}")
        print("tool.called: " + " ".join(tools))
    return 0


if __name__ == "__main__":
    sys.exit(main())
