"""X-Twilio-Signature validation.

The URL is rebuilt from PUBLIC_BASE_URL plus the request path and query, because behind a
tunnel or proxy the Host header is not the URL Twilio signed. Webhook bodies are parsed as
urlencoded form data by hand (no python-multipart dependency).

Tests and the simulator replace `verify_twilio_signature` / `verify_ws_signature` through
FastAPI dependency_overrides; there is no environment flag that turns validation off.
"""

import logging
from urllib.parse import parse_qsl

from fastapi import HTTPException, Request, WebSocket
from starlette.websockets import WebSocketDisconnect
from twilio.request_validator import RequestValidator

from app.db import new_session
from app.services.events import emit
from app.twilio import config

log = logging.getLogger(__name__)


async def form_params(request: Request) -> dict[str, str]:
    body = (await request.body()).decode("utf-8")
    return dict(parse_qsl(body, keep_blank_values=True))


def signed_url(path: str, query: str = "") -> str:
    base = config.public_base_url()
    url = f"{base}{path}" if base else path
    return f"{url}?{query}" if query else url


def is_valid(url: str | list[str], params: dict, signature: str | None) -> bool:
    token = config.auth_token()
    if not token or not signature:
        return False
    validator = RequestValidator(token)
    urls = [url] if isinstance(url, str) else url
    return any(validator.validate(u, params, signature) for u in urls)


def reject(path: str, signature: str | None) -> HTTPException:
    """Record the refusal as an event (its own short transaction, since the request's own
    session is about to be abandoned) and return the 403 for the caller to raise."""
    reason = "invalid" if signature else "missing"
    try:
        with new_session() as session:
            emit(
                session, "security", "security.rejected", "security",
                f"{reason.capitalize()} signature on {path}", {"reason": reason},
            )  # fmt: skip
            session.commit()
    except Exception:  # the refusal must still happen if the event cannot be written
        log.warning("could not record security.rejected for %s", path, exc_info=True)
    return HTTPException(403, "Invalid Twilio signature.")


async def verify_twilio_signature(request: Request) -> dict[str, str]:
    params = await form_params(request)
    if not config.auth_token():
        raise HTTPException(503, "TWILIO_AUTH_TOKEN is not configured; webhooks are rejected.")
    url = signed_url(request.url.path, request.url.query)
    signature = request.headers.get("X-Twilio-Signature")
    if not is_valid(url, params, signature):
        raise reject(request.url.path, signature)
    return params


def ws_candidate_urls(path: str, query: str = "") -> list[str]:
    """The docs do not say which URL form signs the WebSocket handshake, so accept the
    wss form and the https form, each with and without a trailing slash."""
    https = signed_url(path, query)
    wss = https.replace("https://", "wss://", 1)
    out = []
    for u in (wss, https):
        out.append(u)
        if not query and not u.endswith("/"):
            out.append(u + "/")
    return out


async def verify_ws_signature(websocket: WebSocket) -> None:
    ok = bool(config.auth_token()) and is_valid(
        ws_candidate_urls(websocket.url.path, websocket.url.query),
        {},
        websocket.headers.get("X-Twilio-Signature"),
    )
    if not ok:
        await websocket.close(code=1008)
        raise WebSocketDisconnect(code=1008)


async def allow_ws() -> None:
    """Dependency override for tests and the simulator."""
