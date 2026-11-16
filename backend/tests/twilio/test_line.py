"""Main line switch, with a fake REST client (no Twilio calls)."""

import pytest
from sqlmodel import select

from app.models import Event
from app.twilio import line


class FakeNumber:
    voice_url = ""

    def __init__(self):
        self.updates = []

    def update(self, **kw):
        self.updates.append(kw)
        self.voice_url = kw["voice_url"]


class FakeClient:
    def __init__(self):
        self.number = FakeNumber()
        self.queries = []
        self.incoming_phone_numbers = self

    def list(self, **kw):
        self.queries.append(kw)
        return [self.number]


@pytest.fixture(autouse=True)
def env(monkeypatch, db_file):
    monkeypatch.setenv("TWILIO_PHONE_NUMBER", "+15550100100")
    monkeypatch.setenv("STUDIO_FLOW_SID", "FW" + "0" * 32)
    monkeypatch.setenv("FUNCTIONS_BASE_URL", "https://fn.example.twil.io/")


@pytest.mark.parametrize(
    "target,path",
    [
        ("raw", "/twilio/classic/voice"),
        ("relay", "/twilio/voice/inbound"),
        ("tac", "/twilio/tac/twiml"),
        ("stream", "/twilio/stream/twiml"),
    ],
)
def test_point_sets_voice_fallback_and_status_callback(target, path, session):
    client = FakeClient()
    result = line.point(target, client)
    update = client.number.updates[0]
    assert client.queries == [{"phone_number": "+15550100100", "limit": 1}]
    assert update["voice_url"] == "https://demo.example.test" + path == result["voice_url"]
    assert update["voice_fallback_url"] == "https://fn.example.twil.io/fallback"
    assert update["status_callback"] == "https://demo.example.test/twilio/feed/call-status"
    assert line.current(client) == target
    ev = session.exec(select(Event).where(Event.type == "line.pointed")).first()
    assert (ev.conversation_id, ev.component, ev.payload["kind"]) == ("line", "line", target)


def test_studio_target_and_unknown(session):
    client = FakeClient()
    line.point("studio", client)
    assert client.number.voice_url.endswith("/Flows/FW" + "0" * 32)
    assert line.current(client) == "studio"
    client.number.voice_url = "https://elsewhere.test/x"
    assert line.current(client) == "unknown"
    with pytest.raises(ValueError):
        line.point("bogus", client)


def test_source_level_ids_do_not_count_as_conversations(client, session):
    line.point("raw", FakeClient())
    assert client.get("/twilio/ops/summary").json()["conversations"] == 0
