"""Export a conversation's events for the replay player.

python -m app.export_events --conversation-id X --out ./export/X.events.json
"""

import argparse
import json
import sys
from pathlib import Path

from app.db import new_session
from app.services.events import list_events


def export(conversation_id: str) -> list[dict]:
    with new_session() as s:
        events = list_events(s, conversation_id)
        s.commit()
    if not events:
        return []
    t0 = events[0].t
    return [
        {
            "t_ms": int((e.t - t0).total_seconds() * 1000),
            "type": e.type,
            "component": e.component,
            "label": e.label,
            "payload": e.payload or {},
        }
        for e in events
    ]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--conversation-id", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)

    rows = export(args.conversation_id)
    if not rows:
        print(f"No events for conversation {args.conversation_id}", file=sys.stderr)
        return 1
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(rows, indent=2))
    print(f"Wrote {len(rows)} events to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
