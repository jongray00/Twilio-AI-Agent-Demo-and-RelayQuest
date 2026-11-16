"""Patient web widget on Bland: sign-in ticket, call token, chat, web agent setup."""

import json

import httpx
import pytest
from sqlmodel import select

from app.bland import interactive, live_state, pathway_def, portal_link, setup_web_agent, ticket
from app.bland.api import Bland
from app.models import Event
from app.services import demo_state
from tests.bland.conftest import tool
from tests.bland.test_interactive import FakeBland

MARIA, JAMES = 1, 2


def _tamper(t: str) -> str:
    """Change the last character. A fixed "0" would equal it 1 time in 16 (hex MAC), and the MAC
    changes every second, so that version failed only when the run hit such a second."""
    return t[:-1] + ("1" if t.endswith("0") else "0")


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    monkeypatch.setenv("BLAND_API_KEY", "test-key")
    monkeypatch.setenv("BLAND_PATHWAY_ID", "pathway-1")
    demo_state.store.clear()
    portal_link.clear()
    interactive._chat_to_web.clear()
    interactive._status_cache.update(at=0.0, value=None)
    yield
    demo_state.store.clear()
    portal_link.clear()
    interactive._chat_to_web.clear()


class WebFake(FakeBland):
    def __init__(self):
        super().__init__()
        self.authorized = []

    def handler(self, request):
        if request.url.path.endswith("/authorize"):
            self.requests.append((request.method, request.url.path, request.content))
            self.authorized.append(json.loads(request.content))
            return httpx.Response(200, json={"token": "one-time-token"})
        return super().handler(request)


@pytest.fixture
def fake(monkeypatch):
    f = WebFake()
    monkeypatch.setattr(
        interactive, "make_client", lambda: Bland("k", transport=httpx.MockTransport(f.handler))
    )
    monkeypatch.setattr(live_state, "load", lambda: {"web_agent_id": "agent-1", "tools": {}})
    return f


def test_ticket_is_for_one_patient_and_can_expire():
    t = ticket.make(MARIA)
    assert ticket.valid(t, MARIA)
    assert not ticket.valid(t, JAMES)
    stamp, mac = t.split(".")
    assert not ticket.valid(f"{int(stamp) + 60}.{mac}", MARIA)  # tampered expiry
    assert not ticket.valid(_tamper(f"{stamp}.{mac}"), MARIA)  # tampered mac
    assert not ticket.valid("garbage", MARIA) and not ticket.valid(None, MARIA)
    assert not ticket.valid(t, MARIA, now=ticket.TTL_SECONDS + 10**10)  # expired


def test_tools_accept_a_valid_ticket_without_a_verified_row(client):
    body = {"call_id": "web-call-1", "patient_id": MARIA, "signin_ticket": ticket.make(MARIA)}
    r = tool(client, "list_appointments", body).json()
    assert r["success"] is True and r["count"] >= 1
    other = {"call_id": "web-call-1", "patient_id": JAMES, "signin_ticket": ticket.make(MARIA)}
    assert tool(client, "list_appointments", other).json()["error"] == "not_verified"
    tampered = {**body, "signin_ticket": _tamper(ticket.make(MARIA))}
    assert tool(client, "list_appointments", tampered).json()["error"] == "not_verified"
    bare = {"call_id": "web-call-1", "patient_id": MARIA}
    assert tool(client, "list_appointments", bare).json()["error"] == "not_verified"
    unresolved = {**bare, "signin_ticket": "{{signin_ticket}}"}
    assert tool(client, "list_appointments", unresolved).json()["error"] == "not_verified"


def test_appointment_tools_check_the_ticket_against_the_owner(client, db_file):
    from app.db import new_session
    from app.models import Appointment

    with new_session() as s:
        maria_appt = s.exec(select(Appointment).where(Appointment.patient_id == MARIA)).first()
        s.commit()
    mine = {"call_id": "c9", "appointment_id": maria_appt.id, "signin_ticket": ticket.make(MARIA)}
    theirs = {**mine, "signin_ticket": ticket.make(JAMES)}
    assert tool(client, "add_to_calendar", mine).json()["success"] is True
    assert tool(client, "add_to_calendar", theirs).json()["error"] == "not_verified"


def test_ticket_never_lands_in_event_payloads(client, db_file):
    t = ticket.make(MARIA)
    tool(client, "check_insurance", {"call_id": "c8", "patient_id": MARIA, "signin_ticket": t})
    from app.db import new_session

    with new_session() as s:
        rows = s.exec(select(Event).where(Event.conversation_id == "c8")).all()
        s.commit()
    assert rows and t not in json.dumps([e.payload for e in rows])


def test_every_patient_scoped_webhook_carries_the_ticket():
    nodes = pathway_def.build()["nodes"]
    checked = 0
    for n in nodes:
        if n["type"] != "Webhook":
            continue
        body = json.loads(n["data"]["body"])
        scoped = "patient_id" in body or "appointment_id" in body
        assert (body.get("signin_ticket") == "{{signin_ticket}}") == scoped, n["id"]
        checked += scoped
    assert checked >= 5  # prepare, wrap_up, book, reschedule, cancel


def test_call_token_authorizes_with_variables_and_ticket(client, fake, monkeypatch):
    monkeypatch.setenv("BLAND_TOOL_SECRET", "test-tool-secret")
    r = client.post("/bland/web/call-token", json={"patient": "maria"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["token"] == "one-time-token" and out["agent_id"] == "agent-1"
    sent = fake.authorized[0]["request_data"]
    assert sent["patient_id"] == MARIA and sent["first_name"] == "Maria"
    assert sent["appointment_1_display"] and ticket.valid(sent["signin_ticket"], MARIA)
    assert "/v1/agents/agent-1/authorize" in fake.paths()
    # the call is visible under the portal conversation id, with the audited record read
    conv = out["conversation_id"]
    from app.db import new_session

    with new_session() as s:
        evs = s.exec(select(Event).where(Event.conversation_id == conv)).all()
    kinds = [(e.type, e.label) for e in evs]
    assert ("call.started", "Call started") in kinds and (
        "tool.called",
        "list_appointments",
    ) in kinds
    started = next(e for e in evs if e.type == "call.started")
    assert started.payload["channel"] == "web"
    # the first ticket-authorized tool request maps Bland's call id to the portal conversation
    t = sent["signin_ticket"]
    tool(
        client,
        "list_appointments",
        {"call_id": "bland-call-77", "patient_id": MARIA, "signin_ticket": t},
    )
    assert portal_link.aliases() == {"bland-call-77": conv}


def test_call_token_needs_setup_and_a_working_vendor(client, monkeypatch):
    monkeypatch.setenv("BLAND_TOOL_SECRET", "test-tool-secret")
    monkeypatch.setattr(live_state, "load", lambda: {"tools": {}})
    r = client.post("/bland/web/call-token", json={"patient": "maria"})
    assert r.status_code == 503 and r.json()["error"] == "not_configured"
    monkeypatch.setattr(live_state, "load", lambda: {"web_agent_id": "a", "tools": {}})
    monkeypatch.setattr(
        interactive,
        "make_client",
        lambda: Bland("k", transport=httpx.MockTransport(lambda r: httpx.Response(500, json={}))),
    )
    r = client.post("/bland/web/call-token", json={"patient": "maria"})
    assert r.status_code == 503 and r.json()["error"] == "agent_unavailable"


def test_chat_is_the_signed_in_pathway_chat(client, fake, monkeypatch):
    monkeypatch.setenv("BLAND_TOOL_SECRET", "test-tool-secret")
    r = client.post("/bland/web/chat", json={"patient": "maria"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["greeting"] == "Hi, this is Ava." and out["visits"]
    create = next(json.loads(c) for m, p, c in fake.requests if p == "/v1/pathway/chat/create")
    assert ticket.valid(create["request_data"]["signin_ticket"], MARIA)
    m = client.post("/bland/web/message", json={"session_id": out["session_id"], "text": "hi"})
    assert m.status_code == 200 and m.json()["replies"]


def test_setup_web_agent_dry_run_creates_nothing(capsys, monkeypatch):
    monkeypatch.setattr(live_state, "load", lambda: {"pathway_id": "pw", "tools": {}})
    saved = []
    monkeypatch.setattr(live_state, "save", saved.append)
    assert setup_web_agent.main([]) == 0
    assert "Dry run" in capsys.readouterr().out and saved == []


def test_setup_web_agent_apply_stores_the_id(monkeypatch):
    monkeypatch.setattr(live_state, "load", lambda: {"pathway_id": "pw", "tools": {}})
    saved = []
    monkeypatch.setattr(live_state, "save", saved.append)
    seen = []

    def handler(request):
        seen.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={"agent": {"agent_id": "new-agent"}})

    client = Bland("k", transport=httpx.MockTransport(handler))
    assert setup_web_agent.main(["--apply"], client=client) == 0
    assert seen[0][0] == "/v1/agents"
    assert seen[0][1]["pathway_id"] == "pw" and seen[0][1]["max_duration"] == 5
    assert saved[0]["web_agent_id"] == "new-agent"
