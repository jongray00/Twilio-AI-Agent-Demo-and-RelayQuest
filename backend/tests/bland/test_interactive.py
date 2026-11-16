import json

import httpx
import pytest
from sqlmodel import select

from app.bland import interactive, outbound
from app.bland.api import Bland
from app.models import Event
from app.services import demo_state
from app.services.events import emit

CHAT = "chat-abc"


class FakeBland:
    """A mock Bland API; records every request so tests can assert what was (not) called."""

    def __init__(self, balance=5.0, fail_status=None):
        self.balance, self.fail_status, self.requests = balance, fail_status, []
        self.replies = ["Sure. Can I have your full name and date of birth?"]
        self.completed = False
        self.node = None
        self.chats = 0

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.requests.append((request.method, path, request.content))
        if self.fail_status and path.startswith("/v1/pathway/chat"):
            return httpx.Response(self.fail_status, json={"errors": [{"message": "no balance"}]})
        if path == "/v1/me":
            return httpx.Response(200, json={"billing": {"current_balance": self.balance}})
        if path == "/v1/pathway/chat/create":
            self.chats += 1  # chat ids are unique; the first one is CHAT
            chat_id = CHAT if self.chats == 1 else f"{CHAT}-{self.chats}"
            return httpx.Response(200, json={"data": {"chat_id": chat_id}})
        if path.startswith("/v1/pathway/chat/chat-"):
            body = json.loads(request.content or b"{}")
            said = ["Hi, this is Ava."] if not body.get("message") else self.replies
            return httpx.Response(
                200,
                json={
                    "data": {
                        "assistant_responses": said,
                        "completed": self.completed,
                        "current_node_name": self.node,
                    }
                },
            )
        return httpx.Response(404, json={})

    def paths(self):
        return [p for _, p, _ in self.requests]


@pytest.fixture
def bland(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    monkeypatch.setenv("BLAND_API_KEY", "test-key")
    monkeypatch.setenv("BLAND_PATHWAY_ID", "pathway-1")
    monkeypatch.setenv("BLAND_OUTBOUND_ENABLED", "1")  # must not matter for interactive chats
    fake = FakeBland()
    monkeypatch.setattr(
        interactive, "make_client", lambda: Bland("k", transport=httpx.MockTransport(fake.handler))
    )
    demo_state.store.clear()
    interactive._chat_to_web.clear()
    interactive._status_cache.update(at=0.0, value=None)
    yield fake
    demo_state.store.clear()
    interactive._chat_to_web.clear()


def start(client, channel="text", patient="maria"):
    r = client.post("/bland/interactive/session", json={"channel": channel, "patient": patient})
    assert r.status_code == 200, r.text
    return r.json()


def say(client, sid, words):
    return client.post("/bland/interactive/message", json={"session_id": sid, "text": words})


def test_contract_shapes_and_no_calls(client, bland):
    status = client.get("/bland/interactive/status").json()
    assert status == {"enabled": True, "text": "ok", "voice": "ok"}
    s = start(client, "voice", "james")
    assert set(s) == {"session_id", "conversation_id", "channel", "patient_label", "greeting"}
    assert s["conversation_id"].startswith("web-bland-voice-")
    assert s["patient_label"] == "James C." and s["greeting"] == "Hi, this is Ava."
    m = say(client, s["session_id"], "I need to book a visit").json()
    assert m == {"conversation_id": s["conversation_id"], "replies": [{"text": bland.replies[0]}],
                 "ended": False}  # fmt: skip
    assert client.post("/bland/interactive/reset", json={}).json() == {"ok": True}
    assert say(client, "nope", "x").json()["error"] == "session_not_found"
    assert "/v1/calls" not in bland.paths()
    assert not any(p.startswith("/v1/calls") for p in bland.paths())


def test_session_is_signed_in_before_the_chat_speaks(client, bland, session):
    from app.bland.models import BlandVerifiedPatient
    from app.models import AuditLog

    start(client)
    # request_data is fixed at create, so the plain read happens first and rides on the create call
    create = next(c for m, p, c in bland.requests if p == "/v1/pathway/chat/create")
    sent = json.loads(create)["request_data"]
    assert sent["patient_id"] == demo_state.DEMO_PATIENTS["maria"]
    assert sent["first_name"] == "Maria" and sent["appointment_count"] >= 1
    assert sent["appointment_1_display"] and " with Dr. " in sent["appointment_1_display"]
    assert {"appointment_1_id", "appointment_2_display", "appointment_2_id"} <= set(sent)
    # the verified row, the audited record read and the events all live under the chat id
    rows = session.exec(select(BlandVerifiedPatient)).all()
    assert [(r.call_id, r.patient_id) for r in rows] == [(CHAT, sent["patient_id"])]
    events = session.exec(select(Event).where(Event.conversation_id == CHAT).order_by(Event.id))
    pairs = [(e.type, e.label) for e in events]
    assert pairs[:2] == [("call.started", "Chat started"), ("tool.called", "list_appointments")]
    assert ("tool.result", "list_appointments") in pairs
    audits = session.exec(select(AuditLog).where(AuditLog.conversation_id == CHAT)).all()
    assert [a.action for a in audits] == ["list_appointments"]
    # the first (empty) message goes out after create
    assert bland.paths()[0] == "/v1/pathway/chat/create"
    assert bland.paths()[-1] == f"/v1/pathway/chat/{CHAT}"


def test_signed_in_chat_authorizes_tools_but_another_chat_does_not(client, bland):
    from tests.bland.conftest import tool

    start(client)
    pid = demo_state.DEMO_PATIENTS["maria"]
    ok = tool(client, "list_appointments", {"call_id": CHAT, "patient_id": pid}).json()
    assert ok["success"] is True and ok.get("error") is None
    refused = tool(client, "list_appointments", {"call_id": "other-chat", "patient_id": pid}).json()
    assert refused["success"] is False and refused["error"]


def test_completed_chat_ends(client, bland):
    s = start(client)
    bland.completed = True
    assert say(client, s["session_id"], "bye").json()["ended"] is True


def test_gate_off(client, bland, monkeypatch):
    monkeypatch.delenv("INTERACTIVE_ENABLED")
    assert client.get("/bland/interactive/status").json()["enabled"] is False
    assert bland.requests == []  # a disabled status does not touch Bland
    for path, body in (("session", {"channel": "text", "patient": "maria"}),
                       ("message", {"session_id": "x", "text": "hi"}), ("reset", {})):  # fmt: skip
        assert client.post(f"/bland/interactive/{path}", json=body).status_code == 404


def test_caps_429(client, bland, monkeypatch):
    s = start(client)
    for _ in range(30):
        assert say(client, s["session_id"], "hi").status_code == 200
    r = say(client, s["session_id"], "hi")
    assert r.status_code == 429 and r.json()["error"] == "limit"
    monkeypatch.setattr(demo_state, "HOURLY_MESSAGE_CAP", 30)
    other = start(client)
    assert say(client, other["session_id"], "hi").status_code == 429


def test_unavailable_when_bland_fails(client, bland):
    bland.fail_status = 402
    r = client.post("/bland/interactive/session", json={"channel": "text", "patient": "maria"})
    assert r.status_code == 503 and r.json()["error"] == "agent_unavailable"
    bland.fail_status = None
    s = start(client)
    bland.fail_status = 402
    r = say(client, s["session_id"], "hello")
    assert r.status_code == 503 and r.json()["error"] == "agent_unavailable"
    assert not any(p.startswith("/v1/calls") for p in bland.paths())


def test_status_ok_with_negative_balance(client, bland):
    # A negative balance alone does not block chats (observed live 2026-11-10); a failing
    # send is what reports agent_unavailable (see test_unavailable_when_bland_fails).
    bland.balance = -3.2
    status = client.get("/bland/interactive/status").json()
    assert status["enabled"] is True and status["text"] == "ok" and status["voice"] == "ok"
    assert "3.2" not in json.dumps(status)


def test_status_unavailable_without_key(client, bland, monkeypatch):
    monkeypatch.delenv("BLAND_API_KEY")
    status = client.get("/bland/interactive/status").json()
    assert status["text"] == "unavailable" and "API key" in status["reason"]


def test_ops_scope_maps_chat_id_to_session(client, bland, session):
    s = start(client)
    emit(session, CHAT, "tool.called", "bland-tools", "verify_patient", {"tool": "verify_patient"})
    session.commit()
    conv = s["conversation_id"]
    events = client.get(f"/bland/ops/events?conversation_id={conv}").json()
    assert {e["conversation_id"] for e in events["events"]} == {conv}
    assert {"call.started", "tool.called"} <= {e["type"] for e in events["events"]}
    assert client.get("/bland/ops/events?conversation_id=web-bland-text-zzz").json()["count"] == 0
    assert client.get(f"/bland/ops/summary?conversation_id={conv}").json()["conversations"] == 1


def test_waitlist_offers_from_interactive_chat_stay_dry_run(client, bland, session):
    start(client)  # BLAND_OUTBOUND_ENABLED=1 in this fixture; post_call is patched to raise
    results = outbound.waitlist_offer_calls([(1, 2, 5)], CHAT)
    assert results[0]["queued"] is False
    offered = session.exec(
        select(Event).where(Event.conversation_id == CHAT, Event.type == "waitlist.offer_call")
    ).all()
    assert len(offered) == 1 and offered[0].payload["queued"] is False


def test_stream_filters_to_one_conversation_and_renames(client, bland, session):
    import asyncio

    from app.bland.ops import SCOPE
    from app.models import Event
    from app.routers.ops import event_stream
    from app.timeutil import utcnow

    s = start(client)
    conv = s["conversation_id"]

    def ev(i, cid):
        return {"id": i, "conversation_id": cid, "component": "bland-tools"}

    async def run():
        row = [Event(conversation_id=CHAT, t=utcnow(), type="tool.called", component="bland-tools",
                     label="x", payload={})]  # fmt: skip
        session.add_all(row)
        other = Event(conversation_id="other-chat", t=utcnow(), type="tool.called",
                      component="bland-tools", label="y", payload={})  # fmt: skip
        session.add(other)
        session.commit()
        queue: asyncio.Queue = asyncio.Queue()
        await queue.put(ev(other.id, "other-chat"))
        await queue.put(ev(row[0].id, CHAT))
        calls = iter([False, False, True])

        async def disconnected():
            return next(calls)

        return [
            f
            async for f in event_stream(
                SCOPE, queue, disconnected, conversation_id=conv, aliases=interactive.chat_aliases
            )
        ]

    frames = asyncio.run(run())
    data = [json.loads(f.split("data: ")[1]) for f in frames if "data: " in f]
    assert [d["conversation_id"] for d in data] == [conv]


def test_chat_reaching_an_end_node_is_ended_even_if_not_flagged_completed(client, bland):
    s = start(client)
    bland.node = "Help: offer times"
    assert say(client, s["session_id"], "hi").json()["ended"] is False
    bland.node = "End call"
    assert say(client, s["session_id"], "no thanks").json()["ended"] is True
    bland.node = "Transfer (front desk)"
    assert say(client, s["session_id"], "x").json()["ended"] is True


def test_interactive_chat_waitlist_matching_is_demo_patients_only(client, bland, session):
    from datetime import timedelta

    from app.models import Appointment, Provider, Slot, WaitlistEntry
    from app.services import waitlist
    from app.timeutil import utcnow

    james = session.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == 2)).first()
    session.add(
        WaitlistEntry(
            patient_id=50, visit_type=james.visit_type, clinic_id=james.clinic_id,
            earliest_date=james.earliest_date, latest_date=james.latest_date,
            created_at=utcnow() - timedelta(days=1),
        )
    )  # fmt: skip
    session.commit()
    appt = session.exec(select(Appointment).where(Appointment.patient_id == 1)).first()
    slot = session.get(Slot, appt.slot_id)
    prov = session.get(Provider, slot.provider_id)
    session.commit()
    start(client)
    plain = {e.patient_id for e in waitlist.matching_entries(session, slot, prov, 1, "chat-other")}
    web = {e.patient_id for e in waitlist.matching_entries(session, slot, prov, 1, CHAT)}
    assert 50 in plain and web == {2}


def test_each_reply_records_the_pathway_step_for_the_live_diagram(client, bland, session):
    bland.node = "Greet"
    s = start(client)
    bland.node = "Clinic question"
    say(client, s["session_id"], "Where do I park?")
    rows = client.get(f"/bland/ops/events?conversation_id={s['conversation_id']}").json()["events"]
    nodes = [e["label"] for e in rows if e["type"] == "pathway.node"]
    assert nodes == ["Greet", "Clinic question"]
