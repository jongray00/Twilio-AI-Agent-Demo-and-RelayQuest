"""Scripted, human-paced simulations that drive the REAL /bland/tools endpoints.

python -m app.bland.simulate --scenario {inbound-booking,urgent-escalation,reschedule-waitlist|all}

Each run uses a fresh temporary database (never data/lakeshore.db), the real routers and services,
and a scripted transcript. Only vendor I/O is mocked: there is no Bland call, so the transcript and
timings are scripted (meta.simulated = true). Events emitted while a step runs get
t_ms = the step's target time + their real offset inside that step.
No audio is produced.
"""

import argparse
import json
import os
import sys
import tempfile
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from sqlmodel import select

from app.bland import outbound
from app.bland.scenario_meta import SCENARIOS, metric_for
from app.bland.scrub import scrub
from app.config import CLINIC_TZ, demo_patient_phone, demo_waitlist_phone
from app.timeutil import spoken_time, utcnow

REPLAY_ROOT = Path(__file__).resolve().parents[3] / "web/public/replays/bland"
SECRET = "simulation-secret"
AGENT_WPS, PATIENT_WPS = 2.6, 2.4  # words per second when speaking
TOOL_LABELS = {"verify_patient", "find_slots", "hold_slot", "book", "list_appointments"}


@contextmanager
def sandbox():
    """Fresh DB, simulation secret, no API key, mocked outbound I/O; restore everything after."""
    from app import db
    from app.seed import seed

    saved = {k: os.environ.get(k) for k in ("LAKESHORE_DB", "BLAND_TOOL_SECRET", "BLAND_API_KEY")}
    tmp = tempfile.mkdtemp(prefix="lakeshore-sim-")
    path = str(Path(tmp) / "sim.db")
    os.environ["LAKESHORE_DB"] = path
    os.environ["BLAND_TOOL_SECRET"] = SECRET
    os.environ.pop("BLAND_API_KEY", None)
    db.reset_engine()
    engine = db.make_engine(path)
    seed(engine)
    engine.dispose()
    sent: list[dict] = []

    def fake_send(body: dict) -> dict:
        sent.append(body)
        return {"sent": True, "call_id": f"simulated-outbound-{len(sent)}"}

    local = datetime.now(CLINIC_TZ)
    while local.weekday() not in (1, 2, 3):  # Tue to Thu, 11 AM: inside the calling window
        local += timedelta(days=1)
    in_window = local.replace(hour=11, minute=0, second=0, microsecond=0)
    real = (outbound.send_call, outbound.now_local)
    outbound.send_call, outbound.now_local = fake_send, lambda: in_window
    try:
        from app.main import app

        with TestClient(app) as client:
            yield client, sent, path
    finally:
        outbound.send_call, outbound.now_local = real
        db.reset_engine()
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


class Sim:
    def __init__(self, client: TestClient):
        from app.models import Event

        self.client, self.Event = client, Event
        self.cursor = 0
        self.events: list[dict] = []
        self.transcript: list[dict] = []
        self.last_event_id = 0
        self.nodes: dict[str, list[str]] = {}
        self.inbound: dict[str, bool] = {}
        self.conv_ids: list[str] = []

    def marker(self, type_: str, component: str, label: str, payload: dict | None = None, at=None):
        self.events.append(
            {
                "t_ms": self.cursor if at is None else at,
                "type": type_,
                "component": component,
                "label": label,
                "payload": payload or {},
            }
        )

    def start(self, conv: str, direction: str, at: int | None = None):
        if at is not None:
            self.cursor = at
        self.conv_ids.append(conv)
        self.nodes[conv] = []
        self.inbound[conv] = direction == "inbound"
        self.marker(
            "call.started",
            "lakeshore-phone",
            f"{direction.title()} call connected",
            {"direction": direction, "call_id": conv},
        )
        self.cursor += 900

    def node(self, conv: str, name: str):
        self.nodes[conv].append(name)
        self.marker("pathway.node", "llm-pathways", name, {"node": name})

    def _say(self, speaker: str, text: str, wps: float, lead_s: float):
        self.cursor += int(lead_s * 1000)
        dur = int(max(len(text.split()) / wps, 1.0) * 1000)
        self.transcript.append(
            {"t_ms": self.cursor, "end_ms": self.cursor + dur, "speaker": speaker, "text": text}
        )
        self.cursor += dur

    def agent(self, text: str, lead_s: float = 0.35):
        self._say("agent", text, AGENT_WPS, lead_s)

    def patient(self, text: str, lead_s: float = 1.1):
        self._say("patient", text, PATIENT_WPS, lead_s)

    def tool(self, name: str, body: dict, filler: str | None = None) -> dict:
        if filler:
            self.agent(filler, 0.2)
        w0 = utcnow()
        r = self.client.post(f"/bland/tools/{name}", json=body, headers={"X-Tool-Secret": SECRET})
        assert r.status_code == 200, (name, r.status_code, r.text)
        self._absorb(self.cursor, w0)
        out = r.json()
        self.cursor += int(out.get("latency_ms", 100) + 450)  # latency plus the agent thinking
        return out

    def webhook(self, conv: str, started: datetime, transferred: bool = False):
        end_ms = self.cursor + 600
        rows = [t for t in self.transcript if t.get("conv") == conv]
        payload = {
            "call_id": conv,
            "completed": True,
            "status": "completed",
            "inbound": self.inbound[conv],
            "answered_by": "human",
            "corrected_duration": str(round(end_ms / 1000)),
            "pathway_tags": self.nodes[conv],
            "transferred_to": "+15550100102" if transferred else None,
            "summary": "Simulated call.",
            "transcripts": [
                {
                    "id": i,
                    "user": "assistant" if t["speaker"] == "agent" else "user",
                    "text": t["text"],
                    "created_at": (started + timedelta(milliseconds=t["t_ms"])).isoformat()
                    + "+00:00",
                }
                for i, t in enumerate(rows, 1)
            ],
        }
        w0 = utcnow()
        r = self.client.post(
            "/bland/webhook/post-call", params={"token": SECRET}, content=json.dumps(payload)
        )
        assert r.status_code == 200, r.text
        self._absorb(end_ms, w0)
        self.cursor = end_ms
        return r.json()

    def _absorb(self, target_ms: int, wall_start: datetime):
        from app import db

        with db.new_session() as s:
            rows = s.exec(
                select(self.Event).where(self.Event.id > self.last_event_id).order_by(self.Event.id)
            ).all()
            s.commit()
        for ev in rows:
            offset = max(int((ev.t - wall_start).total_seconds() * 1000), 0)
            self.events.append(
                {
                    "t_ms": target_ms + offset,
                    "type": ev.type,
                    "component": ev.component,
                    "label": ev.label,
                    "payload": ev.payload or {},
                }
            )
            self.last_event_id = ev.id


def tag(sim: Sim, conv: str, rows_from: int):
    for t in sim.transcript[rows_from:]:
        t["conv"] = conv


def verify(sim: Sim, conv: str, who: str = "Maria Lopez", dob="1988-04-12", spoken=None) -> dict:
    sim.node(conv, "Verify")
    sim.agent("Happy to help with that. Can I get your full name and date of birth?")
    sim.patient(spoken or "Maria Lopez, April twelfth, nineteen eighty-eight.")
    out = sim.tool(
        "verify_patient",
        {"call_id": conv, "name": who, "dob": dob},
        filler="One moment while I look that up.",
    )
    assert out["verified"], out
    return out


def intro(sim: Sim, conv: str, patient_line: str):
    sim.node(conv, "Greet")
    sim.agent(
        "Thanks for calling Lakeshore Family Health. I'm an AI assistant, and this call is "
        "recorded for quality and scheduling. How can I help you today?",
        lead_s=0.2,
    )
    sim.node(conv, "Identify")
    sim.patient(patient_line, lead_s=1.4)


def offer_two(sim: Sim, conv: str, **filters) -> dict:
    out = sim.tool(
        "find_slots",
        {"call_id": conv, "visit_type": "follow_up", **filters},
        filler="Let me check the schedule.",
    )
    assert out["count"] >= 2, out
    sim.node(conv, "Help: offer times")
    sim.agent(
        f"I have {out['option_1_display']}, or {out['option_2_display']}. Which works better?"
    )
    return out


def inbound_booking(sim: Sim, ctx: dict) -> None:
    conv = "bland-sim-inbound-booking"
    start = sim.cursor
    sim.start(conv, "inbound")
    intro(sim, conv, "Hi, I'd like to book a follow-up appointment.")
    verify(sim, conv)
    sim.node(conv, "Help")
    sim.agent("Thanks, Maria. Which clinic works best, and morning or afternoon?")
    sim.patient("Lakeshore North, in the afternoon please.")
    opts = offer_two(sim, conv, clinic="north", part_of_day="afternoon")
    ctx["slot"] = opts["option_1_slot_id"]
    sim.patient("The first one works for me.")
    sim.node(conv, "Help: confirm")
    held = sim.tool("hold_slot", {"call_id": conv, "slot_id": opts["option_1_slot_id"]})
    sim.agent(f"I've held {held['display']}. Shall I book it?")
    sim.patient("Yes, please.")
    sim.node(conv, "Help: confirm")
    done = sim.tool(
        "book",
        {
            "call_id": conv,
            "patient_id": 1,
            "slot_id": opts["option_1_slot_id"],
            "visit_type": "follow_up",
        },
        filler="Booking that now.",
    )
    sim.agent(f"You're all set for {done['display']}. Is there anything else?")
    sim.node(conv, "Wrap-up")
    sim.patient("No, that's everything. Thank you!")
    sim.agent("Thanks for calling Lakeshore. Have a great day.")
    tag(sim, conv, 0)
    ctx["calls"] = [(conv, start)]


def urgent_escalation(sim: Sim, ctx: dict) -> None:
    conv = "bland-sim-urgent-escalation"
    sim.start(conv, "inbound")
    intro(sim, conv, "Hi, I need to book a follow-up appointment.")
    verify(sim, conv)
    sim.node(conv, "Help")
    sim.agent("Thanks, Maria. Which clinic works best, and morning or afternoon?")
    sim.patient("Lakeshore North, mornings are better.")
    opts = offer_two(sim, conv, clinic="north", part_of_day="morning")
    ctx["slot"] = opts["option_1_slot_id"]
    sim.patient("Actually, hold on. I've been having chest pain since this morning.", lead_s=0.8)
    sim.node(conv, "Urgent symptoms")
    sim.agent(
        "If this is an emergency, please hang up and call 911 right now. "
        "I'm also connecting you to our front desk team.",
        lead_s=0.3,
    )
    sim.tool(
        "handoff",
        {
            "call_id": conv,
            "reason": "urgent_symptoms",
            "summary": "Caller reports chest pain while booking a follow-up; advised to call 911.",
        },
    )
    sim.node(conv, "Transfer (front desk)")
    sim.marker(
        "call.transferred",
        "warm-transfer",
        "Transfer (front desk)",
        {"to": "front desk", "mode": "warm", "summary_spoken": True},
    )
    sim.agent("Connecting you now. Please stay on the line.", lead_s=0.3)
    ctx["calls"] = [(conv, 0)]
    ctx["transferred"] = {conv}
    tag(sim, conv, 0)


def reschedule_waitlist(sim: Sim, ctx: dict, sent: list[dict], db_path: str) -> None:
    from app import db
    from app.models import Appointment, Slot

    conv = "bland-sim-reschedule"
    sim.start(conv, "inbound")
    intro(sim, conv, "Hi, I need to move my appointment.")
    verify(sim, conv)
    listed = sim.tool("list_appointments", {"call_id": conv, "patient_id": 1})
    sim.node(conv, "Help")
    sim.agent(f"I see {listed['appointment_1_display']}. Would you like to move it or cancel it?")
    sim.patient("Move it please. Mornings are better for me.")
    sim.node(conv, "Reschedule")
    with db.new_session() as s:
        appt = s.get(Appointment, listed["appointment_1_id"])
        day = s.get(Slot, appt.slot_id).local_date.isoformat()
        s.commit()
    ctx["slot"] = listed["appointment_1_slot_id"]
    opts = offer_two(sim, conv, provider="X", part_of_day="morning", after=day, before=day)
    sim.patient("The first one, please.")
    moved = sim.tool(
        "reschedule",
        {
            "call_id": conv,
            "appointment_id": listed["appointment_1_id"],
            "new_slot_id": opts["option_1_slot_id"],
        },
        filler="Moving that for you.",
    )
    sim.agent(f"Done. You're now booked for {moved['display']}. Anything else?")
    sim.node(conv, "Wrap-up")
    sim.patient("No, that's all. Thanks!")
    sim.agent("Thanks for calling Lakeshore. Have a great day.")
    tag(sim, conv, 0)
    first_calls = [(conv, 0)]
    sim.webhook(conv, utcnow() - timedelta(milliseconds=sim.cursor))  # Maria's post-call record

    offers = [b for b in sent if b["request_data"].get("first_name") == "James"]
    assert offers, "the reschedule should have queued an offer call for James"
    rd = offers[0]["request_data"]
    jconv = "bland-sim-waitlist-offer"
    mark = len(sim.transcript)
    sim.start(jconv, "outbound", at=sim.cursor + 2500)
    started = utcnow() - timedelta(milliseconds=sim.cursor)
    sim.node(jconv, "Greet")
    sim.agent(
        "Hi, this is the Lakeshore Family Health assistant, and this call is recorded. "
        "Am I speaking with James?",
        lead_s=0.2,
    )
    sim.patient("Yes, this is James.")
    sim.node(jconv, "Verify")
    sim.agent("Thanks. To confirm it's you, what's your full name and date of birth?")
    sim.patient("James Carter, September thirtieth, nineteen seventy-nine.")
    ok = sim.tool(
        "verify_patient",
        {"call_id": jconv, "name": "James Carter", "dob": "1979-09-30"},
        filler="One moment.",
    )
    assert ok["verified"]
    sim.node(jconv, "Waitlist offer")
    sim.agent(f"An earlier follow-up opened up: {rd['offer_display']}. Would you like it?")
    sim.patient("Yes, I'll take that one.")
    claimed = sim.tool(
        "claim_waitlist",
        {
            "call_id": jconv,
            "waitlist_entry_id": int(rd["waitlist_entry_id"]),
            "slot_id": int(rd["slot_id"]),
        },
        filler="Let me grab that for you.",
    )
    assert claimed["claimed"], claimed
    sim.agent(f"You're booked for {claimed['display']}. I've released your later visit.")
    sim.patient("Perfect, thank you.")
    sim.agent("Thanks, James. Goodbye.")
    tag(sim, jconv, mark)
    ctx["calls"] = first_calls + [(jconv, started)]


def schedule(sim_db_conv_ids: list[str], slot_id: int) -> dict:
    """The provider's day around `slot_id`, as it stood before the simulated calls."""
    from app import db
    from app.models import Appointment, Clinic, Patient, Provider, Slot

    with db.new_session() as s:
        slot = s.get(Slot, slot_id)
        provider = s.get(Provider, slot.provider_id)
        clinic = s.get(Clinic, slot.clinic_id)
        slots = s.exec(
            select(Slot)
            .where(Slot.provider_id == provider.id, Slot.local_date == slot.local_date)
            .order_by(Slot.start)
        ).all()
        rows = []
        for sl in slots:
            appt = s.exec(
                select(Appointment).where(
                    Appointment.slot_id == sl.id,
                    Appointment.conversation_id.not_in(sim_db_conv_ids),
                    Appointment.status != "cancelled",
                )
            ).first()
            label = ""
            if appt:
                p = s.get(Patient, appt.patient_id)
                label = f"{p.first_name} {p.last_name[0]}."
            from app.timeutil import to_local

            rows.append(
                {
                    "slot_id": sl.id,
                    "time": spoken_time(to_local(sl.start)),
                    "provider": f"Dr. {provider.last_name}",
                    "label": label,
                    "status": "booked" if appt else "open",
                }
            )
        s.commit()
    return {"title": f"Dr. {provider.last_name}, {clinic.name}", "rows": rows}


def run(name: str, out_root: Path = REPLAY_ROOT) -> dict:
    with sandbox() as (client, sent, path):
        sim = Sim(client)
        ctx: dict = {}
        if name == "reschedule-waitlist":
            reschedule_waitlist(sim, ctx, sent, path)
            started = ctx["calls"][1]
            sim.webhook(started[0], started[1])
        else:
            {"inbound-booking": inbound_booking, "urgent-escalation": urgent_escalation}[name](
                sim, ctx
            )
            conv, _ = ctx["calls"][0]
            sim.webhook(
                conv,
                utcnow() - timedelta(milliseconds=sim.cursor),
                conv in ctx.get("transferred", ()),
            )
        copy = SCENARIOS[name]
        sim.events.sort(key=lambda e: e["t_ms"])
        sim.transcript.sort(key=lambda t: t["t_ms"])
        for t in sim.transcript:
            t.pop("conv", None)
        duration = (
            max([e["t_ms"] for e in sim.events] + [t["end_ms"] for t in sim.transcript]) + 1500
        )
        sched = schedule(sim.conv_ids, ctx["slot"])
        meta = {
            "scenario": name,
            "title": copy["title"],
            "story": copy["story"],
            "metric": metric_for(name, sim.events),
            "talking_points": copy["talking_points"],
            "simulated": True,
            "duration_ms": duration,
            "schedule_title": sched["title"],
        }
        extra = (demo_patient_phone(), demo_waitlist_phone())
        folder = out_root / name
        folder.mkdir(parents=True, exist_ok=True)
        for fname, data in (
            ("meta", meta),
            ("events", sim.events),
            ("transcript", sim.transcript),
            ("schedule", sched),
        ):
            (folder / f"{fname}.json").write_text(json.dumps(scrub(data, extra), indent=2))
        return {
            "scenario": name,
            "folder": str(folder),
            "events": len(sim.events),
            "transcript_lines": len(sim.transcript),
            "duration_ms": duration,
            "schedule_rows": len(sched["rows"]),
            "metric": meta["metric"],
        }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scenario", required=True, choices=[*SCENARIOS, "all"])
    parser.add_argument("--out-root", type=Path, default=REPLAY_ROOT)
    args = parser.parse_args(argv)
    names = list(SCENARIOS) if args.scenario == "all" else [args.scenario]
    for name in names:
        print(json.dumps(run(name, args.out_root)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
