"""Visitor browser plumbing: token, Conversations webhook guard, legacy routes gone, setup script."""

import jwt
import pytest
from twilio.request_validator import RequestValidator

from app.services import demo_state
from app.twilio import setup_web, web

SECRET = "super-secret-api-key-value-0123456789"
ENV = {
    "TWILIO_API_KEY_SID": "SK" + "1" * 32,
    "TWILIO_API_KEY_SECRET": SECRET,
    "TWILIO_TWIML_APP_SID": "AP" + "2" * 32,
    "TWILIO_CONVERSATIONS_SERVICE_SID": "IS" + "3" * 32,
}


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setenv("INTERACTIVE_ENABLED", "1")
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)
    demo_state.store.clear()
    yield
    demo_state.store.clear()


VID = "c" * 20
ME = f"visitor_{VID}"


def start(client, vid=VID):
    r = client.post("/twilio/visitor/start", json={"visitor_id": vid})
    assert r.status_code == 200, r.text
    return r.json()


def hook(client, conversation_sid, author, body, sid="IM1", key=None, headers=None):
    key = web.webhook_key() if key is None else key
    return client.post(
        f"/twilio/web/conversations-webhook?t={key}",
        data={
            "ConversationSid": conversation_sid,
            "MessageSid": sid,
            "Author": author,
            "Body": body,
            "ClientIdentity": author,
        },  # fmt: skip
        headers=headers or {},
    )


def test_token_claims(client, gw):
    out = start(client)
    claims = jwt.decode(out["token"], options={"verify_signature": False})
    assert out["identity"] == ME and claims["grants"]["identity"] == ME
    assert claims["iss"] == ENV["TWILIO_API_KEY_SID"]
    assert claims["exp"] - claims["nbf"] == 3600
    assert claims["grants"]["chat"]["service_sid"] == ENV["TWILIO_CONVERSATIONS_SERVICE_SID"]
    voice = claims["grants"]["voice"]
    assert voice["outgoing"]["application_sid"] == ENV["TWILIO_TWIML_APP_SID"]
    assert not voice.get("incoming", {}).get("allow")
    assert SECRET not in client.post("/twilio/visitor/start", json={"visitor_id": VID}).text


def test_session_opens_conversation_and_ava_greets(client, gw):
    out = start(client)
    conv = gw.conversations[0]
    assert conv["identity"] == ME and conv["sid"] == out["conversation_sid"]
    assert "/twilio/web/conversations-webhook?t=" in conv["webhook_url"]
    first = gw.conversation_messages[0]
    assert first["author"] == "Ava" and first["body"].startswith("Hi Maria, it's Ava at Lakeshore")
    assert "I can help right here." in first["body"] and "STOP" not in first["body"]
    assert out["visits"] and "date_of_birth" not in str(out)


def test_legacy_portal_session_and_voice_routes_are_gone(client, tclient):
    assert client.post("/twilio/web/session", json={"patient": "maria"}).status_code in (404, 405)
    assert client.post("/twilio/web/portal", json={"patient": "maria"}).status_code in (404, 405)
    r = tclient.post("/twilio/voice/web", data={"CallSid": "CA1", "From": "client:patient_1"})
    assert r.status_code in (404, 405) and "ConversationRelay" not in r.text


def test_webhook_ignores_bot_replies_once_and_dedupes(client, gw):
    out = start(client)
    sid = out["conversation_sid"]
    before = len(gw.conversation_messages)
    assert hook(client, sid, "Ava", "Hi Maria").json()["ignored"]  # no reply loop
    assert len(gw.conversation_messages) == before
    assert hook(client, sid, "patient_1", "hello").json()["ignored"]  # not this conversation's visitor
    assert len(gw.conversation_messages) == before
    assert hook(client, sid, ME, "What are your hours?", sid="IMa").status_code == 200
    assert len(gw.conversation_messages) == before + 1
    assert gw.conversation_messages[-1]["author"] == "Ava"
    hook(client, sid, ME, "What are your hours?", sid="IMa")  # webhook retry
    assert len(gw.conversation_messages) == before + 1
    assert hook(client, "CH-unknown", ME, "hi", sid="IMb").json()["ignored"]


def test_webhook_rejects_wrong_key_and_bad_signature(client, gw):
    sid = start(client)["conversation_sid"]
    assert hook(client, sid, ME, "hi", key="nope").status_code == 403
    r = hook(client, sid, ME, "hi", headers={"X-Twilio-Signature": "bad"})
    assert r.status_code == 403
    url = f"https://demo.example.test/twilio/web/conversations-webhook?t={web.webhook_key()}"
    params = {"ConversationSid": sid, "MessageSid": "IMs", "Author": ME,
              "Body": "hi", "ClientIdentity": ME}  # fmt: skip
    sig = RequestValidator("test-auth-token").compute_signature(url, params)
    r = client.post(
        f"/twilio/web/conversations-webhook?t={web.webhook_key()}",
        data=params,
        headers={"X-Twilio-Signature": sig},
    )
    assert r.status_code == 200 and not r.json().get("ignored")


class RecordingGateway:
    def __init__(self):
        self.created = []

    def create_api_key(self, name):
        self.created.append("key")
        return "SK" + "9" * 32, SECRET

    def create_twiml_app(self, url, name):
        self.created.append(("app", url))
        return "AP" + "8" * 32

    def create_conversations_service(self, name):
        self.created.append("service")
        return "IS" + "7" * 32


def test_setup_dry_run_calls_nothing_and_prints_no_secret(capsys, tmp_path):
    gateway = RecordingGateway()
    assert setup_web.main([], gateway=gateway, env_path=tmp_path / ".env") == 0
    out = capsys.readouterr().out
    assert "Dry run" in out and gateway.created == [] and SECRET not in out
    assert not (tmp_path / ".env").exists()


def test_setup_apply_appends_only_new_names_and_hides_secret(capsys, tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text("KEEP=1")
    gateway = RecordingGateway()
    assert setup_web.main(["--apply"], gateway=gateway, env_path=env) == 0
    out = capsys.readouterr().out
    assert SECRET not in out and "SK" + "9" * 32 in out
    lines = env.read_text().splitlines()
    assert lines[0] == "KEEP=1" and {x.split("=")[0] for x in lines[1:]} == set(setup_web.NAMES)
    assert ("app", "https://demo.example.test/twilio/voice/web") in gateway.created
    with pytest.raises(SystemExit):  # the secret is shown once: never create a second key
        setup_web.main(["--apply"], gateway=gateway, env_path=env)
