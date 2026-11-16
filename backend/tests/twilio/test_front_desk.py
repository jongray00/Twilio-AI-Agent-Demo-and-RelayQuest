"""Task 6: the Studio front desk flow's lookup, GET /twilio/crm/front-desk.

The flow's Run Function passes the call's CallSid and the digits the visitor typed. HandoffData
does not reach Studio, so the backend finds the handoff by the call's conversation id
(call-<CallSid>) and decides the tier: urgent handoff -> urgent; otherwise the CRM tier for the
account; no handoff on record -> standard with a callback slot; wrong account -> unknown.
"""

import pytest
from sqlmodel import select

from app import db
from app.models import Event
from app.services import engagement, visitors
from app.timeutil import utcnow

KEY = {"X-Records-Key": "crm-test-key"}
VID = "visitorfrontdesk0001"
CALL = "CA" + "6" * 32
CONV = f"call-{CALL}"


@pytest.fixture(autouse=True)
def crm_key(monkeypatch):
    monkeypatch.setenv("CRM_API_KEY", "crm-test-key")


@pytest.fixture
def visitor_call(session):
    with db.new_session() as s:
        visitors.get_or_create(s, VID, utcnow())
        visitors.link_conversation(s, VID, CONV)


def handoff(summary: str, urgent: bool = False, conv: str = CONV):
    with db.new_session() as s:
        engagement.handoff(s, conv, "medical_question", summary, urgent=urgent)
        s.commit()


def desk(client, account="1001", call=CALL, headers=KEY):
    return client.get("/twilio/crm/front-desk", params={"call_sid": call, "account": account},
                      headers=headers)  # fmt: skip


def types(session, conv=CONV):
    rows = session.exec(select(Event).where(Event.conversation_id == conv).order_by(Event.id)).all()
    return [r.type for r in rows]


def test_urgent_handoff_reads_back_the_summary(client, session, visitor_call):
    handoff("Chest pain since this morning.", urgent=True)
    r = desk(client, account="1003")  # a standard account: the urgent handoff wins
    assert r.status_code == 200
    body = r.json()
    assert body["tier"] == "urgent" and body["summary"] == "Chest pain since this morning."
    assert "crm.lookup" in types(session) and "frontdesk.answered" in types(session)
    answered = session.exec(select(Event).where(Event.type == "frontdesk.answered")).first()
    assert answered.conversation_id == CONV and answered.payload["kind"] == "urgent"


def test_maria_care_flag_is_answered_with_the_summary(client, session, visitor_call):
    handoff("Asks if ibuprofen is safe with blood pressure medicine.")
    body = desk(client).json()
    assert body["tier"] == "urgent"
    assert body["summary"] == "Asks if ibuprofen is safe with blood pressure medicine."


def test_vip_account_is_answered(client, session, visitor_call):
    handoff("Wants a person.")
    assert desk(client, account="1002").json()["tier"] == "vip"


def test_standard_gets_a_callback_slot(client, session, visitor_call):
    handoff("Wants to talk about a bill.")
    body = desk(client, account="1003").json()
    assert body["tier"] == "standard"
    assert body["callback"] and ("today" in body["callback"] or "tomorrow" in body["callback"])
    assert "frontdesk.callback" in types(session) and "frontdesk.answered" not in types(session)
    cb = session.exec(select(Event).where(Event.type == "frontdesk.callback")).first()
    assert cb.payload["callback"] == body["callback"]


def test_no_handoff_on_record_is_standard_never_an_error(client, session, visitor_call):
    body = desk(client).json()  # relay WebSocket died: redirected with no handoff row
    assert body == {"tier": "standard", "summary": "", "callback": body["callback"]}
    assert body["callback"]
    assert "frontdesk.callback" in types(session)


def test_wrong_account_is_unknown(client, session, visitor_call):
    handoff("Wants a person.")
    body = desk(client, account="9999").json()
    assert body["tier"] == "unknown" and body["summary"] == ""
    lookups = session.exec(select(Event).where(Event.type == "crm.lookup")).all()
    assert [e.payload["status"] for e in lookups] == [404]
    assert "frontdesk.answered" not in types(session) and "frontdesk.callback" not in types(session)


def test_requires_the_records_key(client, session, visitor_call):
    handoff("Wants a person.", urgent=True)
    assert desk(client, headers={}).status_code == 401
    assert desk(client, headers={"X-Records-Key": "wrong"}).status_code == 401
    assert "frontdesk.answered" not in types(session)


def test_events_show_in_the_visitor_feed(client, session, visitor_call):
    handoff("Asks about ibuprofen.")
    desk(client)
    feed = client.get("/twilio/visitor/events", params={"visitor_id": VID}).json()["events"]
    shown = {e["type"] for e in feed}
    assert {"crm.lookup", "frontdesk.answered"} <= shown


def test_agent_handoff_records_urgent(session):
    from app.twilio import agent

    host = agent.Host(patient_id=None, channel="voice")
    agent.execute_tool(host, "handoff_to_front_desk",
                       {"reason": "symptoms", "summary": "Chest pain.", "urgent": True},
                       "k-urgent-1", CONV)  # fmt: skip
    ev = session.exec(select(Event).where(Event.type == "handoff.requested")).first()
    assert ev.payload["urgent"] is True
