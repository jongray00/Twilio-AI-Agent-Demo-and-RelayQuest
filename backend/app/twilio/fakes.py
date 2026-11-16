"""Deterministic stand-in for the Twilio gateway. Used by tests and the simulator; it never
touches the network."""


class FakeGateway:
    def __init__(self) -> None:
        self.sms: list[dict] = []
        self.calls: list[dict] = []
        self.recordings: list[str] = []
        self.limits: list[dict] = []
        self.conversations: list[dict] = []
        self.conversation_messages: list[dict] = []
        self.audio: bytes = b"ID3fake-mp3"
        self._n = 0

    def configured(self) -> bool:
        return True

    def _next(self, prefix: str) -> str:
        self._n += 1
        return f"{prefix}{self._n:032x}"

    def send_sms(self, to, body, status_callback):
        sid = self._next("SM")
        self.sms.append({"sid": sid, "to": to, "body": body, "status_callback": status_callback})
        return {"sid": sid, "status": "queued"}

    def create_call(self, to, url, status_callback=None, time_limit=600):
        sid = self._next("CA")
        self.calls.append({"sid": sid, "to": to, "url": url, "time_limit": time_limit})
        return {"sid": sid, "status": "queued"}

    def limit_call(self, call_sid, time_limit):
        self.limits.append({"call_sid": call_sid, "time_limit": time_limit})

    def start_recording(self, call_sid, status_callback=None):
        self.recordings.append(call_sid)
        return {"sid": self._next("RE"), "status": "in-progress"}

    def list_recordings(self, call_sid):
        return [{"sid": "RE" + "0" * 32, "status": "completed"}]

    def download_recording(self, recording_sid):
        return self.audio

    def open_conversation(self, identity, webhook_url, friendly_name):
        sid = self._next("CH")
        self.conversations.append(
            {"sid": sid, "identity": identity, "webhook_url": webhook_url, "name": friendly_name}
        )
        return sid

    def post_conversation_message(self, conversation_sid, author, body):
        sid = self._next("IM")
        self.conversation_messages.append(
            {"sid": sid, "conversation_sid": conversation_sid, "author": author, "body": body}
        )
        return {"sid": sid}
