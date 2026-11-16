"""Requests captured from Bland's real Pathway Chat webhook nodes (not docs examples)."""

import json
from pathlib import Path

import pytest

from app.bland import tools
from tests.bland.conftest import tool

LIVE = json.loads((Path(__file__).parent / "fixtures" / "live_tool_requests.json").read_text())
REQUESTS = LIVE["requests"]
MODELS = {
    "verify_patient": tools.VerifyReq,
    "list_appointments": tools.ListReq,
    "find_slots": tools.FindReq,
    "hold_slot": tools.HoldReq,
    "book": tools.BookReq,
    "reschedule": tools.RescheduleReq,
    "handoff": tools.HandoffReq,
}


def test_fixture_is_labeled_live():
    assert "captured live" in LIVE["_source"] and "docs example" not in LIVE["_source"]
    assert "x-tool-secret" not in json.dumps(REQUESTS).lower()


@pytest.mark.parametrize("name", sorted(MODELS))
def test_real_bodies_validate_against_our_request_models(name):
    model = MODELS[name]
    req = model.model_validate(json.loads(REQUESTS[name]["raw_body"]))
    assert req.call_id and len(req.call_id) == 36  # the chat id, used as the conversation id


def test_real_bland_requests_carry_an_empty_signature_header_and_json_body():
    for r in REQUESTS.values():
        h = r.get("headers")
        if h:
            assert h["user-agent"].startswith("Bland") and h["content-type"] == "application/json"
            assert h["x-webhook-signature"] == ""


def test_unresolved_template_variables_are_treated_as_missing(client):
    body = json.loads(REQUESTS["find_slots_with_unresolved_variable"]["raw_body"])
    assert body["phone"] == "{{from}}"
    req = tools.FindReq.model_validate(body)
    assert req.visit_type == "follow_up" and not hasattr(req, "phone")
    r = tool(client, "find_slots", body)
    assert r.status_code == 200 and r.json()["success"] is True


def test_integers_arrive_as_json_numbers_and_strings_still_work(client):
    real = json.loads(REQUESTS["book"]["raw_body"])
    assert isinstance(real["patient_id"], int) and isinstance(real["slot_id"], int)
    assert (
        tools.BookReq.model_validate({**real, "slot_id": str(real["slot_id"])}).slot_id
        == real["slot_id"]
    )
