"""Create or update the Lakeshore custom tools in Bland.

python -m app.bland.sync_tools            print what would be sent (secret hidden)
python -m app.bland.sync_tools --apply    POST /v2/tools (create) or /v2/tools/{id} (update)

Endpoints confirmed live (see LIVE.md). Only tools whose ids are in live_state.json are updated;
other tools in the account are never modified or deleted. A name collision with a tool this repo
did not create aborts. The pathway itself calls the backend through Webhook nodes
(pathway_def.py); these tools are for agents and send calls that attach tools.
"""

import argparse
import json
import sys
from pathlib import Path

from app.bland import live_state, settings
from app.bland.api import Bland, BlandError

SPEC_PATH = Path(__file__).with_name("tools_spec.json")


def load_spec() -> dict:
    return json.loads(SPEC_PATH.read_text())


def resolved(spec: dict) -> list[dict]:
    base = settings.public_base_url()
    return [json.loads(json.dumps(t).replace("{{PUBLIC_BASE_URL}}", base)) for t in spec["tools"]]


def tool_payload(tool: dict) -> dict:
    """POST /v2/tools body: a rest_api POST tool. `{{input.x}}` fills from the agent's arguments."""
    secret = settings.tool_secret() or "{{TOOL_SECRET}}"
    props = {
        v["name"]: {
            "type": "integer" if v["type"] == "integer" else "string",
            "description": v["description"],
        }
        for v in tool["input_variables"]
    }
    body = {"call_id": "{{call_id}}"}
    body.update({v["name"]: f"{{{{input.{v['name']}}}}}" for v in tool["input_variables"]})
    return {
        "name": tool["name"],
        "description": tool["description"],
        "integration": "rest_api",
        "action": "post",
        "input_schema": {
            "type": "object",
            "properties": props,
            "required": [v["name"] for v in tool["input_variables"] if v["required"]],
        },
        "body": {
            "url": tool["url"],
            "method": "POST",
            "headers": [
                {"key": "X-Tool-Secret", "value": secret},
                {"key": "Content-Type", "value": "application/json"},
            ],
            "body": body,
        },
        "speech": tool["speech"],
        "timeout": tool["timeout_ms"],
        "response_data": [
            {"name": o["name"], "data": o["jsonpath"], "context": o["name"]}
            for o in tool["output_fields"]
        ],
    }


def apply(client: Bland, tools: list[dict], state: dict) -> dict:
    existing = {
        t["tool"]["name"]: t["id"]
        for t in client._call("GET", f"{settings.API_BASE}/v2/tools", params={"limit": 200})[
            "data"
        ]["tools"]
    }
    for tool in tools:
        name, payload = tool["name"], tool_payload(tool)
        known = state["tools"].get(name)
        if known:
            client.update_tool(known, payload)
            print(f"updated {name} {known}")
        elif name in existing:
            raise BlandError(f"tool {name!r} already exists and was not created by this repo")
        else:
            state["tools"][name] = client.create_tool(payload)
            print(f"created {name} {state['tools'][name]}")
        live_state.save(state)
    return state


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="really call the Bland API")
    args = parser.parse_args(argv)
    tools = resolved(load_spec())
    print(f"Tool URLs use PUBLIC_BASE_URL = {settings.public_base_url()}")
    if not args.apply:
        print("Dry run. Payloads that --apply would send (secret hidden):\n")
        for t in tools:
            print(json.dumps(live_state.mask(tool_payload(t)), indent=2))
        return 0
    apply(Bland(), tools, live_state.load())
    return 0


if __name__ == "__main__":
    sys.exit(main())
