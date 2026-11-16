"""Visitor API: /twilio/visitor/* and the visitor_<id> path through the Conversations webhook."""

import jwt
import pytest
from sqlmodel import select

from app import db
from app.models import Event, Handoff, Patient
from app.services import demo_state, visitors
from app.timeutil import utcnow
from app.twilio import visitor, web

ENV = {
    "TWILIO_API_KEY_SID": "SK" + "1" * 32,
    "TWILIO_API_KEY_SECRET": "super-secret-api-key-value-0123456789",
    "TWILIO_TWIML_APP_SID": "AP" + "2" * 32,
    "TWILIO_CONVERSATIONS_SERVICE_SID": "IS" + "3" * 32,
}
A, B = "a" * 20, "b" * 20


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)
    demo_state.store.clear()
    yield
    demo_state.store.clear()


@pytest.fixture
def db_session(db_file):
    with db.new_session() as s:
        yield s


def start(client, vid=A):
    r = client.post("/twilio/visitor/start", json={"visitor_id": vid})
    assert r.status_code == 200, r.text
    return r.json()


def hook(client, conversation_sid, author, body, sid="IM1"):
    return client.post(
        f"/twilio/web/conversations-webhook?t={web.webhook_key()}",
        data={"ConversationSid": conversation_sid, "MessageSid": sid, "Author": author,
              "Body": body, "ClientIdentity": author},
    )  # fmt: skip


def add_event(session, conversation_id, label):
    session.add(Event(conversation_id=conversation_id, type="tool.called", component="crm",
                      label=label, payload={}))  # fmt: skip
    session.commit()


def test_start_returns_token_identity_and_links(client, gw, session):
    out = start(client)
    assert out["identity"] == f"visitor_{A}"
    claims = jwt.decode(out["token"], options={"verify_signature": False})
    assert claims["grants"]["identity"] == f"visitor_{A}"
    assert out["account_number"] == "1001" and out["patient_label"] == "Maria L."
    assert out["visits"] and out["conversation_sid"] == gw.conversations[0]["sid"]
    assert gw.conversations[0]["identity"] == f"visitor_{A}"
    assert visitors.conversations_for(session, A) == [out["conversation_id"]]
    assert gw.sms == []


def test_bad_visitor_id_is_400(client, gw):
    for bad in ("../x", "short", "A" * 20, "a" * 20 + "\n"):
        r = client.post("/twilio/visitor/start", json={"visitor_id": bad})
        assert r.status_code == 400 and r.json()["error"] == "bad_visitor"
    for path in ("events", "handoff"):
        r = client.get(f"/twilio/visitor/{path}", params={"visitor_id": "nope"})
        assert r.status_code == 400 and r.json()["error"] == "bad_visitor"
    assert client.get("/twilio/visitor/events").status_code == 400


def test_events_are_per_visitor(client, gw, session):
    a, b = start(client, A), start(client, B)
    add_event(session, a["conversation_id"], "only-a")
    add_event(session, b["conversation_id"], "only-b")
    labels_a = {e["label"] for e in client.get("/twilio/visitor/events", params={"visitor_id": A}).json()["events"]}
    labels_b = {e["label"] for e in client.get("/twilio/visitor/events", params={"visitor_id": B}).json()["events"]}
    assert "only-a" in labels_a and "only-b" not in labels_a
    assert "only-b" in labels_b and "only-a" not in labels_b
    assert client.get("/twilio/visitor/events", params={"visitor_id": "c" * 20}).json() == {"events": []}


def test_events_since_filters(client, gw, session):
    a = start(client)
    add_event(session, a["conversation_id"], "late")
    get = lambda since: client.get(  # noqa: E731
        "/twilio/visitor/events", params={"visitor_id": A, "since": since}
    ).json()["events"]
    assert get("2000-01-01T00:00:00Z")
    assert get("2999-01-01T00:00:00Z") == []


def test_handoff_404_then_scrubbed_latest(client, gw, session):
    out = start(client)
    r = client.get("/twilio/visitor/handoff", params={"visitor_id": A})
    assert r.status_code == 404 and r.json()["error"] == "no_handoff"
    session.add(Handoff(conversation_id=out["conversation_id"], reason="asked_for_human",
                        summary="old"))  # fmt: skip
    session.add(Handoff(conversation_id=out["conversation_id"], reason="medical",
                        summary="Call me on +13125551234"))  # fmt: skip
    session.commit()
    body = client.get("/twilio/visitor/handoff", params={"visitor_id": A}).json()
    assert body["reason"] == "medical" and "3125551234" not in body["summary"]
    other = client.get("/twilio/visitor/handoff", params={"visitor_id": B})
    assert other.status_code == 404


def test_status(client):
    assert client.get("/twilio/visitor/status").json() == {"live": True, "resting": False, "voice_allowed": True}


def test_status_not_live_when_disabled(client, monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "0")
    assert client.get("/twilio/visitor/status").json() == {"live": False, "resting": False, "voice_allowed": True}


def test_identity_helpers():
    assert visitor.visitor_identity(A) == f"visitor_{A}"
    assert visitor.visitor_from_identity(f"visitor_{A}") == A
    assert visitor.visitor_from_identity(f"client:visitor_{A}") == A
    for bad in ("patient_1", "visitor_x", f"visitor_{A}\n", None, ""):
        assert visitor.visitor_from_identity(bad) is None


def test_webhook_answers_visitor_with_their_patient(client, gw, db_session):
    out = start(client)
    sid = out["conversation_sid"]
    before = len(gw.conversation_messages)
    assert hook(client, sid, f"visitor_{A}", "What are your hours?").json() == {"ok": True}
    assert len(gw.conversation_messages) == before + 1
    assert gw.conversation_messages[-1]["author"] == "Ava"
    # another visitor's identity, and a patient identity, are not this conversation's author
    assert hook(client, sid, f"visitor_{B}", "hi", sid="IM2").json()["ignored"]
    assert hook(client, sid, "patient_1", "hi", sid="IM3").json()["ignored"]
    sess = web.by_conversation(sid)
    assert sess.extra["patient_id"] == visitors.get_or_create(db_session, A, utcnow()).id != 1


# ---------- final review fixes: I2 (purge), minor (bad since) ----------


def test_bad_since_is_400_not_500(client, gw):
    start(client)
    r = client.get("/twilio/visitor/events", params={"visitor_id": A, "since": "garbage"})
    assert r.status_code == 400 and r.json()["error"] == "bad_since"


def test_start_purges_expired_visitors_at_most_every_five_minutes(client, gw, db_session, monkeypatch):
    from datetime import timedelta

    from app.models import Visitor

    old = visitors.get_or_create(db_session, B, utcnow() - timedelta(hours=25))
    db_session.get(Visitor, B).created_at = utcnow() - timedelta(hours=25)
    db_session.commit()
    clock = {"t": 1000.0}
    monkeypatch.setattr(visitor.time, "monotonic", lambda: clock["t"])
    monkeypatch.setitem(visitor._purge, "at", clock["t"] - 10)  # swept 10 s ago: throttled
    start(client, A)
    with db.new_session() as s:
        assert s.get(Visitor, B) is not None
    clock["t"] += visitor.PURGE_EVERY_S
    start(client, A)
    with db.new_session() as s:
        assert s.get(Visitor, B) is None and s.get(Patient, old.id) is None
        assert s.get(Visitor, A) is not None


def test_start_refreshes_the_visitor_ttl(client, gw, db_session, monkeypatch):
    from datetime import timedelta

    from app.models import Visitor

    visitors.get_or_create(db_session, A, utcnow())
    db_session.get(Visitor, A).created_at = utcnow() - timedelta(hours=23, minutes=59)
    db_session.commit()
    start(client, A)
    with db.new_session() as s:
        assert utcnow() - s.get(Visitor, A).created_at < timedelta(minutes=1)
        assert visitors.purge_expired(s, utcnow() + timedelta(minutes=5)) == 0
