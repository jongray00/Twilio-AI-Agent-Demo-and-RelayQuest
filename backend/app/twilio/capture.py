"""Capture a real run into the replay contract files.

python -m app.twilio.capture --scenario sms-reschedule --conversation-id sms-1-ab12cd34
python -m app.twilio.capture --scenario call-me-continuity --conversation-id X --call-sid CA...

Reads the events, SMS log and voice turns for one conversation from the database in
LAKESHORE_DB, rewrites times relative to the first event, scrubs phone numbers to
(555) 01x-xxxx, and (with --call-sid) downloads the call recording over the REST API.
Reset the demo database before each recorded run so every capture starts from the same state.
"""

import argparse
import sys
from pathlib import Path

from sqlmodel import select

from app.db import new_session
from app.twilio import replay_files as rf
from app.twilio.gateway import NotConfigured, get_gateway
from app.twilio.models import SmsMessage


def capture(
    scenario: str, conversation_id: str, call_sid: str | None = None, out_root: Path | None = None
) -> dict:
    out_dir = (out_root or rf.REPLAY_ROOT) / scenario
    with new_session() as session:
        convs = rf.related_conversations(session, conversation_id)
        events = rf.events_for(session, convs)
        first_message = session.exec(
            select(SmsMessage).where(SmsMessage.conversation_id.in_(convs)).order_by(SmsMessage.t)
        ).first()
        if not events:
            raise SystemExit(f"No events for conversation {conversation_id}")
        t0 = events[0].t
        if first_message is not None and first_message.t < t0:
            t0 = first_message.t
        t_ms = rf.make_t_ms(t0)
        event_rows = rf.build_events(events, t_ms, session)
        messages = rf.build_messages(session, convs, t_ms)
        transcript = rf.build_transcript(session, convs, events, t_ms)
        schedule = rf.build_schedule(
            session, events, rf.SCENARIOS.get(scenario, {}).get("schedule_title", scenario)
        )
        session.commit()

    audio = None
    if call_sid:
        gateway = get_gateway()
        try:
            done = [r for r in gateway.list_recordings(call_sid) if r["status"] == "completed"]
            if done:
                audio = gateway.download_recording(done[0]["sid"])
            else:
                print(f"No completed recording yet for {call_sid}", file=sys.stderr)
        except NotConfigured as exc:
            print(f"Skipping audio: {exc}", file=sys.stderr)

    rf.normalize(event_rows, messages, transcript)
    duration = rf.duration_of(event_rows, messages, transcript)
    files = {
        "meta.json": rf.build_meta(scenario, duration, False, bool(schedule["rows"])),
        "events.json": event_rows,
        "messages.json": messages or None,
        "transcript.json": transcript or None,
        "schedule.json": schedule if schedule["rows"] else None,
    }
    written = rf.write_replay(out_dir, files, audio)
    return {"out_dir": str(out_dir), "files": written, "events": len(event_rows)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scenario", required=True)
    parser.add_argument("--conversation-id", required=True)
    parser.add_argument("--call-sid")
    parser.add_argument("--out-root", type=Path, help="default: web/public/replays/twilio")
    args = parser.parse_args(argv)
    result = capture(args.scenario, args.conversation_id, args.call_sid, args.out_root)
    print(f"Wrote {', '.join(result['files'])} ({result['events']} events) to {result['out_dir']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
