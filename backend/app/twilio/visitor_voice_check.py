"""Drive the WEBSITE VISITOR voice path (tac_agent.agent_turn) or chat path (interactive._text_turn, what
the Conversations webhook runs) with the REAL LLM and no phone.

python -m app.twilio.visitor_voice_check [--channel voice|chat|both] [--scenario reschedule|named-day|parking|medication|front-desk|all]

Never run by pytest. It spends Anthropic tokens and nothing else: a fresh temporary database (never
data/lakeshore.db) and a fake Twilio gateway (no SMS or calls). The visitor is signed in as their own
synthetic Maria clone exactly as a browser call is (client:visitor_<id>), so the system prompt, tools
and handoff rules are the ones a real visitor call gets. Exit code 1 when any check fails.
"""

import argparse
import asyncio
import os
import sys
import tempfile
import time
from pathlib import Path

from sqlmodel import select

from app import db
from app.llm import adapter
from app.models import Appointment, Handoff
from app.timeutil import to_local, utcnow
from app.services import visitors
from app.services.demo_state import store
from app.twilio import agent, interactive, tac_agent, web
from app.twilio import gateway as gateway_mod
from app.twilio.fakes import FakeGateway
from app.twilio.simulate import seed_fresh

VISITOR_ID = "check0000000000001"
VISITOR = f"client:visitor_{VISITOR_ID}"
FOLLOW_UPS = {"send_confirmation", "add_to_calendar", "notify_care_team", "update_ehr"}
CHECKLIST = {"check_insurance", "get_patient_preferences", "get_visit_type_rules", "get_clinic_info"}

SCENARIOS = {
    "reschedule": {
        "lines": ["Can I move my appointment?", "Tomorrow afternoon, any time.", "The first time you said works for me.",
                  "Yes, go ahead.", "Yes, please go ahead."],
        "expect": "moved",
    },
    "named-day": {
        "lines": ["Do you have anything next Thursday afternoon instead?", "The earliest one you mentioned, please.",
                  "Yes, go ahead.", "Yes, please go ahead."],
        "expect": "moved",
    },
    "parking": {"lines": ["Where do I park at Lakeshore North?"], "expect": "answered"},
    "medication": {"lines": ["Can I take ibuprofen with my blood pressure medicine?"], "expect": "handoff"},
    "front-desk": {"lines": ["Can I talk to someone at the front desk?"], "expect": "handoff"},
}


def record_tools(log: list):
    real = agent.llm_stream

    async def stream(messages, tools=None, system=None, **kw):
        async for ev in real(messages=messages, tools=tools, system=system, **kw):
            if ev["type"] == "tool_use":
                log.append({"name": ev["name"], "input": ev["input"]})
            yield ev

    return stream


async def run(name: str, channel: str) -> bool:
    spec = SCENARIOS[name]
    tools: list[dict] = []
    saved = agent.llm_stream
    agent.llm_stream = record_tools(tools)
    try:
        if channel == "voice":
            greeting, c = tac_agent.start_call(f"CAcheck{name.replace('-', '')}", VISITOR)
            patient_id, conv = c.host.patient_id, c.conv
        else:
            with db.new_session() as s:
                patient_id = visitors.get_or_create(s, VISITOR_ID, utcnow()).id
                sess = store.create(web.VENDOR, "web", "maria", patient_id=patient_id, identity=VISITOR[7:],
                                    visitor_id=VISITOR_ID)
                visitors.link_conversation(s, VISITOR_ID, sess.conversation_id)
            greeting, conv = "(chat: the visitor writes first)", sess.conversation_id
        with db.new_session() as s:
            before = s.exec(select(Appointment).where(Appointment.patient_id == patient_id,
                                                      Appointment.status == "booked")).first()
            before_slot = before.slot_id if before else None
        print(f"\n=== {channel} / {name} ===\nAva: {greeting}")
        took: list[float] = []
        for line in spec["lines"]:
            print(f"You: {line}")
            n, t0 = len(tools), time.perf_counter()
            if channel == "voice":
                reply = "".join([t async for t in tac_agent.agent_turn(c, line, time.perf_counter(), c.system)])
                handed = c.host.handoff
            else:
                with db.new_session() as s:
                    result = await interactive._text_turn(s, sess, line)
                reply = " ".join(r["text"] for r in result["replies"])
                with db.new_session() as s:
                    handed = bool(s.exec(select(Handoff).where(Handoff.conversation_id == conv)).first())
            took.append(time.perf_counter() - t0)
            print(f"Ava: {reply.strip()}")
            print(f"     tools: {[t['name'] for t in tools[n:]]}  ({took[-1]:.1f} s)")
            if handed or "reschedule" in [t["name"] for t in tools[n:]]:
                break
        with db.new_session() as s:
            after = s.exec(select(Appointment).where(Appointment.patient_id == patient_id,
                                                     Appointment.status == "booked")).first()
            handoffs = s.exec(select(Handoff).where(Handoff.conversation_id == conv)).all()
        names = [t["name"] for t in tools]
        today = to_local(utcnow()).date().isoformat()
        checks = {
            "had an upcoming visit to start from": before_slot is not None,
            "no search date before today": all(
                (t["input"].get(k) or "9999")[:10] >= today
                for t in tools if t["name"] == "find_slots" for k in ("after", "before")),
        }
        if spec["expect"] == "moved":
            checks["appointment moved"] = bool(after and after.slot_id != before_slot)
            checks["checklist before find_slots"] = CHECKLIST <= set(names[: names.index("find_slots")]) \
                if "find_slots" in names else False
            checks["all follow-ups after the change"] = FOLLOW_UPS <= set(names)
            checks["no handoff"] = not handoffs
        elif spec["expect"] == "answered":
            checks["no handoff"] = not handoffs
        else:
            checks["handed off to the front desk"] = bool(handoffs)
        print(f"  turn times: {', '.join(f'{x:.1f}s' for x in took)}")
        for k, ok in checks.items():
            print(f"  [{'PASS' if ok else 'FAIL'}] {k}")
        return all(checks.values())
    finally:
        agent.llm_stream = saved


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--scenario", default="all", choices=[*SCENARIOS, "all"])
    p.add_argument("--channel", default="voice", choices=["voice", "chat", "both"])
    a = p.parse_args()
    names = list(SCENARIOS) if a.scenario == "all" else [a.scenario]
    channels = ["chat", "voice"] if a.channel == "both" else [a.channel]
    results = {}
    for channel, name in [(ch, n) for ch in channels for n in names]:
        with tempfile.TemporaryDirectory(prefix="lakeshore-visitor-voice-") as tmp:
            os.environ["LAKESHORE_DB"] = str(Path(tmp) / "lakeshore.db")
            seed_fresh(os.environ["LAKESHORE_DB"])
            adapter._client = None  # the cached async client is bound to one event loop
            saved_gw = gateway_mod.get_gateway()
            gateway_mod.set_gateway(FakeGateway())
            try:
                results[f"{channel} / {name}"] = asyncio.run(run(name, channel))
            finally:
                gateway_mod.set_gateway(saved_gw)
                tac_agent._CALLS.clear()
                store.sessions.clear()
                db.reset_engine()
    print("\n" + "\n".join(f"{'PASS' if ok else 'FAIL'}  {n}" for n, ok in results.items()))
    sys.exit(0 if all(results.values()) else 1)


if __name__ == "__main__":
    main()
