from datetime import datetime

import pytest

from app.bland import outbound
from app.config import CLINIC_TZ

SECRET = "test-tool-secret"
HEADERS = {"X-Tool-Secret": SECRET}


@pytest.fixture(autouse=True)
def bland_env(monkeypatch):
    monkeypatch.setenv("BLAND_TOOL_SECRET", SECRET)
    monkeypatch.delenv("BLAND_WEBHOOK_SECRET", raising=False)
    monkeypatch.delenv("BLAND_API_KEY", raising=False)
    monkeypatch.delenv("BLAND_BATCH_URL", raising=False)

    def no_network(*_a, **_k):
        raise AssertionError("tests must not call the network")

    monkeypatch.setattr(outbound, "post_call", no_network)
    monkeypatch.setattr(outbound, "post_batch", no_network)
    # a Wednesday at 11 AM clinic time is inside the calling window
    wed = datetime(2026, 11, 11, 11, 0, tzinfo=CLINIC_TZ)
    monkeypatch.setattr(outbound, "now_local", lambda: wed)


def tool(client, name, body, headers=HEADERS):
    return client.post(f"/bland/tools/{name}", json=body, headers=headers)


PEOPLE = {
    "maria": {"name": "Maria Lopez", "dob": "1988-04-12"},
    "james": {"name": "James Carter", "dob": "1979-09-30"},
}


def verify(client, call_id, who="maria"):
    r = tool(client, "verify_patient", {"call_id": call_id, **PEOPLE[who]})
    assert r.json()["verified"] is True
    return r.json()
