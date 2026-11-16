"""Builders for the replay contract files, shared by capture.py and simulate.py.

Folder: web/public/replays/twilio/<scenario>/ with meta.json, events.json, messages.json,
transcript.json (calls only), schedule.json and optionally audio.mp3. See LEDGER.md.
"""

import json
import re
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from sqlmodel import Session, select

from app.config import BASE_DIR
from app.models import Appointment, Event, Patient, Provider, Slot
from app.timeutil import spoken_time, to_local
from app.twilio.models import SmsConversation, SmsMessage, VoiceTurn

REPLAY_ROOT = BASE_DIR.parent / "web" / "public" / "replays" / "twilio"
WORDS_PER_SECOND = 2.6

SCENARIOS: dict[str, dict] = {
    "sms-reschedule": {
        "title": "Reminder text, reschedule in a short chat",
        "story": (
            "A patient gets a friendly reminder, says she cannot make it, and chats with the AI "
            "agent. It checks her coverage, preferences and the clinic, offers times, moves the "
            "visit, then sends the confirmation, calendar invite, care-team note and chart update."
        ),
        "metric": "No-show rate: reschedules by text instead of silent no-shows",
        "talking_points": [
            "No reply codes: the patient answers in her own words and the agent works out what to do.",  # noqa: E501
            "The agent runs the full checklist of tools, and every booking step uses an idempotency key from the message ID.",  # noqa: E501
            "Consent is checked before every outbound text, and STOP is recorded as revoked consent.",  # noqa: E501
        ],
        "schedule_title": "Family medicine schedule, Dr. X",
    },
    "waitlist-backfill": {
        "title": "A cancellation fills itself from the waitlist",
        "story": (
            "A patient cancels by text, up to five waitlisted patients are offered the opening, "
            "the first YES is booked and the next YES is told it is filled."
        ),
        "metric": "Recovered revenue: cancelled slots refilled within minutes",
        "talking_points": [
            "The cancellation event drives the offers, so no one on the front desk has to make calls.",  # noqa: E501
            "First YES wins at the database, not in application code, so two fast replies cannot double-book.",  # noqa: E501
            "The patient who loses the race stays on the waitlist and is told so plainly.",
        ],
        "schedule_title": "Family medicine schedule, Dr. X",
    },
    "call-me-continuity": {
        "title": "Text, then a call that already knows the context",
        "story": (
            "A patient starts rescheduling by text, asks for a call, and the AI agent calls with "
            "the text thread as context, verifies identity, and finishes the booking with the same "
            "tools."
        ),
        "metric": "Scheduling calls handled without a human",
        "talking_points": [
            "One conversation ID follows the patient from SMS to voice, so nobody repeats themselves.",  # noqa: E501
            "The agent verifies name and date of birth before it shares or changes anything.",
            "The agent uses the same scheduling tools as the text flow, with an urgent-symptom handoff to the front desk.",  # noqa: E501
        ],
        "schedule_title": "Family medicine schedule, Dr. X",
    },
}

LABELLED_EVENTS = {"appointment.booked", "waitlist.claimed"}
PHONE_RE = re.compile(r"(?<!\w)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)")
ACCOUNT_SID_RE = re.compile(r"\bAC[0-9a-fA-F]{32}\b")


class Scrubber:
    """Maps every phone number to a stable (555) 01x-xxxx form, per run."""

    def __init__(self) -> None:
        self.seen: dict[str, str] = {}

    def _phone(self, match: re.Match) -> str:
        digits = re.sub(r"\D", "", match.group(0))[-10:]
        if digits not in self.seen:
            n = len(self.seen)
            self.seen[digits] = f"(555) 01{n % 10}-{1000 + n * 111:04d}"
        return self.seen[digits]

    def text(self, value: str) -> str:
        return ACCOUNT_SID_RE.sub(
            "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", PHONE_RE.sub(self._phone, value)
        )

    def json(self, obj) -> str:
        return self.text(json.dumps(obj, indent=2))


def patient_label(patient: Patient) -> str:
    return f"{patient.first_name} {patient.last_name[:1]}."


def make_t_ms(t0: datetime) -> Callable[[datetime], int]:
    return lambda t: max(0, int((t - t0).total_seconds() * 1000))


# ---------- builders ----------


def build_events(
    events: list[Event], t_ms: Callable[[datetime], int], session: Session | None = None
) -> list[dict]:
    out = []
    for e in events:
        payload = dict(e.payload or {})
        if session and e.type in LABELLED_EVENTS and isinstance(payload.get("patient_id"), int):
            patient = session.get(Patient, payload["patient_id"])
            if patient:  # lets the player relabel a schedule row when it changes hands
                payload["patient_label"] = patient_label(patient)
        out.append(
            {
                "t_ms": t_ms(e.t),
                "type": e.type,
                "component": e.component,
                "label": e.label,
                "payload": payload,
            }
        )
    return out


def build_messages(session: Session, conversation_ids: list[str], t_ms) -> list[dict]:
    rows = session.exec(
        select(SmsMessage)
        .where(SmsMessage.conversation_id.in_(conversation_ids), SmsMessage.status != "blocked")
        .order_by(SmsMessage.t, SmsMessage.id)
    ).all()
    out = []
    for row in rows:
        patient = session.get(Patient, row.patient_id) if row.patient_id else None
        label = patient_label(patient) if patient else "Unknown"
        entry = {"t_ms": t_ms(row.t), "direction": row.direction}
        if row.direction == "inbound":
            entry["from_label"] = label
        else:
            entry["from_label"] = "Lakeshore Family Health"
            entry["to_label"] = label  # extra field: which patient's thread (not in the contract)
        entry["body"] = row.body
        out.append(entry)
    return out


def related_conversations(session: Session, conversation_id: str) -> list[str]:
    """The conversation plus the own conversation of every patient offered one of its slots."""
    ids = [conversation_id]
    offered = session.exec(
        select(Event).where(
            Event.conversation_id == conversation_id, Event.type == "waitlist.offered"
        )
    ).all()
    for ev in offered:
        state = session.exec(
            select(SmsConversation).where(
                SmsConversation.patient_id == ev.payload.get("patient_id")
            )
        ).first()
        if state and state.conversation_id not in ids:
            ids.append(state.conversation_id)
    return ids


def events_for(session: Session, conversation_ids: list[str]) -> list[Event]:
    return list(
        session.exec(
            select(Event)
            .where(Event.conversation_id.in_(conversation_ids))
            .order_by(Event.t, Event.id)
        ).all()
    )


def normalize(events: list[dict], *others: list[dict]) -> int:
    """Shift every list so the earliest t_ms across all of them is 0. Returns the shift."""
    starts = [item["t_ms"] for items in (events, *others) for item in items]
    shift = min(starts) if starts else 0
    for items in (events, *others):
        for item in items:
            item["t_ms"] -= shift
            if "end_ms" in item:
                item["end_ms"] -= shift
    return shift


def _speech_ms(text: str) -> int:
    return int(len(text.split()) / WORDS_PER_SECOND * 1000)


def build_transcript(
    session: Session, conversation_ids: list[str], events: list[Event], t_ms
) -> list[dict]:
    from datetime import timedelta

    out: list[dict] = []
    for ev in events:
        if ev.type == "call.started" and ev.payload.get("greeting"):
            start = t_ms(ev.t)
            out.append({"t_ms": start, "end_ms": start + _speech_ms(ev.payload["greeting"]),
                        "speaker": "agent", "text": ev.payload["greeting"]})  # fmt: skip
    turns = session.exec(
        select(VoiceTurn)
        .where(VoiceTurn.conversation_id.in_(conversation_ids))
        .order_by(VoiceTurn.turn)
    ).all()
    for turn in turns:
        first_token = turn.t - timedelta(milliseconds=turn.gen_ms)
        prompt = first_token - timedelta(milliseconds=turn.latency_ms)
        said_end = t_ms(prompt)
        said_start = max(0, said_end - _speech_ms(turn.caller_text) - 400)
        out.append({"t_ms": said_start, "end_ms": said_end, "speaker": "patient",
                    "text": turn.caller_text})  # fmt: skip
        agent_start = t_ms(first_token)
        agent_end = agent_start + max(int(turn.gen_ms), _speech_ms(turn.agent_text))
        if turn.agent_text.strip():
            out.append({"t_ms": agent_start, "end_ms": agent_end, "speaker": "agent",
                        "text": turn.agent_text})  # fmt: skip
    out.sort(key=lambda x: x["t_ms"])
    # Speech cannot overlap the previous line; nudge starts forward when it would.
    for prev, cur in zip(out, out[1:], strict=False):
        if cur["t_ms"] < prev["end_ms"]:
            prev["end_ms"] = max(prev["t_ms"] + 200, cur["t_ms"])
    return out


def _slot_ids(events: list[Event]) -> tuple[set[int], set[int], set[int], set[int]]:
    """(involved, became_booked, freed, patients) slot and patient ids from event payloads."""
    involved: set[int] = set()
    became_booked: set[int] = set()
    freed: set[int] = set()
    people: set[int] = set()
    for e in events:
        p = e.payload or {}
        if e.type in ("slot.held", "appointment.booked", "appointment.cancelled",
                      "appointment.rescheduled", "waitlist.offered", "waitlist.claimed"):  # fmt: skip  # noqa: E501
            for key in ("slot_id", "old_slot_id"):
                if isinstance(p.get(key), int):
                    involved.add(p[key])
            if isinstance(p.get("patient_id"), int):
                people.add(p["patient_id"])
        if e.type in ("appointment.booked", "waitlist.claimed") and isinstance(
            p.get("slot_id"), int
        ):
            became_booked.add(p["slot_id"])
        if e.type == "appointment.rescheduled":
            became_booked.add(p["slot_id"])
            freed.add(p["old_slot_id"])
        if e.type == "appointment.cancelled" and isinstance(p.get("slot_id"), int):
            freed.add(p["slot_id"])
    return involved, became_booked, freed, people


def build_schedule(session: Session, events: list[Event], title: str) -> dict:
    """Rows around the involved slots as they were before the first event."""
    involved, became_booked, freed, people = _slot_ids(events)
    rows: dict[int, Slot] = {}
    for slot_id in involved:
        slot = session.get(Slot, slot_id)
        if not slot:
            continue
        day = session.exec(
            select(Slot)
            .where(Slot.provider_id == slot.provider_id, Slot.local_date == slot.local_date)
            .order_by(Slot.start)
        ).all()
        i = next(k for k, s in enumerate(day) if s.id == slot.id)
        for s in day[max(0, i - 2) : i + 3]:
            rows[s.id] = s
    # Appointment owners per slot: the active one now, and the cancelled ones from the run.
    owner: dict[int, int] = {}
    for appt in session.exec(
        select(Appointment).where(Appointment.slot_id.in_(list(rows) or [0]))
    ).all():
        if appt.status != "cancelled" or appt.slot_id in freed:
            owner.setdefault(appt.slot_id, appt.patient_id)
    active_now = {
        a.slot_id
        for a in session.exec(
            select(Appointment).where(
                Appointment.slot_id.in_(list(rows) or [0]), Appointment.status != "cancelled"
            )
        ).all()
    }
    multi_day = len({s.local_date for s in rows.values()}) > 1
    out = []
    for slot in sorted(rows.values(), key=lambda s: s.start):
        if slot.id in freed:
            booked = True
        elif slot.id in became_booked:
            booked = False
        else:
            booked = slot.id in active_now
        label, status = "Open", "open"
        if booked:
            status = "booked"
            pid = owner.get(slot.id)
            label = "Booked"
            if pid in people:
                label = patient_label(session.get(Patient, pid))
        provider = session.get(Provider, slot.provider_id)
        loc = to_local(slot.start)
        day = f"{loc:%a %b} {loc.day} " if multi_day else f"{loc:%a} "
        out.append({
            "slot_id": slot.id,
            "time": f"{day}{spoken_time(loc)}",
            "start": loc.isoformat(timespec="minutes"),
            "provider": f"Dr. {provider.last_name}",
            "label": label,
            "status": status,
        })  # fmt: skip
    return {"title": title, "rows": out}


def build_meta(scenario: str, duration_ms: int, simulated: bool, has_schedule: bool) -> dict:
    info = SCENARIOS.get(scenario, {})
    meta = {
        "scenario": scenario,
        "title": info.get("title", scenario),
        "story": info.get("story", ""),
        "metric": info.get("metric", ""),
        "talking_points": info.get("talking_points", []),
        "simulated": simulated,
        "duration_ms": duration_ms,
    }
    if has_schedule and info.get("schedule_title"):
        meta["schedule_title"] = info["schedule_title"]
    return meta


def write_replay(out_dir: Path, files: dict[str, object], audio: bytes | None = None) -> list[str]:
    """Write each file as scrubbed JSON; one Scrubber per replay keeps numbers consistent."""
    out_dir.mkdir(parents=True, exist_ok=True)
    scrub = Scrubber()
    written = []
    for name, obj in files.items():
        if obj is None:
            continue
        (out_dir / name).write_text(scrub.json(obj) + "\n")
        written.append(name)
    if audio:
        (out_dir / "audio.mp3").write_bytes(audio)
        written.append("audio.mp3")
    return written


def duration_of(*collections: list[dict]) -> int:
    ends = [0]
    for items in collections:
        for item in items:
            ends.append(item.get("end_ms", item["t_ms"]))
    return max(ends) + 3000
