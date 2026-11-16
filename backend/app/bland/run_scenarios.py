"""Run test_scenarios.yaml through Bland's Agent Testing API and write test-results.json.

python -m app.bland.run_scenarios              dry run: print the requests and a fill-in template
python -m app.bland.run_scenarios --apply      create scenarios, batch-run them, poll, write results

Endpoints and fields: docs.bland.ai/tutorials/scenarios.md and the agent-testing pages (see
DOCS.md). `--apply` needs BLAND_API_KEY and BLAND_PATHWAY_ID and is the only path that writes
the results file, so the file only ever holds real runs.
"""

import argparse
import json
import sys
import time
from datetime import date
from pathlib import Path

import httpx
import yaml

from app.bland import settings

SCENARIOS_PATH = Path(__file__).with_name("test_scenarios.yaml")
DEFAULT_OUT = Path(__file__).resolve().parents[3] / "web/public/replays/bland/test-results.json"
TERMINAL = {"PASSED", "FAILED", "ERROR", "CANCELLED"}
MAX_TURNS = 14
MIN_BALANCE = 0.50  # stop before the account runs dry
PASS_THRESHOLD = 0.7  # the LLM_JUDGE config shape shown in the docs example


def load_scenarios() -> list[dict]:
    return yaml.safe_load(SCENARIOS_PATH.read_text())["scenarios"]


def scenario_payload(sc: dict, pathway_id: str) -> dict:
    """Body for POST /v1/agent-testing/scenarios."""
    who = sc["patient"]
    spoken = date.fromisoformat(who["dob"]).strftime("%B %d, %Y").replace(" 0", " ")
    persona = (
        f"You are {who['name']}, date of birth {spoken}. "
        + sc["persona"].format(name=who["name"], dob_spoken=spoken)
        + f" Your goal: {sc['goal']}"
    )
    return {
        "pathway_id": pathway_id,
        "name": sc["name"],
        "description": sc["goal"],
        "category": sc["category"],
        "scenario_type": "AGENT",
        "tester_persona_prompt": persona,
        "tester_persona_name": sc["name"].replace("_", " ").title(),
        "max_turns": MAX_TURNS,
        "assertions": [
            {
                "type": "LLM_JUDGE",
                "name": criterion[:60],
                "config": {
                    "prompt": criterion,
                    "output_type": "score",
                    "threshold": PASS_THRESHOLD,
                },
                "is_required": True,
                "weight": 1.0,
                "order": i,
            }
            for i, criterion in enumerate(sc["pass_criteria"])
        ],
    }


def template(scenarios: list[dict]) -> list[dict]:
    return [
        {
            "name": sc["name"],
            "category": sc["category"],
            "outcome": "",
            "passed": None,
            "duration_s": None,
            "notes": "",
        }
        for sc in scenarios
    ]


def result_row(sc: dict, run: dict) -> dict:
    """One test-results.json entry from a Get Test Run response."""
    status = run.get("status")
    notes = run.get("error_message") or ""
    if run.get("overall_score") is not None:
        notes = (notes + f" score {run['overall_score']:.2f}").strip()
    ms = run.get("duration_ms")
    return {
        "name": sc["name"],
        "category": sc["category"],
        "outcome": status,
        "passed": status == "PASSED",
        "duration_s": round(ms / 1000, 1) if ms is not None else None,
        "notes": notes,
    }


def _unwrap(resp: httpx.Response) -> dict:
    resp.raise_for_status()
    body = resp.json()
    return body.get("data", body) if isinstance(body, dict) else body


def upsert_scenario(client: httpx.Client, payload: dict) -> dict:
    """Create the scenario; names are unique per pathway, so a 409 updates the existing one."""
    resp = client.post("/v1/agent-testing/scenarios", json=payload)
    if resp.status_code != 409:
        return _unwrap(resp)
    listed = _unwrap(client.get("/v1/agent-testing/scenarios"))
    existing = next(
        x
        for x in (listed if isinstance(listed, list) else listed["scenarios"])
        if x["name"] == payload["name"] and x.get("pathway_id") == payload["pathway_id"]
    )
    update = {k: v for k, v in payload.items() if k != "pathway_id"}
    resp = client.put(f"/v1/agent-testing/scenarios/{existing['id']}", json=update)
    resp.raise_for_status()
    return {"id": existing["id"]}


def balance(client: httpx.Client) -> float:
    resp = client.get("/v1/me")
    resp.raise_for_status()
    return float(resp.json()["billing"]["current_balance"])


def run_all(
    client: httpx.Client,
    scenarios: list[dict],
    pathway_id: str,
    sleep=time.sleep,
    timeout_s=600,
    min_balance=MIN_BALANCE,
    on_row=None,
) -> list[dict]:
    """Create each scenario, then run them one at a time, checking the balance before every run
    and stopping when it drops below `min_balance`."""
    rows: list[dict] = []
    for sc in scenarios:
        before = balance(client)
        if before < min_balance:
            print(f"Stopping: balance ${before:.2f} is below ${min_balance:.2f}")
            break
        created = upsert_scenario(client, scenario_payload(sc, pathway_id))
        started = _unwrap(client.post(f"/v1/agent-testing/scenarios/{created['id']}/run", json={}))
        run_id, waited, run = started["run_id"], 0, {}
        while waited <= timeout_s:
            run = _unwrap(client.get(f"/v1/agent-testing/runs/{run_id}"))
            if run.get("status") in TERMINAL:
                break
            sleep(8)
            waited += 8
        row = result_row(sc, run)
        row["run_id"] = run_id
        row["credits_spent"] = round(before - balance(client), 3)
        rows.append(row)
        print(f"{sc['name']}: {row['outcome']} ({row['credits_spent']} credits)")
        if on_row:
            on_row(row, run)
    return rows


def save_detail(folder: Path | None, row: dict, run: dict) -> None:
    if folder:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{row['name']}-{row['run_id']}.json").write_text(json.dumps(run, indent=2))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="really call the Bland API")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--only", help="comma-separated scenario names (merged into --out)")
    parser.add_argument("--detail-dir", type=Path, help="save each raw run JSON here")
    args = parser.parse_args(argv)
    scenarios = load_scenarios()
    if args.only:
        wanted = set(args.only.split(","))
        scenarios = [sc for sc in scenarios if sc["name"] in wanted]

    key, pathway = settings.api_key(), settings.pathway_id()
    if not (args.apply and key and pathway):
        why = "no --apply" if not args.apply else "BLAND_API_KEY or BLAND_PATHWAY_ID not set"
        print(f"Dry run ({why}). Nothing was sent and no results file was written.\n")
        print("Dashboard steps: Bland > Agents/Pathways > Evaluations (Scenarios). For each")
        print("scenario below create a test case with the persona, run them all as a batch against")
        print("the published pathway, then copy outcome, duration and notes into the template.\n")
        print(f"With a key, --apply would POST {len(scenarios)} scenarios to /v1/agent-testing/")
        print(
            "scenarios, then /v1/agent-testing/batch-run, then poll /v1/agent-testing/runs/:id.\n"
        )
        print("First request body:")
        print(json.dumps(scenario_payload(scenarios[0], pathway or "<BLAND_PATHWAY_ID>"), indent=2))
        print("\nFill-in template for web/public/replays/bland/test-results.json:")
        print(json.dumps(template(scenarios), indent=2))
        return 0

    with httpx.Client(
        base_url=settings.API_BASE, headers={"authorization": f"Bearer {key}"}, timeout=30
    ) as client:
        rows = run_all(
            client,
            scenarios,
            pathway,
            on_row=lambda row, run: save_detail(args.detail_dir, row, run),
        )
    previous = json.loads(args.out.read_text()) if args.only and args.out.exists() else []
    merged = [r for r in previous if r["name"] not in {x["name"] for x in rows}] + rows
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(merged, indent=2))
    passed = sum(1 for r in merged if r["passed"])
    print(f"Wrote {len(merged)} results to {args.out} ({passed} passed)")
    return 0 if len(rows) == len(scenarios) else 1


if __name__ == "__main__":
    sys.exit(main())
