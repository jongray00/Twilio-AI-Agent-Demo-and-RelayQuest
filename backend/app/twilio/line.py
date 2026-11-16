"""Main line switch: point the number's voice webhook at one of the demo's call handlers.

Each target is a different answer to the same question (who picks up the phone), so the demo
can flip between them live. The fallback URL lives on Twilio (a Function), so it still
answers when this server or its tunnel is down.
"""

import os
from app.db import new_session
from app.services.events import emit
from app.twilio import config
from app.twilio.gateway import get_gateway

TARGETS = ("studio", "studio-http", "studio-ai", "raw", "relay", "tac", "stream")
# Studio targets -> the env name holding that flow's SID (twilio/studio/build_flows.py writes them).
_FLOWS = {"studio": "STUDIO_FLOW_SID", "studio-http": "STUDIO_FLOW_HTTP_SID", "studio-ai": "STUDIO_FLOW_AI_SID"}
_PATHS = {
    "raw": "/twilio/classic/voice",
    "relay": "/twilio/voice/inbound",
    "tac": "/twilio/tac/twiml",
    "stream": "/twilio/stream/twiml",
}


def target_url(target: str) -> str:
    if target in _FLOWS:
        flow = os.getenv(_FLOWS[target], "").strip()
        if not (config.account_sid() and flow):
            raise ValueError(f"{_FLOWS[target]} is not set.")
        return f"https://webhooks.twilio.com/v1/Accounts/{config.account_sid()}/Flows/{flow}"
    if target not in _PATHS:
        raise ValueError(f"Unknown target {target!r}; use one of {', '.join(TARGETS)}.")
    if not config.public_base_url():
        raise ValueError("PUBLIC_BASE_URL is not set.")
    return config.public_url(_PATHS[target])


def _number(client):
    found = client.incoming_phone_numbers.list(phone_number=config.twilio_phone_number(), limit=1)
    if not found:
        raise ValueError("TWILIO_PHONE_NUMBER was not found on this account.")
    return found[0]


def point(target: str, client=None) -> dict:
    """Set the main number's voice URL (plus fallback and status callback) and log it."""
    url = target_url(target)
    client = client or get_gateway().client()
    fields = {
        "voice_url": url,
        "voice_method": "POST",
        "status_callback": config.public_url("/twilio/feed/call-status"),
        "status_callback_method": "POST",
    }
    if config.functions_base_url():
        fields["voice_fallback_url"] = f"{config.functions_base_url()}/fallback"
        fields["voice_fallback_method"] = "POST"
    _number(client).update(**fields)
    with new_session() as session:
        emit(session, "line", "line.pointed", "line", f"Main line -> {target}", {"kind": target})
        session.commit()
    return {"target": target, "voice_url": url}


def current(client=None) -> str:
    """Which target the number's voice URL matches, or "unknown"."""
    url = _number(client or get_gateway().client()).voice_url
    for target in TARGETS:
        try:
            if target_url(target) == url:
                return target
        except ValueError:
            continue
    return "unknown"
