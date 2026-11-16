"""Outbound calls: consent check, calling window, Bland send-call payload, waitlist offers.

Payload fields follow https://docs.bland.ai/api-v1/post/calls.md and the batch fields follow
https://docs.bland.ai/api-v2/post/batches.md (see DOCS.md). Nothing here touches the network
unless BLAND_API_KEY is set, and tests replace `post_call` / `post_batch`.
"""

import logging
import uuid
from datetime import datetime, time, timedelta

import httpx
from sqlmodel import Session, select

from app.bland import settings
from app.bland.scrub import SCRUBBED
from app.config import CLINIC_TZ
from app.models import Event, Patient
from app.services import engagement, patients
from app.services.events import emit
from app.services.runner import run_tool
from app.services.slots import display, slot_bundle

log = logging.getLogger("bland.outbound")

PURPOSES = ("reminder", "recall", "waitlist_offer")
OPEN = time(8, 0)
CLOSE = time(17, 0)
MAX_CALL_MINUTES = 5  # `max_duration` is minutes per the send-call docs


def now_local() -> datetime:
    return datetime.now(CLINIC_TZ)


def calling_window(when: datetime) -> tuple[bool, str | None]:
    """Weekdays 8 AM to 5 PM clinic time, never Monday 8-10 AM (peak inbound)."""
    when = when.astimezone(CLINIC_TZ)
    if when.weekday() >= 5:
        return False, "weekend"
    if not OPEN <= when.time() < CLOSE:
        return False, "outside clinic hours (8 AM to 5 PM)"
    if when.weekday() == 0 and when.hour in (8, 9):
        return False, "Monday 8-10 AM is reserved for inbound calls"
    return True, None


def next_window_start(when: datetime) -> datetime:
    probe = when.astimezone(CLINIC_TZ).replace(second=0, microsecond=0)
    for _ in range(8 * 24 * 4):
        probe += timedelta(minutes=15)
        if calling_window(probe)[0]:
            return probe
    return probe


def mask_phone(_phone: str) -> str:
    return SCRUBBED


def post_call(body: dict) -> dict:
    """POST https://api.bland.ai/v1/calls (authorization header, per the send-call docs)."""
    resp = httpx.post(
        f"{settings.API_BASE}/v1/calls",
        headers={"authorization": f"Bearer {settings.api_key()}"},
        json=body,
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


def post_batch(body: dict) -> dict:
    resp = httpx.post(
        settings.batch_url(),
        headers={"authorization": f"Bearer {settings.api_key()}"},
        json=body,
        timeout=15,
    )
    resp.raise_for_status()
    return resp.json()


def send_call(body: dict) -> dict:
    if not settings.api_key():
        return {"sent": False, "reason": "BLAND_API_KEY not set (dry run)"}
    if not settings.outbound_enabled():
        return {"sent": False, "reason": "BLAND_OUTBOUND_ENABLED not set (dry run)"}
    if not settings.pathway_id():
        return {"sent": False, "reason": "BLAND_PATHWAY_ID not set"}
    try:
        resp = post_call(body)
    except httpx.HTTPError as exc:
        return {"sent": False, "reason": f"bland request failed: {type(exc).__name__}"}
    return {"sent": resp.get("status") == "success", "call_id": resp.get("call_id")}


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v is not None}


def shared_call_fields() -> dict:
    return _clean(
        {
            "pathway_id": settings.pathway_id(),
            "from": settings.inbound_number(),
            "record": True,
            "webhook": settings.post_call_webhook_url(),
            "max_duration": MAX_CALL_MINUTES,
            "wait_for_greeting": True,
            "timezone": "America/Chicago",
        }
    )


def request_data_for(
    session: Session, patient: Patient, purpose: str, extra: dict | None = None
) -> dict:
    """Minimum-necessary personalization: first name plus the one fact the call is about."""
    extra = extra or {}
    rd = {"purpose": purpose, "first_name": patient.first_name, "patient_id": str(patient.id)}
    if purpose == "reminder":
        res = patients.list_appointments(session, patient.id)
        appts = res.body.get("appointments") or []
        if not appts:
            raise ValueError("no_upcoming_appointment")
        rd.update(
            appointment_id=str(appts[0]["appointment_id"]), appointment_display=appts[0]["display"]
        )
    elif purpose == "recall":
        rd["visit_type"] = extra.get("visit_type", "annual_physical")
    elif purpose == "waitlist_offer":
        entry_id, slot_id = extra.get("waitlist_entry_id"), extra.get("slot_id")
        if not entry_id or not slot_id:
            raise ValueError("waitlist_entry_id_and_slot_id_required")
        slot, provider, clinic = slot_bundle(session, int(slot_id))
        if not slot:
            raise ValueError("slot_not_found")
        rd.update(
            waitlist_entry_id=str(entry_id),
            slot_id=str(slot_id),
            offer_display=display(slot, provider, clinic),
        )
    return rd


def _consent_ok(session: Session, patient_id: int, conv: str) -> bool:
    status, body = run_tool(
        session,
        "consent_check",
        conv,
        {"patient_id": patient_id, "channel": "voice"},
        lambda: engagement.consent_check(session, patient_id, "voice", conv),
    )
    return status == 200 and bool(body.get("allowed"))


def place_call(
    session: Session,
    patient_id: int,
    purpose: str,
    conversation_id: str | None = None,
    extra: dict | None = None,
    when: datetime | None = None,
) -> tuple[int, dict]:
    """Consent first, then the calling window, then the Bland call. Returns (status, body)."""
    conv = conversation_id or f"outbound-{purpose}-{patient_id}-{uuid.uuid4().hex[:6]}"
    patient = session.get(Patient, patient_id)
    if not patient:
        return 404, {"ok": False, "error": "patient_not_found"}
    if not _consent_ok(session, patient_id, conv):
        return 403, {"ok": False, "error": "consent_not_granted", "patient_id": patient_id}
    when = when or now_local()
    allowed, reason = calling_window(when)
    if not allowed:
        nxt = next_window_start(when)
        return 409, {
            "ok": False,
            "error": "outside_calling_window",
            "reason": reason,
            "next_window_start": nxt.isoformat(timespec="minutes"),
        }
    try:
        rd = request_data_for(session, patient, purpose, extra)
    except ValueError as exc:
        return 409, {"ok": False, "error": str(exc)}

    body = {
        "phone_number": patient.phone,
        "request_data": rd,
        "metadata": _clean(
            {
                "purpose": purpose,
                "patient_id": patient.id,
                "lakeshore_ref": conv,
                "waitlist_entry_id": rd.get("waitlist_entry_id"),
            }
        ),
        **shared_call_fields(),
    }
    result = send_call(body)
    emit(
        session,
        conv,
        "call.outbound",
        "bland-tools",
        f"Outbound {purpose} call",
        {
            "purpose": purpose,
            "patient_id": patient.id,
            "to": mask_phone(patient.phone),
            "request_data": rd,
            "queued": result["sent"],
            "bland_call_id": result.get("call_id"),
            "note": result.get("reason"),
        },
    )
    session.commit()
    return 200, {
        "ok": True,
        "purpose": purpose,
        "patient_id": patient.id,
        "to": mask_phone(patient.phone),
        "queued": result["sent"],
        "call_id": result.get("call_id"),
        "note": result.get("reason"),
        "request_data": rd,
    }


def place_batch(
    session: Session, purpose: str, patient_ids: list[int], when: datetime | None = None
) -> tuple[int, dict]:
    conv = f"outbound-batch-{purpose}-{uuid.uuid4().hex[:6]}"
    when = when or now_local()
    allowed, reason = calling_window(when)
    if not allowed:
        nxt = next_window_start(when)
        return 409, {
            "ok": False,
            "error": "outside_calling_window",
            "reason": reason,
            "next_window_start": nxt.isoformat(timespec="minutes"),
        }
    objects, skipped = [], []
    for pid in patient_ids:
        patient = session.get(Patient, pid)
        if not patient:
            skipped.append({"patient_id": pid, "reason": "patient_not_found"})
            continue
        if not _consent_ok(session, pid, conv):
            skipped.append({"patient_id": pid, "reason": "consent_not_granted"})
            continue
        try:
            rd = request_data_for(session, patient, purpose)
        except ValueError as exc:
            skipped.append({"patient_id": pid, "reason": str(exc)})
            continue
        objects.append(
            {
                "phone_number": patient.phone,
                "request_data": rd,
                "metadata": {"purpose": purpose, "patient_id": pid, "lakeshore_ref": conv},
            }
        )

    mode, note, batch_id = "dry_run", None, None
    if objects and settings.api_key() and settings.pathway_id() and settings.outbound_enabled():
        if settings.batch_url():
            mode = "batch"
            try:
                resp = post_batch(
                    {
                        "global": shared_call_fields(),
                        "call_objects": objects,
                        "description": f"Lakeshore {purpose}"[:60],
                    }
                )
                batch_id = (resp.get("data") or {}).get("batch_id")
            except httpx.HTTPError as exc:
                note = f"batch request failed: {type(exc).__name__}"
        else:
            mode = "individual"
            sent = [send_call({**shared_call_fields(), **o}) for o in objects]
            note = f"{sum(1 for s in sent if s['sent'])} of {len(sent)} queued"
    elif objects:
        note = "BLAND_API_KEY, BLAND_PATHWAY_ID or BLAND_OUTBOUND_ENABLED not set (dry run)"
    emit(
        session,
        conv,
        "call.batch",
        "bland-tools",
        f"Outbound {purpose} batch",
        {"purpose": purpose, "eligible": len(objects), "skipped": skipped, "mode": mode},
    )
    session.commit()
    return 200, {
        "ok": True,
        "purpose": purpose,
        "mode": mode,
        "eligible": len(objects),
        "skipped": skipped,
        "batch_id": batch_id,
        "note": note,
    }


def is_interactive_chat(session: Session, conversation_id: str) -> bool:
    """True for a chat started from the web demo (it marks itself with a call.started event)."""
    rows = session.exec(
        select(Event).where(Event.conversation_id == conversation_id, Event.type == "call.started")
    ).all()
    return any((e.payload or {}).get("channel") == "web" for e in rows)


def waitlist_offer_calls(offers: list[tuple[int, int, int]], parent_conv: str) -> list[dict]:
    """Background task after a cancel/reschedule. Each offer is (entry_id, patient_id, slot_id).

    Calls the matched patients in waitlist order (core caps it at MAX_OFFERS). First to say yes
    wins through the claim_waitlist tool, which core guards with the unique index.
    """
    from app.db import new_session

    results = []
    with new_session() as session:
        if is_interactive_chat(session, parent_conv):  # a web demo chat never rings a phone
            for entry_id, patient_id, slot_id in offers:
                emit(session, parent_conv, "waitlist.offer_call", "waitlist",
                     "Waitlist offer call",
                     {"waitlist_entry_id": entry_id, "patient_id": patient_id, "slot_id": slot_id,
                      "status": 200, "error": None, "queued": False})  # fmt: skip
                results.append({"entry_id": entry_id, "status": 200, "queued": False,
                                "note": "interactive session (dry run)"})  # fmt: skip
            session.commit()
            return results
        for entry_id, patient_id, slot_id in offers:
            try:
                status, body = place_call(
                    session,
                    patient_id,
                    "waitlist_offer",
                    parent_conv,
                    {"waitlist_entry_id": entry_id, "slot_id": slot_id},
                )
            except Exception:  # an offer failure must never break the cancel that triggered it
                log.exception("waitlist offer failed for entry %s", entry_id)
                session.rollback()
                status, body = 500, {"ok": False, "error": "offer_failed"}
            emit(
                session,
                parent_conv,
                "waitlist.offer_call",
                "waitlist",
                "Waitlist offer call",
                {
                    "waitlist_entry_id": entry_id,
                    "patient_id": patient_id,
                    "slot_id": slot_id,
                    "status": status,
                    "error": body.get("error"),
                    "queued": body.get("queued"),
                },
            )
            session.commit()
            results.append({"entry_id": entry_id, "status": status, **body})
    return results
