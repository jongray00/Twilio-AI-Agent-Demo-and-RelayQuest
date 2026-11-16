"""Status callback and Event Streams ingest: signatures, body hash, event-time ordering."""

import json
from datetime import timedelta

from sqlmodel import select
from twilio.request_validator import RequestValidator

from app.models import Event
from app.timeutil import iso_utc_ms, utcnow

BASE, TOKEN = "https://demo.example.test", "test-auth-token"
CALL = "CA" + "2" * 32
EXEC = "FN" + "3" * 32
STREAM = "/twilio/feed/event-stream"


def ce(kind, data, at):
    return {"specversion": "1.0", "type": kind, "id": "EZ1", "time": iso_utc_ms(at).replace("+00:00", "Z"), "data": data}


def post_stream(client, events, sign_body=None):
    body = json.dumps(events)
    validator = RequestValidator(TOKEN)
    path = f"{STREAM}?bodySHA256={validator.compute_hash(sign_body if sign_body is not None else body)}"
    sig = validator.compute_signature(BASE + path, {})
    return client.post(path, content=body, headers={"X-Twilio-Signature": sig, "Content-Type": "application/json"})


def call_completed(at, sid=CALL):
    params = {"CallSid": sid, "CallStatus": "completed", "CallDuration": "42", "From": "+15550100777"}
    return ce("com.twilio.voice.status-callback.call.completed", {"request": {"parameters": params}}, at)


def test_call_status_callback_records_a_call_status_event(tclient, session):
    r = tclient.post("/twilio/feed/call-status", data={"CallSid": CALL, "CallStatus": "completed", "CallDuration": "42"})
    assert r.status_code == 200
    ev = session.exec(select(Event).where(Event.type == "call.status")).first()
    assert ev.conversation_id == f"call-{CALL}" and ev.label == "completed 42 s"
    assert ev.payload == {"status": "completed", "channel": "status-callback"}


def test_call_status_requires_a_real_signature(client):
    data = {"CallSid": CALL, "CallStatus": "completed"}
    sig = RequestValidator(TOKEN).compute_signature(BASE + "/twilio/feed/call-status", data)
    assert client.post("/twilio/feed/call-status", data=data, headers={"X-Twilio-Signature": sig}).status_code == 200
    assert client.post("/twilio/feed/call-status", data={**data, "CallStatus": "failed"}, headers={"X-Twilio-Signature": sig}).status_code == 403


def test_event_stream_accepts_a_signed_body_and_rejects_tampering(client, session):
    now = utcnow()
    assert post_stream(client, [call_completed(now)]).status_code == 200
    ev = session.exec(select(Event).where(Event.type == "call.status")).first()
    assert ev.payload["channel"] == "event-streams" and ev.label == "completed 42 s"
    # signed for one body, delivered another: the bodySHA256 no longer matches
    assert post_stream(client, [call_completed(now, "CA" + "9" * 32)], sign_body=json.dumps([call_completed(now)])).status_code == 403
    r = client.post(STREAM, content="[]", headers={"Content-Type": "application/json"})
    assert r.status_code == 403
    reasons = [e.payload["reason"] for e in session.exec(select(Event).where(Event.type == "security.rejected"))]
    assert reasons == ["invalid", "missing"]


def test_event_time_not_arrival_time_orders_events(client, session):
    now = utcnow()
    early, late = now - timedelta(seconds=30), now - timedelta(seconds=10)
    # the later event is delivered first
    post_stream(client, [call_completed(late)])
    post_stream(client, [ce("com.twilio.voice.status-callback.call.initiated", {"request": {"parameters": {"CallSid": CALL, "CallStatus": "initiated"}}}, early)])
    shown = client.get("/twilio/ops/events").json()["events"]
    mine = [e for e in shown if e["type"] == "call.status"]
    assert [e["payload"]["status"] for e in mine] == ["initiated", "completed"]
    assert mine[0]["t"] == iso_utc_ms(early)


def test_studio_events_join_the_call_that_started_the_execution(client, session):
    now = utcnow()
    started = ce("com.twilio.studio.flow.execution.started", {"execution_sid": EXEC, "started_by": CALL, "status": "active"}, now - timedelta(seconds=5))
    step = ce("com.twilio.studio.flow.step.ended", {"execution_sid": EXEC, "transitioned_from": "ask_account", "transitioned_to": "lookup_account", "name": "keypress"}, now - timedelta(seconds=4))
    ended = ce("com.twilio.studio.flow.execution.ended", {"execution_sid": EXEC, "status": "ended", "ended_reason": "FLOW_END"}, now - timedelta(seconds=1))
    assert post_stream(client, [started, step, ended]).json()["recorded"] == 3
    rows = session.exec(select(Event).where(Event.component == "studio").order_by(Event.t)).all()
    assert [r.type for r in rows] == ["studio.started", "studio.step", "studio.ended"]
    assert {r.conversation_id for r in rows} == {f"call-{CALL}"}
    assert rows[1].label == "ask_account -> lookup_account"


def test_studio_step_without_a_known_call_uses_the_execution_id(client, session):
    step = ce("com.twilio.studio.flow.step.ended", {"execution_sid": EXEC, "transitioned_from": "a", "transitioned_to": "b", "name": "x"}, utcnow())
    post_stream(client, [step, ce("com.twilio.unknown.thing", {}, utcnow())])
    assert session.exec(select(Event).where(Event.type == "studio.step")).first().conversation_id == f"studio-{EXEC}"


def test_message_events_become_sms_status(client, session):
    msg = ce("com.twilio.messaging.message.delivered", {"messageStatus": "DELIVERED", "messageSid": "SM" + "4" * 32}, utcnow())
    post_stream(client, [msg])
    ev = session.exec(select(Event).where(Event.type == "sms.status")).first()
    assert ev.label == "delivered" and ev.payload == {"status": "delivered"}
