from sqlmodel import func, select

from app import db
from app.models import Appointment, Event, Hold
from tests.bland.conftest import HEADERS, tool, verify

MARIA = {"name": "Maria Lopez", "dob": "1988-04-12"}


def events(conv):
    with db.new_session() as s:
        return [
            (e.type, e.component, e.label, e.payload)
            for e in s.exec(
                select(Event).where(Event.conversation_id == conv).order_by(Event.id)
            ).all()
        ]


def first_slots(client, conv):
    r = tool(client, "find_slots", {"call_id": conv, "visit_type": "follow_up", "clinic": "North"})
    assert r.status_code == 200, r.text
    return r.json()


# --- auth ---


def test_missing_and_wrong_secret_are_401(client):
    body = {"call_id": "c", **MARIA}
    assert client.post("/bland/tools/verify_patient", json=body).status_code == 401
    r = client.post("/bland/tools/verify_patient", json=body, headers={"X-Tool-Secret": "nope"})
    assert r.status_code == 401


def test_fails_closed_when_secret_unset(client, monkeypatch):
    monkeypatch.delenv("BLAND_TOOL_SECRET")
    r = client.post("/bland/tools/verify_patient", json={"call_id": "c", **MARIA}, headers=HEADERS)
    assert r.status_code == 503
    r = client.post(
        "/bland/tools/verify_patient",
        json={"call_id": "c", **MARIA},
        headers={"X-Tool-Secret": ""},
    )
    assert r.status_code == 503


def test_every_tool_requires_the_secret(client):
    for name in (
        "verify_patient list_appointments find_slots hold_slot book reschedule cancel handoff "
        "claim_waitlist check_insurance get_patient_preferences get_visit_type_rules "
        "get_clinic_info send_confirmation add_to_calendar notify_care_team update_ehr"
    ).split():
        assert client.post(f"/bland/tools/{name}", json={}).status_code == 401, name


# --- shapes ---


def test_verify_and_dob_formats(client):
    r = tool(client, "verify_patient", {"call_id": "v1", **MARIA})
    assert r.json()["verified"] is True and r.json()["patient_id"] == 1
    assert "Maria" in r.json()["message"]
    r = tool(
        client, "verify_patient", {"call_id": "v2", "name": "Maria Lopez", "dob": "April 12, 1988"}
    )
    assert r.json()["verified"] is True
    r = tool(
        client, "verify_patient", {"call_id": "v3", "name": "Maria Lopez", "dob": "1990-01-01"}
    )
    body = r.json()
    assert body["verified"] is False and body["patient_id"] is None
    assert r.status_code == 200


def test_blank_strings_are_treated_as_missing(client):
    r = tool(
        client,
        "find_slots",
        {"call_id": "b1", "visit_type": "follow_up", "clinic": "", "provider": " ", "after": ""},
    )
    assert r.status_code == 200 and r.json()["ok"] is True


def test_find_slots_flat_fields(client):
    body = first_slots(client, "f1")
    assert body["ok"] and body["count"] >= 2
    for i in (1, 2):
        assert body[f"option_{i}_display"] and isinstance(body[f"option_{i}_slot_id"], int)
    assert body["option_1_display"] in body["message"]
    assert "Lakeshore North" in body["option_1_display"]
    assert "latency_ms" in body


def test_list_appointments_flat(client):
    verify(client, "l1")
    r = tool(client, "list_appointments", {"call_id": "l1", "patient_id": 1})
    body = r.json()
    assert body["count"] == 1
    assert body["appointment_1_id"] and body["appointment_1_slot_id"]
    assert "Dr. X" in body["appointment_1_display"]
    assert body["message"].startswith("You have")
    assert body["appointment_1_provider"] == "X"
    assert body["appointment_1_clinic"] == "Lakeshore North"


def test_happy_path_events_and_components(client):
    conv = "happy-b"
    verify(client, conv)
    slot = first_slots(client, conv)["option_1_slot_id"]
    h = tool(client, "hold_slot", {"call_id": conv, "slot_id": slot}).json()
    assert h["held"] and h["slot_id"] == slot
    b = tool(
        client,
        "book",
        {"call_id": conv, "patient_id": 1, "slot_id": slot, "visit_type": "follow_up"},
    ).json()
    assert b["booked"] and b["appointment_id"] and "all set" in b["message"]
    evs = events(conv)
    types = [t for t, *_ in evs]
    for needed in (
        "tool.requested",
        "tool.result",
        "slot.held",
        "appointment.booked",
        "audit.written",
    ):
        assert needed in types
    comps = {c for _, c, *_ in evs}
    assert {"bland-tools", "scheduling-api", "ehr", "audit"} <= comps
    results = [p for t, _, _, p in evs if t == "tool.result"]
    assert all("latency_ms" in p for p in results)


def test_slot_taken_returns_ok_false_with_flat_alternatives(client):
    slot = first_slots(client, "t1")["option_1_slot_id"]
    tool(client, "hold_slot", {"call_id": "t1", "slot_id": slot})
    r = tool(client, "hold_slot", {"call_id": "t2", "slot_id": slot})
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is False and body["error"] == "slot_unavailable"
    assert body["option_1_slot_id"] != slot and body["option_1_display"]


def test_book_without_hold_is_a_flat_failure(client):
    verify(client, "nh")
    slot = first_slots(client, "nh")["option_1_slot_id"]
    body = tool(
        client,
        "book",
        {"call_id": "nh", "patient_id": 1, "slot_id": slot, "visit_type": "follow_up"},
    ).json()
    assert body["ok"] is False and body["error"] == "hold_required"


def test_stringified_ids_from_templates_are_accepted(client):
    slot = first_slots(client, "s1")["option_1_slot_id"]
    r = tool(client, "hold_slot", {"call_id": "s1", "slot_id": str(slot)})
    assert r.json()["held"] is True


def test_write_tools_require_call_id(client):
    assert tool(client, "hold_slot", {"slot_id": 1}).status_code == 422
    assert tool(client, "handoff", {"reason": "x", "summary": "y"}).status_code == 422


# --- idempotency ---


def test_same_call_same_args_replays_and_books_once(client):
    conv = "idem-1"
    verify(client, conv)
    slot = first_slots(client, conv)["option_1_slot_id"]
    tool(client, "hold_slot", {"call_id": conv, "slot_id": slot})
    body = {"call_id": conv, "patient_id": 1, "slot_id": slot, "visit_type": "follow_up"}
    r1 = tool(client, "book", body)
    r2 = tool(client, "book", body)
    assert r1.json() == r2.json() and r2.headers["Idempotent-Replayed"] == "true"
    with db.new_session() as s:
        n = s.exec(
            select(func.count()).select_from(Appointment).where(Appointment.slot_id == slot)
        ).one()
        assert n == 1
    assert [t for t, *_ in events(conv)].count("appointment.booked") == 1


def test_idempotency_key_is_per_call_and_args(client):
    from app.bland.tools import idem_key

    a = idem_key("c1", "book", {"slot_id": 1})
    assert a == idem_key("c1", "book", {"slot_id": 1})
    assert a != idem_key("c2", "book", {"slot_id": 1})
    assert a != idem_key("c1", "book", {"slot_id": 2})
    assert a.startswith("c1:book:")


def test_handoff_records_and_replays(client):
    body = {"call_id": "h1", "reason": "urgent_symptoms", "summary": "Caller reports chest pain."}
    r1 = tool(client, "handoff", body).json()
    r2 = tool(client, "handoff", body).json()
    assert r1["ok"] and r1["handoff_id"] == r2["handoff_id"]
    assert [t for t, *_ in events("h1")].count("handoff.requested") == 1
    comps = {c for t, c, *_ in events("h1") if t == "handoff.requested"}
    assert comps == {"handoff"}


# --- reschedule / cancel / waitlist ---


def maria_appt(client):
    verify(client, "m")
    return tool(client, "list_appointments", {"call_id": "m", "patient_id": 1}).json()


def test_cancel_offers_slot_to_waitlist_with_mocked_outbound(client, monkeypatch):
    sent = []
    monkeypatch.setattr(
        outbound_mod(),
        "send_call",
        lambda body: sent.append(body) or {"sent": True, "call_id": "bl-1"},
    )
    appt = maria_appt(client)
    verify(client, "cx")
    r = tool(
        client,
        "cancel",
        {"call_id": "cx", "appointment_id": appt["appointment_1_id"], "reason": "patient_request"},
    )
    assert r.json()["cancelled"] is True
    assert sent
    n_offers = len(sent)
    rd = sent[0]["request_data"]
    assert rd["purpose"] == "waitlist_offer" and rd["first_name"] == "James"
    assert rd["slot_id"] == str(appt["appointment_1_slot_id"])
    assert "dob" not in str(sent[0]).lower()
    types = [t for t, *_ in events("cx")]
    assert "waitlist.offered" in types and "waitlist.offer_call" in types
    assert "call.outbound" in types

    # replaying the cancel must not place another call
    tool(
        client,
        "cancel",
        {"call_id": "cx", "appointment_id": appt["appointment_1_id"], "reason": "patient_request"},
    )
    assert len(sent) == n_offers


def outbound_mod():
    from app.bland import outbound

    return outbound


def test_waitlist_offer_skipped_outside_window(client, monkeypatch):
    from datetime import datetime

    from app.config import CLINIC_TZ

    monkeypatch.setattr(
        outbound_mod(), "now_local", lambda: datetime(2026, 11, 14, 11, tzinfo=CLINIC_TZ)
    )
    sent = []
    monkeypatch.setattr(
        outbound_mod(), "send_call", lambda body: sent.append(body) or {"sent": True}
    )
    appt = maria_appt(client)
    verify(client, "cw")
    tool(client, "cancel", {"call_id": "cw", "appointment_id": appt["appointment_1_id"]})
    assert sent == []
    offers = [p for t, _, _, p in events("cw") if t == "waitlist.offer_call"]
    assert offers and offers[0]["error"] == "outside_calling_window"


def test_first_to_book_wins_through_claim_tool(client, monkeypatch):
    monkeypatch.setattr(outbound_mod(), "send_call", lambda body: {"sent": True})
    appt = maria_appt(client)
    verify(client, "cc")
    tool(client, "cancel", {"call_id": "cc", "appointment_id": appt["appointment_1_id"]})
    with db.new_session() as s:
        from app.models import WaitlistEntry

        entry = s.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == 2)).one().id
    slot = appt["appointment_1_slot_id"]
    verify(client, "j1", "james")
    verify(client, "j2", "james")
    first = tool(
        client, "claim_waitlist", {"call_id": "j1", "waitlist_entry_id": entry, "slot_id": slot}
    )
    assert first.json()["claimed"] is True
    second = tool(
        client, "claim_waitlist", {"call_id": "j2", "waitlist_entry_id": entry, "slot_id": slot}
    )
    assert second.json()["ok"] is False
    # another waitlisted patient losing the race gets the "filled" message from core
    assert second.json()["error"] in {"entry_not_active", "opening_filled"}


def test_reschedule_wraps_core_and_offers_old_slot(client, monkeypatch):
    sent = []
    monkeypatch.setattr(
        outbound_mod(), "send_call", lambda body: sent.append(body) or {"sent": True}
    )
    appt = maria_appt(client)
    verify(client, "rs")
    slots = tool(
        client,
        "find_slots",
        {"call_id": "rs", "visit_type": "follow_up", "provider": "X", "part_of_day": "morning"},
    ).json()
    r = tool(
        client,
        "reschedule",
        {
            "call_id": "rs",
            "appointment_id": appt["appointment_1_id"],
            "new_slot_id": slots["option_1_slot_id"],
        },
    ).json()
    assert r["rescheduled"] is True and r["display"]
    assert sent and sent[0]["request_data"]["first_name"] == "James"  # waitlist order
    with db.new_session() as s:
        assert s.exec(select(func.count()).select_from(Hold)).one() == 0


# --- understand and follow-up tools ---


def test_support_tools_run_for_a_verified_call_and_emit_tool_called_labels(client):
    conv = "support-1"
    pid = verify(client, conv)["patient_id"]
    appt = tool(client, "list_appointments", {"call_id": conv, "patient_id": pid}).json()
    aid = appt["appointment_1_id"]
    calls = [
        ("check_insurance", {"patient_id": pid, "visit_type": "follow_up"}),
        ("get_patient_preferences", {"patient_id": pid}),
        ("get_visit_type_rules", {"visit_type": "follow_up"}),
        ("get_clinic_info", {"clinic": "north"}),
        ("send_confirmation", {"appointment_id": aid, "channel": "sms"}),
        ("add_to_calendar", {"appointment_id": aid}),
        ("notify_care_team", {"appointment_id": aid, "note": "Moved by patient request."}),
        ("update_ehr", {"appointment_id": aid}),
    ]
    for name, body in calls:
        r = tool(client, name, {"call_id": conv, **body}).json()
        assert r["success"] is True and r["message"], (name, r)
    called = [label for t, _c, label, _p in events(conv) if t == "tool.called"]
    assert called[-8:] == [n for n, _ in calls]


def test_support_tools_refuse_an_unverified_call_but_clinic_info_is_public(client):
    assert tool(client, "check_insurance", {"call_id": "u1", "patient_id": 1}).json()["error"] == (
        "not_verified"
    )
    assert tool(client, "update_ehr", {"call_id": "u1", "appointment_id": 1}).json()["success"] is (
        False
    )
    assert tool(client, "get_clinic_info", {"call_id": "u1", "clinic": "west"}).json()["success"]


def test_blank_visit_type_or_clinic_is_a_speakable_failure_not_a_422(client):
    r = tool(client, "get_clinic_info", {"call_id": "b1", "clinic": "{{chosen_clinic}}"})
    assert r.status_code == 200 and r.json()["success"] is False and r.json()["message"]
    r = tool(client, "get_visit_type_rules", {"call_id": "b1", "visit_type": ""})
    assert r.status_code == 200 and r.json()["success"] is False


def test_notify_care_team_without_a_note_uses_a_default(client):
    conv = "note-1"
    pid = verify(client, conv)["patient_id"]
    aid = tool(client, "list_appointments", {"call_id": conv, "patient_id": pid}).json()[
        "appointment_1_id"
    ]
    r = tool(
        client,
        "notify_care_team",
        {"call_id": conv, "appointment_id": aid, "note": "{{care_note}}"},
    )
    assert r.json()["success"] is True
