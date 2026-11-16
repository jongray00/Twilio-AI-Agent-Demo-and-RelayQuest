"""Operations metrics and the per-front-end ops endpoints: scoping, counts, no PHI."""

import asyncio
import json
import re

import pytest

from app import db
from app.bland import outbound
from app.models import Patient
from app.routers.ops import event_stream
from app.services import metrics
from app.services.events import broker, emit
from app.twilio.models import SmsMessage
from tests.conftest import ADMIN

SECRET = {"X-Tool-Secret": "test-tool-secret"}
PHONE_LIKE = re.compile(r"\d{3}[\s().-]*\d{3}[\s.-]*\d{4}")


@pytest.fixture(autouse=True)
def bland_env(monkeypatch):
    monkeypatch.setenv("BLAND_TOOL_SECRET", "test-tool-secret")
    monkeypatch.delenv("BLAND_API_KEY", raising=False)

    def no_network(*_a, **_k):
        raise AssertionError("tests must not call the network")

    monkeypatch.setattr(outbound, "post_call", no_network)
    monkeypatch.setattr(outbound, "post_batch", no_network)


def bland(client, name, body):
    return client.post(f"/bland/tools/{name}", json=body, headers=SECRET)


def bland_booking(client, conv="ops-bland-1"):
    r = bland(
        client, "verify_patient", {"call_id": conv, "name": "Maria Lopez", "dob": "1988-04-12"}
    )
    assert r.json()["verified"] is True
    find = bland(
        client, "find_slots", {"call_id": conv, "visit_type": "follow_up", "clinic": "North"}
    )
    slot = find.json()["option_1_slot_id"]
    assert bland(client, "hold_slot", {"call_id": conv, "slot_id": slot}).json()["held"]
    booked = bland(
        client,
        "book",
        {"call_id": conv, "patient_id": 1, "slot_id": slot, "visit_type": "follow_up"},
    )
    assert booked.json()["booked"]
    return conv


def twilio_conversation(client, conv="ops-twilio-1"):
    """A conversation that the SMS tables own; its tool calls carry no vendor component."""
    with db.new_session() as s:
        s.add(
            SmsMessage(
                conversation_id=conv, patient_id=2, direction="outbound", body="x", status="sent"
            )
        )
        s.commit()
    r = client.post(
        "/tools/consent_check", json={"conversation_id": conv, "patient_id": 2, "channel": "sms"},
        headers=ADMIN,
    )
    assert r.status_code == 200, r.text
    return conv


def test_summary_counts_from_events(session):
    conv = "m1"
    for type_, comp, payload in [
        ("appointment.booked", "ehr", {"patient_id": 1}),
        ("appointment.rescheduled", "ehr", {"patient_id": 1}),
        ("appointment.cancelled", "ehr", {"patient_id": 1}),
        ("waitlist.offered", "waitlist", {}),
        ("waitlist.claimed", "waitlist", {}),
        ("tool.result", "ehr", {"latency_ms": 10}),
        ("tool.result", "ehr", {"latency_ms": 30}),
        ("tool.result", "ehr", {"latency_ms": 20}),
    ]:
        emit(session, conv, type_, comp, type_, payload)
    emit(session, "m2", "handoff.requested", "handoff", "Handoff", {"reason": "urgent_symptoms"})
    emit(session, "m3", "tool.called", "scheduling-api", "find_slots", {})
    emit(session, "other", "appointment.booked", "ehr", "x", {})
    session.commit()

    out = metrics.summary(session, {"m1", "m2", "m3"})
    assert out["conversations"] == 3
    assert (out["booked"], out["rescheduled"], out["cancelled"]) == (1, 1, 1)
    assert (out["waitlist_offered"], out["waitlist_claimed"], out["handoffs"]) == (1, 1, 1)
    assert out["contained_pct"] == 66.7
    assert out["p50_tool_latency_ms"] == 20
    assert metrics.summary(session, set())["conversations"] == 0
    assert metrics.summary(session, set())["contained_pct"] is None


def test_summary_since_excludes_older_events(session):
    emit(session, "s1", "appointment.booked", "ehr", "x", {})
    session.commit()
    from app.timeutil import utcnow

    assert metrics.summary(session, {"s1"}, utcnow())["booked"] == 0
    assert metrics.summary(session, {"s1"}, None)["booked"] == 1


def test_endpoints_are_scoped_to_their_vendor(client):
    b = bland_booking(client)
    t = twilio_conversation(client)
    client.post(
        "/tools/consent_check", json={"conversation_id": "stray", "patient_id": 1, "channel": "sms"},
        headers=ADMIN,
    )

    bl = client.get("/bland/ops/events").json()
    tw = client.get("/twilio/ops/events").json()
    assert {e["conversation_id"] for e in bl["events"]} == {b}
    assert {e["conversation_id"] for e in tw["events"]} == {t}

    bs = client.get("/bland/ops/summary").json()
    ts = client.get("/twilio/ops/summary").json()
    assert bs["scope"] == "bland" and bs["conversations"] == 1 and bs["booked"] == 1
    assert ts["scope"] == "twilio" and ts["conversations"] == 1 and ts["booked"] == 0

    one = client.get("/bland/ops/events", params={"conversation_id": t}).json()
    assert one["count"] == 0
    assert client.get("/bland/ops/events", params={"limit": 3}).json()["count"] == 3


def test_ops_payloads_carry_no_phone_or_dob(client):
    bland_booking(client)
    twilio_conversation(client)
    with db.new_session() as s:
        phones = [s.get(Patient, 1).phone, s.get(Patient, 2).phone]
    bodies = [
        client.get(f"/{v}/ops/{p}").text for v in ("bland", "twilio") for p in ("events", "summary")
    ]
    for body in bodies:
        assert not any(p in body for p in phones)
        assert "dob" not in body.lower() and "1988" not in body and "1979" not in body
        assert not PHONE_LIKE.search(body)
    events = client.get("/bland/ops/events").json()["events"]
    allowed = set(metrics.SAFE_PAYLOAD_KEYS) | {"patient_label"}
    assert all(set(e["payload"]) <= allowed for e in events)
    labels = {e["payload"].get("patient_label") for e in events}
    assert "Maria L." in labels
    assert not any(x and ("Lopez" in x or re.search(r"\d", x)) for x in labels)


def test_scrub_removes_phone_numbers_from_labels_and_values(session):
    emit(
        session,
        "c-scrub",
        "note",
        "messaging",
        "Texted +1 (555) 010-0001",
        {"display": "call 555-010-0001"},
    )
    session.commit()
    rows = metrics.scoped_events(
        session, metrics.OpsScope("t", frozenset({"messaging"}), lambda s: set())
    )
    out = metrics.display_events(session, rows)[0]
    assert "010" not in json.dumps(out)


def test_since_must_be_iso(client):
    assert client.get("/bland/ops/summary", params={"since": "yesterday-ish"}).status_code == 400
    assert client.get("/twilio/ops/events", params={"since": "2020-01-01"}).status_code == 200


def test_stream_delivers_only_scoped_events(db_file):
    from app.bland.ops import SCOPE

    async def run():
        queue = broker.subscribe(None)

        async def never():
            return False

        frames = event_stream(SCOPE, queue, never, keepalive=2)
        assert await anext(frames) == ": connected\n\n"
        with db.new_session() as s:
            emit(
                s,
                "someone-else",
                "appointment.booked",
                "ehr",
                "Appointment booked",
                {"patient_id": 1},
            )
            emit(s, "ops-stream", "tool.requested", "bland-tools", "Bland requested book", {})
            emit(
                s,
                "ops-stream",
                "appointment.booked",
                "ehr",
                "Appointment booked",
                {"patient_id": 1, "display": "Thursday"},
            )
            s.commit()
        got = []
        while len(got) < 2:
            frame = await asyncio.wait_for(anext(frames), 5)
            if frame.startswith("id:"):
                got.append(json.loads(frame.split("data: ", 1)[1]))
        broker.unsubscribe(queue)
        await frames.aclose()
        return got

    got = asyncio.run(run())
    assert [e["conversation_id"] for e in got] == ["ops-stream", "ops-stream"]
    assert got[1]["payload"]["patient_label"] == "Maria L."
    assert set(got[1]["payload"]) <= set(metrics.SAFE_PAYLOAD_KEYS) | {"patient_label"}


def test_cors_allows_the_local_web_origin(client):
    r = client.get("/twilio/ops/summary", headers={"Origin": "http://localhost:3000"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_no_dob_or_free_text_reason_in_ops_payloads(client):
    from app.db import new_session

    with new_session() as s:
        emit(
            s,
            "ops-dob-1",
            "handoff.requested",
            "bland-tools",
            "Verified born 08/11/1960 or 1960-08-11",
            {
                "reason": "caller said her birthday is 08/11/1960 and 1960-08-11",
                "display": "DOB 1960-08-11 / 08/11/1960",
                "outcome": "dob 08.11.1960",
            },
        )
        emit(
            s,
            "ops-dob-1",
            "handoff.requested",
            "bland-tools",
            "Handoff",
            {"reason": "urgent_symptoms"},
        )
        s.commit()
    body = client.get("/bland/ops/events", params={"limit": 500}).text
    for needle in ("08/11/1960", "1960-08-11", "08.11.1960", "birthday"):
        assert needle not in body
    events = client.get("/bland/ops/events").json()["events"]
    reasons = [e["payload"]["reason"] for e in events if "reason" in e["payload"]]
    assert sorted(reasons) == ["other", "urgent_symptoms"]


def test_tool_results_expose_plain_facts_not_results(client):
    bland_booking(client, "ops-facts-1")
    events = client.get("/bland/ops/events", params={"limit": 500}).json()["events"]
    results = {e["payload"]["tool"]: e["payload"] for e in events if e["type"] == "tool.result"}
    assert results["verify_patient"]["verified"] is True and results["verify_patient"]["ok"]
    assert results["find_slots"]["count"] >= 1
    assert "Lakeshore North" in results["book"]["display"]
    assert not any("result" in e["payload"] for e in events)
