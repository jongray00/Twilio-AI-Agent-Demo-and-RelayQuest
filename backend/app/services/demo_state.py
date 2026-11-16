"""Interactive demo support, vendor-neutral: the enable flag, in-memory sessions with message
caps, and a reset that puts the two demo patients' schedule back the way the seed left it.

The reset only touches the demo patients' appointments and waitlist entry plus held slots. Events,
audit rows and every other patient stay as they are.
"""

import os
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from fastapi.responses import JSONResponse
from sqlmodel import Session, select

from app.config import SCHEDULE_DAYS
from app.models import Appointment, Event, Hold, Patient, WaitlistEntry
from app.services.audit import audit
from app.services.slots import UPCOMING
from app.timeutil import utcnow

DEMO_PATIENTS = {"maria": 1, "james": 2}  # the seed creates the demo patients first
SESSION_MESSAGE_CAP = 30
HOURLY_MESSAGE_CAP = 600
MAX_SESSIONS = 200
SEED_CONVERSATION = "seed"
WEB_PREFIX = "web-"


def enabled() -> bool:
    return os.getenv("INTERACTIVE_ENABLED", "").strip().lower() in ("1", "true", "yes")


def is_interactive(session: Session, conversation_id: str | None) -> bool:
    """True for a web demo conversation: a "web-" id, or a vendor chat that marked itself with a
    call.started event whose channel is "web"."""
    if not conversation_id:
        return False
    if conversation_id.startswith(WEB_PREFIX):
        return True
    rows = session.exec(
        select(Event).where(Event.conversation_id == conversation_id, Event.type == "call.started")
    ).all()
    return any((e.payload or {}).get("channel") == "web" for e in rows)


def api_error(status: int, error: str, message: str) -> JSONResponse:
    return JSONResponse({"error": error, "message": message}, status_code=status)


def disabled_response() -> JSONResponse | None:
    """404 for every interactive endpoint except status while INTERACTIVE_ENABLED is off."""
    if enabled():
        return None
    return api_error(404, "not_found", "Interactive mode is not enabled.")


def scrub(text: str) -> str:
    """Replies never carry a phone number or a numeric date of birth, even if one is echoed."""
    from app.services.metrics import scrub as scrub_value

    return scrub_value(text)


def patient_label(patient: Patient) -> str:
    return f"{patient.first_name} {patient.last_name[:1]}."


@dataclass
class InteractiveSession:
    id: str
    vendor: str
    channel: str
    patient: str
    conversation_id: str
    count: int = 0
    extra: dict[str, Any] = field(default_factory=dict)


class LimitError(Exception):
    """A shared cap tripped (the hourly budget across every visitor)."""


class SessionLimitError(LimitError):
    """This one session used its own message allowance."""


class SessionStore:
    """Sessions keyed by session_id, plus the shared hourly message budget."""

    def __init__(self) -> None:
        self.sessions: dict[str, InteractiveSession] = {}
        self.stamps: deque[float] = deque()

    def clear(self) -> None:
        self.sessions.clear()
        self.stamps.clear()

    def create(self, vendor: str, channel: str, patient: str, **extra) -> InteractiveSession:
        if len(self.sessions) >= MAX_SESSIONS:
            self.sessions.pop(next(iter(self.sessions)))
        sid = uuid.uuid4().hex
        conv = f"web-{vendor}-{channel}-{uuid.uuid4().hex[:8]}"
        sess = InteractiveSession(sid, vendor, channel, patient, conv, extra=dict(extra))
        self.sessions[sid] = sess
        return sess

    def get(self, vendor: str, session_id: str | None) -> InteractiveSession | None:
        sess = self.sessions.get(session_id or "")
        return sess if sess and sess.vendor == vendor else None

    def count_message(self, sess: InteractiveSession) -> None:
        """Count one message against the session and the hourly budget, or raise LimitError."""
        now = time.monotonic()
        while self.stamps and now - self.stamps[0] > 3600:
            self.stamps.popleft()
        if sess.count >= SESSION_MESSAGE_CAP:
            raise SessionLimitError(f"This chat reached its {SESSION_MESSAGE_CAP} message limit.")
        if len(self.stamps) >= HOURLY_MESSAGE_CAP:
            raise LimitError("The live demo is busy right now. Please try again in a few minutes.")
        sess.count += 1
        self.stamps.append(now)


store = SessionStore()


# ---------- reset ----------


def _cancel(session: Session, appt: Appointment) -> None:
    appt.status, appt.cancel_reason, appt.updated_at = "cancelled", "demo_reset", utcnow()
    session.add(appt)


def restore_demo_state(session: Session, hold_conversations: set[str] | None = None) -> dict:
    """Put Maria's and James's appointments back on their seed slots, reactivate James's seed
    waitlist entry, and drop interactive holds. Returns counts of what changed."""
    ids = set(DEMO_PATIENTS.values())
    seeds = {
        a.patient_id: a
        for a in session.exec(
            select(Appointment)
            .where(
                Appointment.patient_id.in_(ids), Appointment.conversation_id == SEED_CONVERSATION
            )
            .order_by(Appointment.id)
        ).all()
    }
    changed = {"appointments_restored": 0, "appointments_cancelled": 0, "waitlist": 0, "holds": 0}

    # 1. free every slot the demo patients picked up since the seed
    for appt in session.exec(
        select(Appointment).where(Appointment.patient_id.in_(ids), Appointment.status.in_(UPCOMING))
    ).all():
        keep = seeds.get(appt.patient_id)
        if keep is None or appt.id != keep.id:
            _cancel(session, appt)
            changed["appointments_cancelled"] += 1
    session.flush()

    # 2. reactivate the seed appointments (a demo patient may have taken the other one's slot)
    for seed in seeds.values():
        if seed.status in UPCOMING:
            continue
        blocker = session.exec(
            select(Appointment).where(
                Appointment.slot_id == seed.slot_id, Appointment.status != "cancelled"
            )
        ).first()
        if blocker is not None:
            if blocker.patient_id not in ids:
                continue  # somebody else holds it; leave their visit alone
            _cancel(session, blocker)
            changed["appointments_cancelled"] += 1
            session.flush()
        seed.status, seed.cancel_reason, seed.updated_at = "booked", None, utcnow()
        session.add(seed)
        session.flush()
        changed["appointments_restored"] += 1

    # 3. James's waitlist entry (the oldest he has) is active again
    james = DEMO_PATIENTS["james"]
    entries = session.exec(
        select(WaitlistEntry).where(WaitlistEntry.patient_id == james).order_by(WaitlistEntry.id)
    ).all()
    if entries:
        if entries[0].status != "active":
            entries[0].status = "active"
            session.add(entries[0])
            changed["waitlist"] += 1
    else:
        person = session.get(Patient, james)
        today = utcnow().date()
        session.add(
            WaitlistEntry(
                patient_id=james,
                visit_type="follow_up",
                clinic_id=person.preferred_clinic_id if person else None,
                earliest_date=today,
                latest_date=today + timedelta(days=SCHEDULE_DAYS - 1),
                created_at=utcnow() - timedelta(days=45),
            )
        )
        changed["waitlist"] += 1

    # 4. holds taken by interactive sessions
    for hold in session.exec(select(Hold)).all():
        if hold.conversation_id.startswith(WEB_PREFIX) or hold.conversation_id in (
            hold_conversations or ()
        ):
            session.delete(hold)
            changed["holds"] += 1

    # 5. visitor clones go; seeded patients stay
    from app.services import visitors

    changed["visitors"] = visitors.purge_all(session)

    audit(session, "demo_reset", "reset", "DemoState", None, None)
    session.commit()
    return changed
