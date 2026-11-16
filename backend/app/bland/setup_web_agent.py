"""Create the Bland web agent used by the patient portal's Call us button.

python -m app.bland.setup_web_agent          dry run: prints the plan, calls nothing
python -m app.bland.setup_web_agent --apply  creates the web agent, stores web_agent_id

The agent runs the existing pathway (pathway_id from live_state.json), capped at 5 minutes.
"""

import argparse
import sys

from app.bland import live_state
from app.bland.api import Bland, BlandError

MAX_MINUTES = 5
PROMPT = "Lakeshore Family Health front desk assistant. The pathway drives the conversation."


def main(argv: list[str] | None = None, client: Bland | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args(argv)
    state = live_state.load()
    pathway = state.get("pathway_id")
    if not pathway:
        print("No pathway_id in live_state.json. Sync the pathway first.")
        return 1
    if state.get("web_agent_id"):
        print(f"A web agent already exists ({state['web_agent_id']}). Nothing to do.")
        return 0
    if not args.apply:
        print("Dry run. Nothing is created. Run with --apply to do this:")
        print(f"  Create a web agent on pathway {pathway} with max_duration {MAX_MINUTES} minutes.")
        print("  Store web_agent_id in app/bland/live_state.json.")
        return 0
    try:
        agent_id = (client or Bland()).create_web_agent(pathway, MAX_MINUTES, PROMPT)
    except BlandError as exc:
        print(f"Create failed: {exc}")
        return 1
    live_state.save({**state, "web_agent_id": agent_id})
    print(f"Web agent created: {agent_id}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
