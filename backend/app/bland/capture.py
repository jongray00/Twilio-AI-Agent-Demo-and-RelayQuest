"""Capture a real Bland call into a replay folder.

python -m app.bland.capture --scenario inbound-booking --call-id <bland call id>

Reset the demo database before recording the call (POST /admin/reset-demo), so the events for
this call_id are the only ones in play. Writes web/public/replays/bland/<scenario>/
{meta.json, events.json, transcript.json, audio.*} with phone numbers scrubbed.

Call details: GET https://api.bland.ai/v1/calls/{call_id} (authorization header); fields are
documented at docs.bland.ai/api-v1/get/calls-id.md. The recording is fetched from the
`recording_url` field of that response. Real captures are meta.simulated = false.
"""

import argparse
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import httpx

from app.bland import settings
from app.bland.scenario_meta import SCENARIOS, metric_for
from app.bland.scrub import scrub
from app.config import demo_patient_phone, demo_waitlist_phone

REPLAY_ROOT = Path(__file__).resolve().parents[3] / "web/public/replays/bland"
SPEAKERS = {"user": "patient", "assistant": "agent"}  # robot / agent-action rows are skipped
WORDS_PER_SECOND = 2.6


def parse_ts(value: str) -> datetime:
    """ISO 8601 (with Z or offset) to naive UTC, matching how events are stored."""
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).replace(tzinfo=None)


def fetch_details(client: httpx.Client, call_id: str, api_key: str) -> dict:
    # the key is sent per request, never as a client default, so it can't reach the recording host
    resp = client.get(
        f"{settings.API_BASE}/v1/calls/{call_id}", headers={"authorization": f"Bearer {api_key}"}
    )
    resp.raise_for_status()
    return resp.json()


def build_transcript(details: dict, t0: datetime) -> list[dict]:
    rows = [t for t in details.get("transcripts") or [] if t.get("user") in SPEAKERS]
    out = []
    for i, row in enumerate(rows):
        start = int((parse_ts(row["created_at"]) - t0).total_seconds() * 1000)
        if i + 1 < len(rows):
            end = int((parse_ts(rows[i + 1]["created_at"]) - t0).total_seconds() * 1000)
        else:
            end = start + int(len(row["text"].split()) / WORDS_PER_SECOND * 1000)
        out.append(
            {
                "t_ms": max(start, 0),
                "end_ms": max(end, start),
                "speaker": SPEAKERS[row["user"]],
                "text": row["text"],
            }
        )
    return out


def build_events(events: list, t0: datetime) -> list[dict]:
    return [
        {
            "t_ms": max(int((e.t - t0).total_seconds() * 1000), 0),
            "type": e.type,
            "component": e.component,
            "label": e.label,
            "payload": e.payload or {},
        }
        for e in events
    ]


def download_audio(client: httpx.Client, url: str, folder: Path) -> str | None:
    resp = client.get(url, follow_redirects=True)
    if resp.status_code != 200:
        return None
    ext = "mp3" if "mpeg" in resp.headers.get("content-type", "") else "wav"
    (folder / f"audio.{ext}").write_bytes(resp.content)
    return f"audio.{ext}"


def capture(
    scenario: str,
    call_id: str,
    client: httpx.Client,
    api_key: str,
    out_root: Path = REPLAY_ROOT,
    with_audio: bool = True,
) -> dict:
    from app.db import new_session
    from app.services.events import list_events

    details = fetch_details(client, call_id, api_key)
    with new_session() as s:
        events = list_events(s, call_id)
        s.commit()

    stamps = [e.t for e in events]
    stamps += [parse_ts(t["created_at"]) for t in details.get("transcripts") or []]
    if details.get("started_at"):
        stamps.append(parse_ts(details["started_at"]))
    if not stamps:
        raise SystemExit(f"No events or transcript for call {call_id}.")
    t0 = min(stamps)

    transcript = build_transcript(details, t0)
    ev = build_events(events, t0)
    duration_ms = max(
        [int(float(details.get("corrected_duration") or 0) * 1000)]
        + [r["end_ms"] for r in transcript]
        + [e["t_ms"] for e in ev]
    )
    copy = SCENARIOS.get(scenario, {})
    meta = {
        "scenario": scenario,
        "title": copy.get("title", scenario),
        "story": copy.get("story", "TODO: one paragraph story"),
        "metric": metric_for(scenario, ev) if copy else "TODO: one headline metric",
        "talking_points": copy.get("talking_points", ["TODO", "TODO", "TODO"]),
        "simulated": False,
        "duration_ms": duration_ms,
    }

    folder = out_root / scenario
    folder.mkdir(parents=True, exist_ok=True)
    extra = (demo_patient_phone(), demo_waitlist_phone(), details.get("from"), details.get("to"))
    audio = None
    if with_audio and details.get("recording_url"):
        audio = download_audio(client, details["recording_url"], folder)
    for name, data in (("meta", meta), ("events", ev), ("transcript", transcript)):
        (folder / f"{name}.json").write_text(json.dumps(scrub(data, extra), indent=2))
    return {
        "folder": str(folder),
        "events": len(ev),
        "transcript": len(transcript),
        "audio": audio,
        "duration_ms": duration_ms,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scenario", required=True)
    parser.add_argument("--call-id", required=True)
    parser.add_argument("--out-root", type=Path, default=REPLAY_ROOT)
    parser.add_argument("--no-audio", action="store_true")
    args = parser.parse_args(argv)
    key = settings.api_key()
    if not key:
        print("BLAND_API_KEY is not set; capture needs it to fetch call details.", file=sys.stderr)
        return 2
    with httpx.Client(timeout=30) as client:
        info = capture(args.scenario, args.call_id, client, key, args.out_root, not args.no_audio)
    print(json.dumps(info, indent=2))
    if info["audio"] is None:
        print("No audio saved (no recording_url, or download failed).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
