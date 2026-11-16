"""Stateless sign-in ticket for Bland web calls.

A web call's id is unknown until it starts, so the server cannot pre-record a verified row for it.
Instead it signs the patient it authorized: `<expiry>.<mac>`, where mac is HMAC-SHA256 keyed with
BLAND_TOOL_SECRET over "signin:<patient id>.<expiry>".
The ticket travels in the authorize call's request_data, the pathway echoes it in every
patient-scoped webhook body, and tools accept it as proof of sign-in for exactly that patient.
"""

import hashlib
import hmac
import time

from app.bland import settings

TTL_SECONDS = 2 * 3600


def _mac(patient_id: int, expiry: int) -> str:
    key = (settings.tool_secret() or "").encode()
    return hmac.new(key, f"signin:{patient_id}.{expiry}".encode(), hashlib.sha256).hexdigest()


def make(patient_id: int, now: float | None = None) -> str:
    expiry = int((now if now is not None else time.time()) + TTL_SECONDS)
    return f"{expiry}.{_mac(patient_id, expiry)}"


def valid(ticket: str | None, patient_id: int | None, now: float | None = None) -> bool:
    """True when `ticket` was made for `patient_id` and has not expired."""
    if not ticket or patient_id is None or not settings.tool_secret():
        return False
    stamp, _, mac = ticket.partition(".")
    if not stamp.isdigit() or not mac:
        return False
    if int(stamp) < (now if now is not None else time.time()):
        return False
    return hmac.compare_digest(mac.encode(), _mac(patient_id, int(stamp)).encode())
