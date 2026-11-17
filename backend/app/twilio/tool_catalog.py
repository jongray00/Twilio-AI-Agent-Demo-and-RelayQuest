"""Write the tool catalog the architecture page shows: every tool Ava can call, its inputs, what it
runs in the backend, and a REAL example input and output.

python -m app.twilio.tool_catalog            (writes web/app/twilio/(visitor)/architecture/tools.generated.json)

The examples come from running each tool through the website visitor's call path (tac_agent._execute,
the code a browser call runs) against a fresh temporary database with a fake Twilio gateway: nothing is
texted, called or sent, and data/lakeshore.db is never touched. Re-run it after changing a tool.
"""

import json
import os
import tempfile
from datetime import timedelta
from pathlib import Path

from app import db
from app.models import Patient
from app.timeutil import to_local, utcnow
from app.twilio import agent, tac_agent
from app.twilio import gateway as gateway_mod
from app.twilio.fakes import FakeGateway
from app.twilio.simulate import seed_fresh

OUT = Path(__file__).resolve().parents[3] / "web" / "app" / "twilio" / "(visitor)" / "architecture" / "tools.generated.json"
VISITOR = "client:visitor_catalog000000001"
# Links in the examples (the calendar invite) point at the hosted API, never a local tunnel.
PUBLIC_BASE = "https://api.competitive-analysis.34-134-124-65.sslip.io"

# Which group each tool belongs to, what it runs in the backend, and whether it writes (writes are
# idempotent on the message or call SID plus the tool call id, and every call writes an audit row).
GROUPS = ["Identity", "Look up", "Checklist", "Change a visit", "Follow-ups", "Hand off"]
META = {
    "verify_patient": ("Identity", "patients.verify_patient", False),
    "send_verification_code": ("Identity", "verify.start (Twilio Verify; simulated for website visitors)", False),
    "check_verification_code": ("Identity", "verify.check (Twilio Verify; simulated for website visitors)", False),
    "list_appointments": ("Look up", "patients.list_appointments", False),
    "find_slots": ("Look up", "scheduling.find_slots", False),
    "check_insurance": ("Checklist", "visit_support.check_insurance", False),
    "get_patient_preferences": ("Checklist", "visit_support.get_patient_preferences", False),
    "get_visit_type_rules": ("Checklist", "visit_support.get_visit_type_rules", False),
    "get_clinic_info": ("Checklist", "visit_support.get_clinic_info", False),
    "hold_slot": ("Change a visit", "scheduling.hold_slot", True),
    "book": ("Change a visit", "scheduling.book", True),
    "reschedule": ("Change a visit", "scheduling.reschedule", True),
    "cancel": ("Change a visit", "scheduling.cancel", True),
    "send_confirmation": ("Follow-ups", "visit_support.send_confirmation (on screen for website visitors)", True),
    "add_to_calendar": ("Follow-ups", "visit_support.add_to_calendar", False),
    "notify_care_team": ("Follow-ups", "visit_support.notify_care_team", True),
    "update_ehr": ("Follow-ups", "visit_support.update_ehr", True),
    "handoff_to_front_desk": ("Hand off", "engagement.handoff, then <Redirect> to the Studio front desk on a call", True),
}


def _inputs(schema: dict) -> list[dict]:
    req = set(schema.get("required") or [])
    return [{"name": k, "type": v.get("type", "string"), "required": k in req,
             **({"enum": v["enum"]} if "enum" in v else {}),
             **({"description": v["description"]} if "description" in v else {})}
            for k, v in (schema.get("properties") or {}).items()]  # fmt: skip


def _examples() -> dict[str, tuple[dict, dict]]:
    """Run every tool once, in the order a reschedule uses them, and keep each input and output."""
    _, c = tac_agent.start_call("CAcatalog", VISITOR)
    seen: dict[str, tuple[dict, dict]] = {}
    n = 0

    def run(name: str, args: dict, keep: bool = True) -> dict:
        nonlocal n
        n += 1
        out = tac_agent._execute(c, {"id": f"toolu_catalog{n}", "name": name, "input": args}, f"CAcatalog:{n}")
        if keep and name not in seen:
            seen[name] = (args, out)
        return out

    appt = run("list_appointments", {})["appointments"][0]
    vt, clinic = appt["visit_type"], "Lakeshore North"  # the model reads the clinic from "display"
    assert clinic in appt["display"], appt["display"]
    run("check_insurance", {"visit_type": vt})
    run("get_patient_preferences", {})
    run("get_visit_type_rules", {"visit_type": vt})
    run("get_clinic_info", {"clinic": clinic})
    day = to_local(utcnow()).date() + timedelta(days=3)
    while day.weekday() >= 5:
        day += timedelta(days=1)
    slots = run("find_slots", {"visit_type": vt, "clinic": clinic, "after": day.isoformat(),
                               "part_of_day": "afternoon"})["slots"]  # fmt: skip
    run("hold_slot", {"slot_id": slots[0]["slot_id"]})
    moved = run("reschedule", {"appointment_id": appt["appointment_id"], "new_slot_id": slots[0]["slot_id"]})
    aid = moved["appointment_id"]  # a reschedule books a new appointment row; follow-ups use its id
    run("send_confirmation", {"appointment_id": aid})
    run("add_to_calendar", {"appointment_id": aid})
    run("notify_care_team", {"appointment_id": aid, "note": "Visit moved at the patient's request."})
    run("update_ehr", {"appointment_id": aid})
    run("hold_slot", {"slot_id": slots[1]["slot_id"]}, keep=False)
    booked = run("book", {"slot_id": slots[1]["slot_id"], "visit_type": vt})
    run("cancel", {"appointment_id": booked["appointment_id"], "reason": "patient_request"})
    run("send_verification_code", {})
    run("check_verification_code", {"code": "123456"})
    # verify_patient is for a caller from an unknown number: run it unsigned-in, as such a call would.
    stranger = agent.Host(channel="voice")
    with db.new_session() as session:
        p = session.get(Patient, c.host.patient_id)
        who = {"name": f"{p.first_name} {p.last_name}", "dob": p.dob.isoformat()}
    seen["verify_patient"] = (who, agent.execute_tool(stranger, "verify_patient", who, "CAcatalog:v", c.conv))
    run("handoff_to_front_desk", {"reason": "medication question",
                                  "summary": "Asks whether ibuprofen is safe with her blood pressure medicine.",
                                  "urgent": False})  # fmt: skip
    return seen


def build() -> dict:
    with tempfile.TemporaryDirectory(prefix="lakeshore-catalog-") as tmp:
        os.environ["LAKESHORE_DB"] = str(Path(tmp) / "lakeshore.db")
        os.environ["PUBLIC_BASE_URL"] = PUBLIC_BASE
        seed_fresh(os.environ["LAKESHORE_DB"])
        saved = gateway_mod.get_gateway()
        gateway_mod.set_gateway(FakeGateway())
        try:
            examples = _examples()
        finally:
            gateway_mod.set_gateway(saved)
            tac_agent._CALLS.clear()
            db.reset_engine()
    chat = {t["name"] for t in agent.TOOLS}
    tools = []
    for t in tac_agent.TOOLS:
        group, calls, writes = META[t["name"]]
        ex_in, ex_out = examples[t["name"]]
        tools.append({
            "name": t["name"], "group": group, "description": t["description"],
            "channels": ["chat", "voice"] if t["name"] in chat else ["voice"],
            "calls": calls, "writes": writes, "inputs": _inputs(t["input_schema"]),
            "example": {"input": ex_in, "output": ex_out},
        })  # fmt: skip
    tools.sort(key=lambda x: GROUPS.index(x["group"]))
    return {"groups": GROUPS, "max_rounds": agent.MAX_TOOL_ROUNDS, "tools": tools}


def main() -> None:
    OUT.write_text(json.dumps(build(), indent=2, default=str) + "\n")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
