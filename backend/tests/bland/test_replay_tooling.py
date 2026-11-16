import json
from pathlib import Path

import httpx
import pytest

from app.bland import capture, run_scenarios, simulate, sync_pathway, sync_tools
from app.bland.scrub import SCRUBBED, scrub, scrub_text

FIXTURES = Path(__file__).parent / "fixtures"
DETAILS = json.loads((FIXTURES / "call_details.json").read_text())


# --- scrubbing ---


def test_scrub_phone_formats():
    for raw in ("+13125550142", "312-555-0142", "(312) 555-0142", "1 312 555 0142"):
        assert scrub_text(f"call {raw} now") == f"call {SCRUBBED} now"
    assert scrub_text("2026-11-19 at 2:40 PM") == "2026-11-19 at 2:40 PM"
    assert scrub({"a": ["+15550100001"], "n": 3}) == {"a": [SCRUBBED], "n": 3}


# --- capture with mocked HTTP ---


def mock_client(calls: list):
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.path.startswith("/v1/calls/"):
            return httpx.Response(200, json=DETAILS)
        return httpx.Response(200, content=b"RIFF", headers={"content-type": "audio/wav"})

    return httpx.Client(transport=httpx.MockTransport(handler))


def test_capture_writes_replay_files_and_never_leaks_key_to_recording_host(client, tmp_path):
    from app import db
    from app.services.events import emit

    call_id = DETAILS["call_id"]
    with db.new_session() as s:
        emit(s, call_id, "tool.called", "scheduling-api", "find_slots", {"note": "+13125550142"})
        s.commit()
    calls: list = []
    info = capture.capture("inbound-booking", call_id, mock_client(calls), "secret-key", tmp_path)
    assert info["transcript"] == 2 and info["events"] == 1 and info["audio"] == "audio.wav"
    folder = tmp_path / "inbound-booking"
    meta = json.loads((folder / "meta.json").read_text())
    assert meta["simulated"] is False and len(meta["talking_points"]) == 3
    transcript = json.loads((folder / "transcript.json").read_text())
    assert [t["speaker"] for t in transcript] == ["agent", "patient"]
    assert transcript[0]["t_ms"] >= 0 and transcript[0]["end_ms"] <= transcript[1]["t_ms"]
    events = json.loads((folder / "events.json").read_text())
    assert events[0]["payload"]["note"] == SCRUBBED
    auth = [r.headers.get("authorization") for r in calls]
    assert auth[0] == "Bearer secret-key" and auth[1] is None


def test_capture_without_key_exits(monkeypatch, capsys):
    monkeypatch.delenv("BLAND_API_KEY", raising=False)
    assert capture.main(["--scenario", "x", "--call-id", "y"]) == 2


# --- scenarios ---


def test_fifteen_scenarios_with_required_fields():
    scs = run_scenarios.load_scenarios()
    assert len(scs) == 15 and len({s["name"] for s in scs}) == 15
    for s in scs:
        assert all(s[k] for k in ("persona", "goal", "expected_outcome", "pass_criteria"))


def test_run_scenarios_dry_run_writes_nothing(tmp_path, capsys, monkeypatch):
    monkeypatch.delenv("BLAND_API_KEY", raising=False)
    out = tmp_path / "test-results.json"
    assert run_scenarios.main(["--out", str(out)]) == 0
    assert not out.exists()
    assert "Fill-in template" in capsys.readouterr().out


def scenario_api(balances: list[float], statuses: dict[str, str] | None = None):
    """Mock of /v1/me, the scenario create/run endpoints and run polling."""
    log: list[str] = []
    bal = iter(balances)

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        log.append(f"{request.method} {path}")
        if path == "/v1/me":
            return httpx.Response(200, json={"billing": {"current_balance": next(bal)}})
        if path == "/v1/agent-testing/scenarios":
            body = json.loads(request.content)
            assert body["pathway_id"] == "pw" and body["assertions"]
            assert "Maria Lopez" not in body["tester_persona_prompt"]
            return httpx.Response(200, json={"id": f"s-{body['name']}"})
        if path.endswith("/run"):
            return httpx.Response(
                200, json={"run_id": f"r-{path.split('/')[-2]}", "status": "RUNNING"}
            )
        status = (statuses or {}).get(path.split("/")[-1], "PASSED")
        return httpx.Response(
            200, json={"status": status, "duration_ms": 4200, "overall_score": 0.8}
        )

    return httpx.Client(
        base_url="https://api.bland.ai", transport=httpx.MockTransport(handler)
    ), log


def test_run_scenarios_sequential_with_balance_check_and_credit_tracking():
    scs = run_scenarios.load_scenarios()[:2]
    # per scenario: balance before, balance after
    client, log = scenario_api([1.0, 0.9, 0.9, 0.8], {"r-s-" + scs[1]["name"]: "FAILED"})
    rows = run_scenarios.run_all(client, scs, "pw", sleep=lambda _s: None)
    assert [r["passed"] for r in rows] == [True, False]
    assert rows[0]["duration_s"] == 4.2 and rows[0]["category"] == scs[0]["category"]
    assert rows[0]["credits_spent"] == 0.1
    assert log.count("GET /v1/me") == 4  # before and after every run


def test_run_scenarios_stops_below_minimum_balance():
    scs = run_scenarios.load_scenarios()[:3]
    client, log = scenario_api([1.0, 0.7, 0.4])
    rows = run_scenarios.run_all(client, scs, "pw", sleep=lambda _s: None)
    assert len(rows) == 1 and len([entry for entry in log if entry.endswith("/run")]) == 1


def test_scenario_payload_uses_synthetic_patients_never_the_demo_patients():
    for sc in run_scenarios.load_scenarios():
        text = json.dumps(run_scenarios.scenario_payload(sc, "pw"))
        assert "Maria Lopez" not in text and "James Carter" not in text
        assert sc["patient"]["name"] in text


# --- sync scripts and spec ---


def test_tools_spec_matches_routes_and_secret_header(client):
    spec = sync_tools.load_spec()
    names = {t["name"] for t in spec["tools"]}
    assert {
        "verify_patient",
        "list_appointments",
        "find_slots",
        "hold_slot",
        "book",
        "reschedule",
        "cancel",
        "handoff",
        "check_insurance",
        "get_patient_preferences",
        "get_visit_type_rules",
        "get_clinic_info",
        "send_confirmation",
        "add_to_calendar",
        "notify_care_team",
        "update_ehr",
    } <= names
    paths = set(client.get("/openapi.json").json()["paths"])
    for t in spec["tools"]:
        assert f"/bland/tools/{t['name']}" in paths
        assert t["headers"]["X-Tool-Secret"] == "{{secret.BLAND_TOOL_SECRET}}"
        assert t["body"]["call_id"] == "{{call_id}}"
        assert 1000 <= t["timeout_ms"] <= 60000  # documented bounds


def test_sync_scripts_dry_run_without_key_hide_the_secret(capsys, monkeypatch):
    monkeypatch.delenv("BLAND_API_KEY", raising=False)
    assert sync_tools.main([]) == 0 and "Dry run" in capsys.readouterr().out
    assert sync_pathway.main([]) == 0
    out = capsys.readouterr().out
    assert "Dry run" in out and "test-tool-secret" not in out and "<hidden>" in out


def test_pathway_structure_matches_what_bland_accepts():
    p = sync_pathway.resolved()
    ids = {n["id"] for n in p["nodes"]}
    assert not any("globalConfig" in n for n in p["nodes"])  # rejected live with a 400
    assert sum(1 for n in p["nodes"] if n["data"].get("isGlobal")) == 3  # urgent, human, goodbye
    for e in p["edges"]:  # label is top-level; Bland drops data.label
        assert e["source"] in ids and e["target"] in ids and e["label"] and "data" not in e
    webhooks = [n for n in p["nodes"] if n["type"] == "Webhook"]
    assert {n["data"]["url"].rsplit("/", 1)[1] for n in webhooks} >= {
        "find_slots",
        "hold_slot",
        "book",
        "reschedule",
        "cancel",
        "handoff",
    }
    for n in webhooks:
        d = n["data"]
        assert d["headers"]["X-Tool-Secret"] and json.loads(d["body"])["call_id"] == "{{call_id}}"
        assert all(r[3]["id"] in ids for r in d["responsePathways"])
    assert "{{KNOWLEDGE_BASE_TEXT}}" not in json.dumps(p)


def test_sync_tools_apply_creates_updates_and_never_touches_other_tools(tmp_path, monkeypatch):
    from app.bland import live_state
    from app.bland.api import Bland

    monkeypatch.setattr(live_state, "PATH", tmp_path / "state.json")
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.method == "GET":
            return httpx.Response(
                200, json={"data": {"tools": [{"id": "x1", "tool": {"name": "request_callback"}}]}}
            )
        return httpx.Response(200, json={"data": {"id": f"id-{len(calls)}"}})

    client = Bland("k", transport=httpx.MockTransport(handler))
    tools = sync_tools.resolved(sync_tools.load_spec())
    state = sync_tools.apply(client, tools, live_state.load())
    assert len(state["tools"]) == 17
    sync_tools.apply(client, tools, state)  # second run updates the same ids
    posts = [c for c in calls if c[0] == "POST"]
    assert len(posts) == 34 and sum(1 for p in posts if p[1] == "/v2/tools") == 17
    assert not any(m == "DELETE" for m, _ in calls) and all("x1" not in p for _, p in calls)


def test_sync_tools_refuses_name_collision_with_a_foreign_tool(tmp_path, monkeypatch):
    from app.bland import live_state
    from app.bland.api import Bland, BlandError

    monkeypatch.setattr(live_state, "PATH", tmp_path / "state.json")

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(200, json={"data": {"id": "new"}})
        return httpx.Response(
            200, json={"data": {"tools": [{"id": "x1", "tool": {"name": "find_slots"}}]}}
        )

    with pytest.raises(BlandError):
        sync_tools.apply(
            Bland("k", transport=httpx.MockTransport(handler)),
            sync_tools.resolved(sync_tools.load_spec()),
            live_state.load(),
        )


# --- simulate (real endpoints, temp DB) ---


@pytest.mark.parametrize(
    "scenario", ["inbound-booking", "urgent-escalation", "reschedule-waitlist"]
)
def test_simulate_writes_valid_replay(scenario, tmp_path):
    info = simulate.run(scenario, tmp_path)
    folder = tmp_path / scenario
    meta = json.loads((folder / "meta.json").read_text())
    events = json.loads((folder / "events.json").read_text())
    transcript = json.loads((folder / "transcript.json").read_text())
    schedule = json.loads((folder / "schedule.json").read_text())
    assert meta["simulated"] is True and len(meta["talking_points"]) == 3
    assert meta["duration_ms"] >= max(e["t_ms"] for e in events)
    assert events == sorted(events, key=lambda e: e["t_ms"]) and events[0]["t_ms"] == 0
    assert all(set(e) == {"t_ms", "type", "component", "label", "payload"} for e in events)
    assert all(t["end_ms"] > t["t_ms"] for t in transcript)
    assert schedule["rows"] and {r["status"] for r in schedule["rows"]} <= {"open", "booked"}
    assert not (folder / "audio.mp3").exists()
    text = "".join(
        (folder / f).read_text() for f in ("meta.json", "events.json", "transcript.json")
    )
    assert "+1555" not in text
    types = [e["type"] for e in events]
    if scenario == "inbound-booking":
        assert "appointment.booked" in types and "call.completed" in types
    if scenario == "urgent-escalation":
        assert "handoff.requested" in types and "call.transferred" in types
        assert "appointment.booked" not in types
        agent = " ".join(t["text"] for t in transcript if t["speaker"] == "agent")
        assert "911" in agent
    if scenario == "reschedule-waitlist":
        assert {"appointment.rescheduled", "waitlist.offered", "waitlist.claimed"} <= set(types)
    assert info["events"] == len(events)


def test_simulate_leaves_real_db_and_env_alone(tmp_path, monkeypatch):
    monkeypatch.setenv("BLAND_TOOL_SECRET", "keep-me")
    monkeypatch.setenv("LAKESHORE_DB", str(tmp_path / "outer.db"))
    simulate.run("inbound-booking", tmp_path)
    import os

    assert os.environ["BLAND_TOOL_SECRET"] == "keep-me"
    assert os.environ["LAKESHORE_DB"] == str(tmp_path / "outer.db")
    assert not (tmp_path / "outer.db").exists()


def test_upsert_scenario_updates_the_existing_one_on_409():
    seen: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path))
        if request.method == "POST":
            return httpx.Response(409, json={"error": "exists"})
        if request.method == "GET":
            rows = [
                {"id": "other", "name": "x", "pathway_id": "pw"},
                {"id": "mine", "name": "happy_booking", "pathway_id": "pw"},
            ]
            return httpx.Response(200, json={"data": rows, "errors": None})
        assert "pathway_id" not in json.loads(request.content)
        return httpx.Response(200, json={"data": {"id": "mine"}})

    client = httpx.Client(base_url="https://api.bland.ai", transport=httpx.MockTransport(handler))
    sc = run_scenarios.load_scenarios()[0]
    out = run_scenarios.upsert_scenario(client, run_scenarios.scenario_payload(sc, "pw"))
    assert out == {"id": "mine"} and seen[-1] == ("PUT", "/v1/agent-testing/scenarios/mine")


def test_help_extracts_every_variable_the_checklist_and_find_webhooks_use():
    """Live bug: find_slots fired with clinic and part_of_day empty because the node that asked
    for them never extracted them. The Help node feeds the whole checklist and wh_find, so it must
    extract every variable those webhook bodies use."""
    p = sync_pathway.resolved()
    nodes = {n["id"]: n for n in p["nodes"]}
    used: set[str] = set()
    for hook in ("wh_prepare", "wh_find"):
        body = json.loads(nodes[hook]["data"]["body"])
        used |= {v.strip("{}") for v in body.values() if v.startswith("{{")}
    used -= {"call_id", "patient_id", "signin_ticket"}  # set by the session, not extracted
    extracted = {v[0] for v in nodes["help"]["data"]["extractVars"]}
    assert used <= extracted, used - extracted
    assert "{{chosen_visit_type}}" in nodes["help"]["data"]["prompt"]
