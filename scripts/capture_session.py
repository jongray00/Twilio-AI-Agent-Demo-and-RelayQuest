"""Save a live session for the Live page's replay fallback.

  backend/.venv/bin/python scripts/capture_session.py --since 2026-11-17T14:00:00Z [--out web/public/replays/twilio/live-capture]

Reads GET /twilio/ops/events and GET /twilio/live/transcript (with ADMIN_TOKEN from backend/.env as
X-Admin-Token) from the local backend and writes three
files, keeping the field names the endpoints return (both endpoints already scrub phone numbers):
  events.json      the `events` list from /twilio/ops/events
  transcript.json  the `items` list from /twilio/live/transcript
  meta.json        what was captured and when
"""

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import common
import httpx


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--since", required=True, help="ISO 8601 start time, for example 2026-11-17T14:00:00Z")
    ap.add_argument("--out", default="web/public/replays/twilio/live-capture")
    args = ap.parse_args()
    base = f"http://localhost:{common.env.get('PORT') or '8200'}"
    out = Path(args.out)
    if not out.is_absolute():
        out = common.ROOT / out
    try:
        events = httpx.get(f"{base}/twilio/ops/events", params={"since": args.since}, timeout=15)
        common.need("ADMIN_TOKEN")
        transcript = httpx.get(f"{base}/twilio/live/transcript", params={"since": args.since},
                               headers={"X-Admin-Token": common.env["ADMIN_TOKEN"]}, timeout=15)
        events.raise_for_status()
        transcript.raise_for_status()
    except httpx.HTTPError as exc:
        print(f"could not read the backend at {base}: {exc}")
        return 1
    ev, items = events.json()["events"], transcript.json()["items"]
    out.mkdir(parents=True, exist_ok=True)
    (out / "events.json").write_text(json.dumps(ev, indent=2) + "\n")
    (out / "transcript.json").write_text(json.dumps(items, indent=2) + "\n")
    meta = {
        "scenario": out.name,
        "title": "Captured live session",
        "simulated": False,
        "since": args.since,
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "event_count": len(ev),
        "transcript_count": len(items),
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(f"wrote {len(ev)} events and {len(items)} transcript items to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
