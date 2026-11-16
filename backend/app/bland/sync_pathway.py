"""Create or update the "Lakeshore Front Desk" pathway and its knowledge base in Bland.

python -m app.bland.sync_pathway            print the pathway JSON (secret hidden)
python -m app.bland.sync_pathway --apply    create/update via POST /v1/pathway/create and
                                            POST /v1/pathway/{id}, upload the knowledge text

Endpoints confirmed live (see LIVE.md). The pathway id and knowledge item id are kept in
live_state.json. Inbound number configuration is printed only (no number is purchased or edited).
"""

import argparse
import json
import sys
from pathlib import Path

from app.bland import live_state, pathway_def, settings
from app.bland.api import Bland

KB_PATH = Path(__file__).with_name("knowledge_base.md")


def resolved() -> dict:
    pathway = pathway_def.build()
    kb = KB_PATH.read_text()
    for node in pathway["nodes"]:
        if node.get("data", {}).get("kb") == "{{KNOWLEDGE_BASE_TEXT}}":
            node["data"]["kb"] = kb
    return pathway


def inbound_config() -> dict:
    """Body for POST /v1/inbound/{phone_number} (printed, not sent)."""
    return {
        "pathway_id": settings.pathway_id() or "<BLAND_PATHWAY_ID>",
        "record": True,
        "webhook": "<PUBLIC_BASE_URL>/bland/webhook/post-call?token=<BLAND_TOOL_SECRET>",
        "max_duration": 15,
        "timezone": "America/Chicago",
    }


def apply(client: Bland, pathway: dict, state: dict) -> dict:
    if not state.get("kb_id"):
        state["kb_id"] = client.learn_text(
            "Lakeshore Family Health knowledge base",
            KB_PATH.read_text(),
            "Hours, locations, parking, what to bring, cancellation policy (fictional)",
        )
        print("uploaded knowledge item", state["kb_id"])
    if not state.get("pathway_id"):
        state["pathway_id"] = client.create_pathway(pathway["name"], pathway["description"])
        print("created pathway", state["pathway_id"])
    live_state.save(state)
    client.update_pathway(state["pathway_id"], pathway)
    print("updated pathway", state["pathway_id"])
    return state


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="really call the Bland API")
    args = parser.parse_args(argv)
    pathway = resolved()
    if not args.apply:
        print("Dry run (nothing sent). Pathway JSON, secret hidden:\n")
        print(json.dumps(live_state.mask(pathway), indent=2))
        print("\nInbound number config (apply in the dashboard):")
        print(json.dumps(inbound_config(), indent=2))
        return 0
    apply(Bland(), pathway, live_state.load())
    return 0


if __name__ == "__main__":
    sys.exit(main())
