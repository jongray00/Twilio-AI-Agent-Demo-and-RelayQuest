"""All outbound Twilio REST calls live here so tests and the simulator can swap them out.

Nothing in the app imports the twilio REST client directly. `get_gateway()` returns the
real gateway unless a test installed a fake with `set_gateway()`.
"""

import contextlib
import contextvars

import httpx

from app.twilio import config


class NotConfigured(RuntimeError):
    pass


class TwilioGateway:
    def configured(self) -> bool:
        has_key = bool(config.api_key_sid() and config.api_key_secret())
        return bool(config.account_sid() and (has_key or config.auth_token()))

    def _client(self):
        """REST calls use the API key when there is one; the Auth Token then only validates
        webhook signatures."""
        if not self.configured():
            raise NotConfigured(
                "TWILIO_ACCOUNT_SID and an API key (or TWILIO_AUTH_TOKEN) are not set."
            )
        from twilio.rest import Client

        if config.api_key_sid() and config.api_key_secret():
            return Client(config.api_key_sid(), config.api_key_secret(), config.account_sid())
        return Client(config.account_sid(), config.auth_token())

    def client(self):
        """The REST client, for modules that call resources the gateway has no method for."""
        return self._client()

    def send_sms(self, to: str, body: str, status_callback: str | None) -> dict:
        kwargs: dict = {"to": to, "body": body}
        service = config.messaging_service_sid()
        if service:
            kwargs["messaging_service_sid"] = service
        elif config.twilio_phone_number():
            kwargs["from_"] = config.twilio_phone_number()
        else:
            raise NotConfigured("Set TWILIO_MESSAGING_SERVICE_SID (or TWILIO_PHONE_NUMBER).")
        if status_callback:
            kwargs["status_callback"] = status_callback
        msg = self._client().messages.create(**kwargs)
        return {"sid": msg.sid, "status": msg.status}

    def create_call(
        self, to: str, url: str, status_callback: str | None = None, time_limit: int = 600
    ) -> dict:
        from_ = config.twilio_phone_number()
        if not from_:
            raise NotConfigured("TWILIO_PHONE_NUMBER is not set.")
        kwargs: dict = {"to": to, "from_": from_, "url": url, "time_limit": time_limit}
        if status_callback:
            kwargs["status_callback"] = status_callback
        call = self._client().calls.create(**kwargs)
        return {"sid": call.sid, "status": call.status}

    def limit_call(self, call_sid: str, time_limit: int) -> None:
        """Cap a live call's length. TimeLimit is updatable on an in-progress call:
        https://www.twilio.com/docs/voice/api/call-resource#update-a-call-resource"""
        self._client().calls(call_sid).update(time_limit=time_limit)

    def start_recording(self, call_sid: str, status_callback: str | None = None) -> dict:
        kwargs: dict = {"recording_channels": "dual", "recording_track": "both"}
        if status_callback:
            kwargs["recording_status_callback"] = status_callback
        rec = self._client().calls(call_sid).recordings.create(**kwargs)
        return {"sid": rec.sid, "status": rec.status}

    def list_recordings(self, call_sid: str) -> list[dict]:
        recs = self._client().calls(call_sid).recordings.list()
        return [{"sid": r.sid, "status": r.status} for r in recs]

    def download_recording(self, recording_sid: str) -> bytes:
        """mp3 media. The docs call for HTTP basic auth with an API key; the account
        SID and auth token pair also works as basic auth."""
        user = config.api_key_sid() or config.account_sid()
        secret = config.api_key_secret() or config.auth_token()
        if not (user and secret and config.account_sid()):
            raise NotConfigured("Twilio credentials are not set.")
        url = (
            f"https://api.twilio.com/2010-04-01/Accounts/{config.account_sid()}"
            f"/Recordings/{recording_sid}.mp3"
        )
        resp = httpx.get(url, auth=(user, secret), timeout=60, follow_redirects=True)
        resp.raise_for_status()
        return resp.content

    # ---- patient web widget: Conversations (service-scoped) ----

    def open_conversation(self, identity: str, webhook_url: str, friendly_name: str) -> str:
        """Create a Conversation in our service, add the patient identity as a participant and
        attach a conversation-scoped onMessageAdded webhook. Returns the conversation SID."""
        service_sid = config.conversations_service_sid()
        if not service_sid:
            raise NotConfigured("TWILIO_CONVERSATIONS_SERVICE_SID is not set.")
        service = self._client().conversations.v1.services(service_sid)
        conv = service.conversations.create(friendly_name=friendly_name)
        service.conversations(conv.sid).participants.create(identity=identity)
        service.conversations(conv.sid).webhooks.create(
            target="webhook",
            configuration_url=webhook_url,
            configuration_method="POST",
            configuration_filters=["onMessageAdded"],
        )
        return conv.sid

    def post_conversation_message(self, conversation_sid: str, author: str, body: str) -> dict:
        service_sid = config.conversations_service_sid()
        if not service_sid:
            raise NotConfigured("TWILIO_CONVERSATIONS_SERVICE_SID is not set.")
        service = self._client().conversations.v1.services(service_sid)
        msg = service.conversations(conversation_sid).messages.create(
            author=author, body=body[:1600]
        )
        return {"sid": msg.sid}

    # ---- patient web widget: one-time setup (python -m app.twilio.setup_web) ----

    def create_api_key(self, friendly_name: str) -> tuple[str, str]:
        """A Standard API key. The secret is returned once. Returns (sid, secret)."""
        key = self._client().iam.v1.new_api_key.create(
            account_sid=config.account_sid(), friendly_name=friendly_name
        )
        return key.sid, key.secret

    def create_twiml_app(self, voice_url: str, friendly_name: str) -> str:
        app = self._client().applications.create(
            voice_url=voice_url, voice_method="POST", friendly_name=friendly_name
        )
        return app.sid

    def update_twiml_app(self, sid: str, voice_url: str) -> None:
        self._client().applications(sid).update(voice_url=voice_url, voice_method="POST")

    def create_conversations_service(self, friendly_name: str) -> str:
        return self._client().conversations.v1.services.create(friendly_name=friendly_name).sid


_gateway = TwilioGateway()


_override: contextvars.ContextVar = contextvars.ContextVar("twilio_gateway_override", default=None)


def get_gateway():
    return _override.get() or _gateway


@contextlib.contextmanager
def override_gateway(gateway):
    """Route every get_gateway() call made in this context (including worker threads and tasks
    started from it) to `gateway`. Interactive sessions use this to capture sends."""
    token = _override.set(gateway)
    try:
        yield gateway
    finally:
        _override.reset(token)


def set_gateway(gateway) -> None:
    global _gateway
    _gateway = gateway
