"""Ids of the objects this repo created in the Bland account (no secrets), so syncs update them
in place and never touch tools or pathways it did not create."""

import json
from pathlib import Path

PATH = Path(__file__).with_name("live_state.json")


def load() -> dict:
    if PATH.exists():
        return json.loads(PATH.read_text())
    return {"tools": {}, "pathway_id": None, "kb_id": None}


def save(state: dict) -> None:
    PATH.write_text(json.dumps(state, indent=2, sort_keys=True) + "\n")


def mask(obj):
    """Copy of `obj` with X-Tool-Secret header values hidden, for printing."""
    if isinstance(obj, dict):
        if str(obj.get("key", "")).lower() == "x-tool-secret":  # {"key": ..., "value": ...} form
            return {**obj, "value": "<hidden>"}
        return {
            k: ("<hidden>" if k.lower() == "x-tool-secret" else mask(v)) for k, v in obj.items()
        }
    if isinstance(obj, list):
        return [mask(v) for v in obj]
    return obj
