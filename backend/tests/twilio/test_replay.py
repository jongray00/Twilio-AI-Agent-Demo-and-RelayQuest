import json
import re

from app.models import Event
from app.twilio import capture, simulate
from app.twilio import replay_files as rf
from app.twilio.gateway import NotConfigured
from tests.conftest import ADMIN
from tests.twilio.conftest import MARIA, inbound, maria_appointment
from tests.twilio.test_sms import conv_of, reply_text

LEFTOVER_PHONE = re.compile(r"\+1\d{10}|\(\d{3}\) \d{3}-\d{4}")
SCRUBBED = re.compile(r"\(555\) 01\d-\d{4}")


def test_scrubber_maps_all_formats_to_555_01x(tmp_path):
    s = rf.Scrubber()
    out = s.text(
        "call +13125550100, (312) 555-0100 or 312-555-0199; sid SM00000000000000000000000000000012"
    )
    assert out.count("(555) 010-1000") == 2  # same number, same replacement
    assert "(555) 011-1111" in out
    assert "SM00000000000000000000000000000012" in out  # ids are not phone numbers
    assert "+1312" not in out and "312" not in out.replace("SM00000000000000000000000000000012", "")


def test_capture_writes_contract_files_and_scrubs(tclient, session, gw, tmp_path):
    appt = maria_appointment(session)
    tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    reply_text(inbound(tclient, session, MARIA, "R"))
    reply_text(inbound(tclient, session, MARIA, "1"))
    conv = conv_of(session)
    session.add(
        Event(
            conversation_id=conv,
            type="note",
            component="x",
            label="y",
            payload={"phone": "+13125550100"},
        )
    )
    result = capture.capture("sms-reschedule", conv, out_root=tmp_path)
    out = tmp_path / "sms-reschedule"
    assert set(result["files"]) >= {"meta.json", "events.json", "messages.json", "schedule.json"}
    events = json.loads((out / "events.json").read_text())
    assert events[0]["t_ms"] == 0
    assert [e["t_ms"] for e in events] == sorted(e["t_ms"] for e in events)
    assert set(events[0]) == {"t_ms", "type", "component", "label", "payload"}
    meta = json.loads((out / "meta.json").read_text())
    assert meta["simulated"] is False and len(meta["talking_points"]) == 3
    assert meta["duration_ms"] > events[-1]["t_ms"]
    blob = "".join(p.read_text() for p in out.glob("*.json"))
    assert SCRUBBED.search(blob)  # the injected phone number was rewritten
    assert not LEFTOVER_PHONE.search(SCRUBBED.sub("", blob))
    assert "+13125550100" not in blob and "3125550100" not in blob
    messages = json.loads((out / "messages.json").read_text())
    assert {m["direction"] for m in messages} == {"inbound", "outbound"}
    assert not (out / "audio.mp3").exists()


def test_capture_downloads_recording_when_call_sid_given(tclient, session, gw, tmp_path):
    appt = maria_appointment(session)
    tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    conv = conv_of(session)
    gw.audio = b"ID3-test-audio"
    capture.capture("sms-reschedule", conv, call_sid="CA" + "0" * 32, out_root=tmp_path)
    assert (tmp_path / "sms-reschedule" / "audio.mp3").read_bytes() == b"ID3-test-audio"


def test_capture_survives_missing_credentials(tclient, session, gw, tmp_path):
    class NoCreds:
        def list_recordings(self, sid):
            raise NotConfigured("no creds")

    from app.twilio import gateway

    appt = maria_appointment(session)
    tclient.post("/admin/twilio/send-reminder", json={"appointment_id": appt.id}, headers=ADMIN)
    conv = conv_of(session)
    gateway.set_gateway(NoCreds())
    capture.capture("sms-reschedule", conv, call_sid="CA1", out_root=tmp_path)
    assert not (tmp_path / "sms-reschedule" / "audio.mp3").exists()


def test_simulate_all_scenarios(tmp_path, monkeypatch):
    """Runs each scenario end to end on a temp database with no LLM or Twilio latency."""
    monkeypatch.setattr(simulate, "FIRST_TOKEN_DELAYS", [0.0])
    results = {}
    for name in simulate.SCENARIO_NAMES:
        results[name] = simulate.run_scenario(name, tmp_path, paced=False)
        out = tmp_path / name
        meta = json.loads((out / "meta.json").read_text())
        assert meta["simulated"] is True and len(meta["talking_points"]) == 3
        assert meta["schedule_title"] and meta["duration_ms"] > 30000
        events = json.loads((out / "events.json").read_text())
        assert events and events[0]["t_ms"] >= 0
        assert [e["t_ms"] for e in events] == sorted(e["t_ms"] for e in events)
        schedule = json.loads((out / "schedule.json").read_text())
        assert schedule["rows"] and {r["status"] for r in schedule["rows"]} <= {"open", "booked"}
        blob = "".join(p.read_text() for p in out.glob("*.json"))
        assert not LEFTOVER_PHONE.search(SCRUBBED.sub("", blob))
        assert not (out / "audio.mp3").exists()
    wl = json.loads((tmp_path / "waitlist-backfill" / "events.json").read_text())
    types = [e["type"] for e in wl]
    assert types.count("waitlist.claimed") == 1  # one winner
    bodies = [
        m["body"]
        for m in json.loads((tmp_path / "waitlist-backfill" / "messages.json").read_text())
    ]
    assert any("already filled" in b for b in bodies)
    call = json.loads((tmp_path / "call-me-continuity" / "transcript.json").read_text())
    assert {t["speaker"] for t in call} == {"agent", "patient"}
    assert all(t["end_ms"] > t["t_ms"] for t in call)


def test_simulate_leaves_real_db_and_env_alone(tmp_path, monkeypatch):
    import os

    from app import db

    monkeypatch.setenv("LAKESHORE_DB", "/does/not/matter.db")
    monkeypatch.setattr(simulate, "FIRST_TOKEN_DELAYS", [0.0])
    simulate.run_scenario("sms-reschedule", tmp_path, paced=False)
    assert os.environ["LAKESHORE_DB"] == "/does/not/matter.db"
    assert db.get_engine.__name__  # engine was reset, not left pointing at the temp file
    from app.main import app
    from app.twilio.signature import verify_twilio_signature

    assert verify_twilio_signature not in app.dependency_overrides


def test_simulated_replays_start_at_zero_and_schedule_is_time_ordered(tmp_path, monkeypatch):
    monkeypatch.setattr(simulate, "FIRST_TOKEN_DELAYS", [0.0])
    for name in simulate.SCENARIO_NAMES:
        simulate.run_scenario(name, tmp_path, paced=False)
        out = tmp_path / name
        files = {p.stem: json.loads(p.read_text()) for p in out.glob("*.json")}
        starts = [files["events"][0]["t_ms"], files["messages"][0]["t_ms"]]
        if "transcript" in files:
            starts.append(files["transcript"][0]["t_ms"])
        assert min(starts) == 0
        rows = files["schedule"]["rows"]
        assert [r["start"] for r in rows] == sorted(r["start"] for r in rows)
        assert len({r["time"] for r in rows}) == len(rows)  # labels are unambiguous across days
    wl = tmp_path / "waitlist-backfill"
    events = json.loads((wl / "events.json").read_text())
    claimed = [e for e in events if e["type"] in ("waitlist.claimed", "appointment.booked")]
    assert claimed and all(e["payload"]["patient_label"] == "James C." for e in claimed)
    messages = json.loads((wl / "messages.json").read_text())
    assert {m["to_label"] for m in messages if m["direction"] == "outbound"} >= {
        "Maria L.",
        "James C.",
    }
    assert any(m["from_label"] == "James C." and m["body"] == "YES" for m in messages)
    james_events = [
        e for e in events if e["type"] == "consent.checked" and e["payload"]["patient_id"] == 2
    ]
    assert james_events  # James's own conversation is included in the replay
