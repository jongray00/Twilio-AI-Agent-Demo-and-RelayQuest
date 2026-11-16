"""Operations metrics and display-safe event views, computed from events.

Vendor-neutral. A vendor module describes which conversations are its own with an OpsScope;
everything else here works from the Event table. Nothing returned from this module carries a phone
number or a date of birth: patients appear only as a label ("Maria L.") and events only keep a
short allow-list of display fields.
"""

import re
from collections.abc import Callable, Collection
from dataclasses import dataclass
from datetime import datetime
from statistics import median

from sqlmodel import Session, select

from app.models import Event, Patient
from app.services.events import iso_utc_ms

SAFE_PAYLOAD_KEYS = (
    "display",
    "old_display",
    "outcome",
    "reason",  # reduced to a short code by _reason_code
    "channel",
    "kind",
    "status",
    "allowed",
    "latency_ms",
    "tool",
    "ok",
    "count",
    "verified",
)
_PHONE = re.compile(r"\+?\d[\d\s().-]{8,}\d")
_DOB = re.compile(r"\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b")
_CODE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


@dataclass(frozen=True)
class OpsScope:
    """Which conversations belong to one front end: explicit ids, or events from its components."""

    name: str
    components: frozenset[str]
    conversation_ids: Callable[[Session], set[str]]

    def member_ids(self, session: Session) -> set[str]:
        ids = set(self.conversation_ids(session))
        if self.components:
            rows = session.exec(
                select(Event.conversation_id)
                .where(Event.component.in_(self.components), Event.conversation_id.is_not(None))
                .distinct()
            ).all()
            ids.update(r for r in rows if r)
        return ids

    def accepts(self, ev: dict, known: set[str], session: Session) -> bool:
        """Streaming check for one display event; `known` is a cache the caller keeps."""
        conv = ev.get("conversation_id")
        if not conv:
            return False
        if conv in known:
            return True
        if ev.get("component") in self.components:
            known.add(conv)
            return True
        known |= self.member_ids(session)
        return conv in known


def patient_label(patient: Patient) -> str:
    return f"{patient.first_name} {patient.last_name[:1]}."


def scrub(value):
    """Phone numbers and dates of birth never leave this module, whatever field they sit in."""
    if not isinstance(value, str):
        return value
    return _DOB.sub("[redacted]", _PHONE.sub("[redacted]", value))


def _tool_facts(e: Event, raw: dict) -> dict:
    """What a tool call did as plain fields (ok, count, verified, display), never the result."""
    result = raw.get("result") if isinstance(raw.get("result"), dict) else {}
    facts: dict = {"tool": e.label, "ok": bool(result.get("ok"))}
    if isinstance(result.get("count"), int):
        facts["count"] = result["count"]
    if isinstance(result.get("verified"), bool):
        facts["verified"] = result["verified"]
    if isinstance(result.get("display"), str):
        facts["display"] = scrub(result["display"])
    return facts


def _reason_code(value):
    """A reason shows only as a short code (urgent_symptoms); free text becomes "other"."""
    return value if isinstance(value, str) and _CODE.match(value) else "other"


def scoped_events(
    session: Session,
    scope: OpsScope,
    since: datetime | None = None,
    conversation_id: str | None = None,
    limit: int | None = None,
) -> list[Event]:
    """Events of the scope's conversations, oldest first. `limit` keeps the newest N."""
    ids = scope.member_ids(session)
    if conversation_id:
        ids &= {conversation_id}
    if not ids:
        return []
    q = select(Event).where(Event.conversation_id.in_(ids))
    if since is not None:
        q = q.where(Event.t > since)
    rows = list(session.exec(q.order_by(Event.t, Event.id)).all())
    return rows[-limit:] if limit else rows


def _patient_labels(session: Session, events: Collection[Event]) -> dict[str, str]:
    """conversation_id -> label of the conversation's owner (the first patient any event names).

    Only a fallback for events that name no patient themselves.
    """
    convs = {e.conversation_id for e in events if e.conversation_id}
    if not convs:
        return {}
    first: dict[str, int] = {}
    for e in session.exec(
        select(Event).where(Event.conversation_id.in_(convs)).order_by(Event.t, Event.id)
    ).all():
        pid = (e.payload or {}).get("patient_id")
        if e.conversation_id and isinstance(pid, int) and e.conversation_id not in first:
            first[e.conversation_id] = pid
    return {
        c: label for c, label in ((c, _label_of(session, pid)) for c, pid in first.items()) if label
    }


def _label_of(session: Session, patient_id: int | None) -> str | None:
    p = session.get(Patient, patient_id) if isinstance(patient_id, int) else None
    return patient_label(p) if p else None


def display_events(session: Session, events: list[Event]) -> list[dict]:
    """Events reduced to display-safe fields.

    Each event is labelled with the patient it names (patient_id in its own payload: the booked
    patient, or the target of a waitlist offer). Only events that name nobody fall back to the
    conversation's owner.
    """
    owners = _patient_labels(session, events)
    cache: dict[int, str | None] = {}
    out = []
    for e in events:
        raw = e.payload or {}
        payload = {k: scrub(v) for k, v in raw.items() if k in SAFE_PAYLOAD_KEYS}
        if e.type == "tool.result":
            payload.update(_tool_facts(e, raw))
        if "reason" in payload:
            payload["reason"] = _reason_code(raw.get("reason"))
        pid = raw.get("patient_id")
        if not isinstance(pid, int) and isinstance(raw.get("result"), dict):
            pid = raw["result"].get("patient_id")  # a tool result names its patient inside
        if isinstance(pid, int):
            if pid not in cache:
                cache[pid] = _label_of(session, pid)
            label = cache[pid]
        else:
            label = owners.get(e.conversation_id or "")
        if label:
            payload["patient_label"] = label
        out.append(
            {
                "id": e.id,
                "conversation_id": e.conversation_id,
                "t": iso_utc_ms(e.t),
                "type": e.type,
                "component": e.component,
                "label": scrub(e.label),
                "payload": payload,
            }
        )
    return out


def summary(
    session: Session, scope: OpsScope | Collection[str], since: datetime | None = None
) -> dict:
    """Counts from events since `since`, for a scope or an explicit set of conversation ids."""
    if isinstance(scope, OpsScope):
        events = scoped_events(session, scope, since)
    else:
        ids = set(scope)
        events = []
        if ids:
            q = select(Event).where(Event.conversation_id.in_(ids))
            if since is not None:
                q = q.where(Event.t > since)
            events = list(session.exec(q.order_by(Event.t, Event.id)).all())

    def count(type_: str) -> int:
        return sum(1 for e in events if e.type == type_)

    conversations = {e.conversation_id for e in events if e.conversation_id}
    handed_off = {e.conversation_id for e in events if e.type == "handoff.requested"}
    latencies = [
        e.payload["latency_ms"]
        for e in events
        if e.type == "tool.result" and isinstance((e.payload or {}).get("latency_ms"), int | float)
    ]
    contained = (
        round(100 * len(conversations - handed_off) / len(conversations), 1)
        if conversations
        else None
    )
    return {
        "since": iso_utc_ms(since) if since else None,
        "conversations": len(conversations),
        "booked": count("appointment.booked"),
        "rescheduled": count("appointment.rescheduled"),
        "cancelled": count("appointment.cancelled"),
        "waitlist_offered": count("waitlist.offered"),
        "waitlist_claimed": count("waitlist.claimed"),
        "handoffs": count("handoff.requested"),
        "contained_pct": contained,
        "p50_tool_latency_ms": round(median(latencies), 1) if latencies else None,
    }
