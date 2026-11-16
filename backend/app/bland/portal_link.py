"""Links a Bland web call to its portal conversation so the operations stream can follow it.

The portal creates the conversation id before the call exists; Bland assigns the call id later, and
the first ticket-authorized tool request is where the two meet. The link is by patient: the most
recent portal call opened for that patient.
"""

_latest_by_patient: dict[int, str] = {}  # patient id -> portal conversation id
_call_to_portal: dict[str, str] = {}  # Bland call id -> portal conversation id


def note_portal(patient_id: int, conversation_id: str) -> None:
    _latest_by_patient[patient_id] = conversation_id


def link_call(call_id: str | None, patient_id: int) -> None:
    portal = _latest_by_patient.get(patient_id)
    if call_id and portal and call_id not in _call_to_portal:
        _call_to_portal[call_id] = portal


def aliases() -> dict[str, str]:
    return dict(_call_to_portal)


def clear() -> None:
    _latest_by_patient.clear()
    _call_to_portal.clear()
