"""Replay copy for the three /bland scenarios (shared by simulate.py and capture.py)."""

SCENARIOS = {
    "inbound-booking": {
        "title": "Inbound booking",
        "story": (
            "A signed-in patient asks for a follow-up. The agent already has her record, so it "
            "greets her by name and talks it through: coverage, preferences, visit rules and "
            "clinic details "
            "first, then two open times, the booking, and the confirmation, calendar invite, "
            "care-team note and chart update. No hold music, no human."
        ),
        "metric": "Booked {booked_s} seconds after the call connected",
        "talking_points": [
            "The pathway is three loose stages (greet, help, wrap-up). The patient is signed in, so the record is read before the first word and nobody is asked for a date of birth. The agent decides which tools to run, and every call shows up on the diagram.",  # noqa: E501
            "Every booking goes through the same idempotent hold and book tools the rest of the "
            "clinic systems use, so a retry can never double-book.",
            "Only date, time, clinic and provider are read back. Date of birth is never spoken or "
            "stored in events.",
        ],
    },
    "urgent-escalation": {
        "title": "Urgent symptom escalation",
        "story": (
            "Midway through booking, the caller mentions chest pain. A global node takes over "
            "from any step: the agent advises calling 911, records a handoff with a one "
            "sentence summary, and passes the caller to the front desk. No booking is made."
        ),
        "metric": "Handoff recorded {handoff_s} seconds into the call, no booking made",
        "talking_points": [
            "Safety is a global node reachable from every step, not a prompt hope.",
            "No medical advice: it says 911, records the handoff, and passes the caller on.",
            "The handoff record carries a one sentence summary so the front desk starts informed.",
        ],
    },
    "reschedule-waitlist": {
        "title": "Reschedule and waitlist backfill",
        "story": (
            "A patient moves her afternoon visit to the morning. The freed slot is offered to "
            "the first waitlisted patient by outbound call, consent and calling window checked, "
            "and he takes it. The first yes wins and his later visit is released."
        ),
        "metric": "Freed slot refilled {refill_s} seconds after the reschedule, no staff involved",
        "talking_points": [
            "A reschedule is atomic: the new time is booked before the old one is released.",
            "The freed slot triggers a waitlist offer only after a voice consent check and "
            "inside the calling window.",
            "First to say yes wins through a database unique index, and a later visit is "
            "released automatically.",
        ],
    },
}


def _first(events: list[dict], type_: str) -> int | None:
    return next((e["t_ms"] for e in events if e["type"] == type_), None)


def metric_for(scenario: str, events: list[dict]) -> str:
    """Fill the scenario's metric template from event timings (t_ms), never from fixed numbers."""
    template = SCENARIOS[scenario]["metric"]
    seconds = lambda ms: round(ms / 1000)  # noqa: E731
    booked, handoff = _first(events, "appointment.booked"), _first(events, "handoff.requested")
    rescheduled, claimed = (
        _first(events, "appointment.rescheduled"),
        _first(events, "waitlist.claimed"),
    )
    values = {}
    if booked is not None:
        values["booked_s"] = seconds(booked)
    if handoff is not None:
        values["handoff_s"] = seconds(handoff)
    if rescheduled is not None and claimed is not None:
        values["refill_s"] = seconds(claimed - rescheduled)
    try:
        return template.format(**values)
    except KeyError:
        return "TODO: headline metric (a timing was not found in the events)"
