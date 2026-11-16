"""Fixes from the first real Bland phone call (call fc5fe018, 73 s)."""

import json
from pathlib import Path

import pytest
from sqlmodel import select

from app import db
from app.bland import pathway_def
from app.bland.models import BlandCall
from app.models import AuditLog
from tests.bland.conftest import SECRET, tool

LIVE = json.loads((Path(__file__).parent / "fixtures" / "live_post_call.json").read_text())


# --- verify_patient never answers 422 ---


@pytest.mark.parametrize(
    "body,error,message",
    [
        ({"name": "Dan Gray"}, "missing_dob", "I still need your date of birth."),
        ({"name": "Dan Gray", "dob": ""}, "missing_dob", "I still need your date of birth."),
        ({"name": "Dan Gray", "dob": "{{dob}}"}, "missing_dob", "I still need your date of birth."),
        ({"dob": "1988-04-12"}, "missing_name", "I still need your full name."),
        ({"name": "  ", "dob": "1988-04-12"}, "missing_name", "I still need your full name."),
        ({}, "missing_name", "I still need your full name."),
        ({"name": "Dan Gray", "dob": "one one, one one"}, "invalid_dob", None),
    ],
)
def test_incomplete_or_garbled_verify_is_a_flat_200(client, body, error, message):
    r = tool(client, "verify_patient", {"call_id": "gap-1", **body})
    assert r.status_code == 200
    out = r.json()
    assert out["success"] is False and out["verified"] is False and out["error"] == error
    assert out["message"] and (message is None or out["message"] == message)
    assert "patient_id" not in out or out["patient_id"] is None


def test_an_incomplete_verify_binds_nothing_and_is_audited(client):
    tool(client, "verify_patient", {"call_id": "gap-2", "name": "Maria Lopez"})
    r = tool(client, "list_appointments", {"call_id": "gap-2", "patient_id": 1}).json()
    assert r["error"] == "not_verified"
    with db.new_session() as s:
        assert any(a.action == "verify_patient" for a in s.exec(select(AuditLog)).all())


def test_a_complete_verify_still_works_and_a_wrong_dob_is_a_real_attempt(client):
    ok = tool(
        client, "verify_patient", {"call_id": "gap-3", "name": "Maria Lopez", "dob": "1988-04-12"}
    )
    assert ok.json()["verified"] is True and ok.json().get("error") is None
    bad = tool(
        client, "verify_patient", {"call_id": "gap-4", "name": "Dan Gray", "dob": "1990-01-01"}
    )
    assert bad.json()["verified"] is False and bad.json().get("error") is None  # an attempt


# --- pathway ---


def nodes_by_id():
    return {n["id"]: n for n in pathway_def.build()["nodes"]}


def test_without_a_front_desk_number_the_handoff_promises_a_callback_once_and_ends(monkeypatch):
    monkeypatch.delenv("FRONT_DESK_PHONE", raising=False)
    end = nodes_by_id()["transfer"]
    assert end["type"] == "End Call"  # a Transfer Call node with no number just repeats itself
    assert (
        end["data"]["text"] == "I've asked our front desk to call you back at this number. Goodbye."
    )
    assert end["data"]["prompt"].count("Goodbye") == 1 and "{{FRONT_DESK_PHONE}}" not in json.dumps(
        end
    )


def test_with_a_front_desk_number_it_is_a_real_transfer(monkeypatch):
    monkeypatch.setenv("FRONT_DESK_PHONE", "+15550100102")
    end = nodes_by_id()["transfer"]
    assert end["type"] == "Transfer Call" and end["data"]["transferNumber"] == "+15550100102"


def test_every_handoff_webhook_still_lands_on_the_single_ending_node():
    for n in pathway_def.build()["nodes"]:
        if n["id"].startswith("wh_handoff"):
            assert {r[3]["id"] for r in n["data"]["responsePathways"]} == {"transfer"}


# --- the real call-details / post-call shape ---


def test_live_fixture_is_labeled_live_and_scrubbed():
    assert "captured live" in LIVE["_source"]
    text = json.dumps(LIVE)
    assert "+1" not in text and LIVE["from"] == "(555) 01x-xxxx" and LIVE["to"] == "(555) 01x-xxxx"
    assert LIVE["status"] == "completed" and LIVE["answered_by"] == "human"
    # shape differences from the docs: a list of log dicts, no end_at/corrected_duration here
    assert isinstance(LIVE["pathway_logs"], list) and "end_at" not in LIVE
    assert [t["user"] for t in LIVE["transcripts"]][:2] == ["assistant", "user"]


def post(client, body):
    return client.post(
        "/bland/webhook/post-call", content=json.dumps(body), params={"token": SECRET}
    )


def test_real_payload_is_accepted_and_duration_comes_from_call_length(client):
    body = {k: v for k, v in LIVE.items() if not k.startswith("_")}
    r = post(client, body)
    assert r.status_code == 200 and r.json()["outcome"] == "abandoned"  # no tool events here
    with db.new_session() as s:
        row = s.exec(select(BlandCall)).one()
        assert row.duration_s == 73.0 and row.inbound is False and row.status == "completed"
        assert row.pathway_tags == [] and len(row.transcripts) == len(LIVE["transcripts"])
        assert row.recording_url == "<recording-url>"


def test_real_call_classifies_as_transferred_request_when_the_handoff_event_exists(client):
    cid = LIVE["call_id"]
    tool(client, "handoff", {"call_id": cid, "reason": "verification_failed", "summary": "x"})
    body = {k: v for k, v in LIVE.items() if not k.startswith("_")}
    assert post(client, body).json()["outcome"] == "transferred_request"
