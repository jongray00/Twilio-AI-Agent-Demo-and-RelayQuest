"""Browser chat and voice plumbing for website visitors, mounted at /twilio/web.

Chat runs on Conversations (JS SDK in the browser, our webhook answers with the same Claude agent
as the text thread). Voice runs on the Voice JS SDK into the visitor TwiML App, answered by the
Agent Connect handler (tac_agent), which refuses any browser caller that is not a visitor.

Identity is a server decision: /twilio/visitor/start mints a token whose identity is
`visitor_<id>`, and the webhook maps the Conversations author back to that visitor, never to
anything the browser sends as a parameter. Gated by INTERACTIVE_ENABLED and the shared caps.
"""

import hashlib
import hmac
import logging
import time

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool
from twilio.jwt.access_token import AccessToken
from twilio.jwt.access_token.grants import ChatGrant, VoiceGrant

from app.db import get_session, new_session
from app.models import Patient
from app.services import limits, patients
from app.services.demo_state import (
    InteractiveSession,
    LimitError,
    SessionLimitError,
    store,
)
from app.twilio import config, interactive, sms, timing
from app.twilio.gateway import get_gateway
from app.twilio.signature import form_params, is_valid, signed_url

log = logging.getLogger(__name__)

router = APIRouter(prefix="/web", tags=["twilio-web"])

VENDOR = "twilio"
BOT = "Ava"
TOKEN_TTL = 3600  # seconds; the Access Token carries both grants
WEBHOOK_PATH = "/twilio/web/conversations-webhook"
LIMIT_TEXT = "This chat reached its message limit. Start a new chat to keep going."
BUSY_TEXT = "The live demo is busy right now. Please try again in a few minutes."


def missing_config() -> list[str]:
    needed = {
        "TWILIO_ACCOUNT_SID": config.account_sid(),
        "TWILIO_AUTH_TOKEN": config.auth_token(),
        "TWILIO_API_KEY_SID": config.api_key_sid(),
        "TWILIO_API_KEY_SECRET": config.api_key_secret(),
        "TWILIO_TWIML_APP_SID": config.twiml_app_sid(),
        "TWILIO_CONVERSATIONS_SERVICE_SID": config.conversations_service_sid(),
    }
    return [name for name, value in needed.items() if not value]


def mint_token(identity: str) -> str:
    """One Access Token with a ChatGrant (our Conversations service) and a VoiceGrant (outgoing
    calls to our TwiML App), signed with the API key. No incoming calls."""
    token = AccessToken(
        config.account_sid(),
        config.api_key_sid(),
        config.api_key_secret(),
        identity=identity,
        ttl=TOKEN_TTL,
    )
    token.add_grant(ChatGrant(service_sid=config.conversations_service_sid()))
    token.add_grant(
        VoiceGrant(outgoing_application_sid=config.twiml_app_sid(), incoming_allow=False)
    )
    return token.to_jwt()


# ---------- the webhook guard ----------


def webhook_key() -> str:
    """Shared secret appended to the webhook URL we register: a fallback for the case where
    Conversations does not sign its webhooks (unconfirmed). Derived from the auth token."""
    token = config.auth_token() or ""
    return hmac.new(token.encode(), b"conversations-webhook", hashlib.sha256).hexdigest()[:32]


def webhook_url() -> str:
    return config.public_url(f"{WEBHOOK_PATH}?t={webhook_key()}")


async def verify_conversations_webhook(request: Request) -> dict[str, str]:
    """The URL key must match. If an X-Twilio-Signature is present it must also be valid;
    an absent one is logged (whether Conversations signs this webhook is unconfirmed)."""
    params = await form_params(request)
    if not config.auth_token():
        raise HTTPException(503, "TWILIO_AUTH_TOKEN is not configured; webhooks are rejected.")
    key = request.query_params.get("t") or ""
    if not hmac.compare_digest(key.encode(), webhook_key().encode()):
        raise HTTPException(403, "Invalid webhook key.")
    signature = request.headers.get("X-Twilio-Signature")
    if signature:
        if not is_valid(signed_url(request.url.path, request.url.query), params, signature):
            raise HTTPException(403, "Invalid Twilio signature.")
    else:
        log.warning("conversations webhook arrived without X-Twilio-Signature")
    return params


# ---------- sessions ----------

WEB_GREETING = (
    "Hi {first_name}, it's Ava at Lakeshore Family Health. See you {when} with Dr. {doctor}. "
    "Need to move it? I can help right here."
)


def web_greeting(patient: Patient, slot, provider) -> str:
    """The first message in the portal chat: the reminder's content in web wording, no STOP line."""
    return WEB_GREETING.format(
        first_name=patient.first_name, when=sms.visit_when(slot), doctor=provider.last_name
    )


def _visits(session: Session, patient: Patient) -> list[dict]:
    body = patients.list_appointments(session, patient.id).body
    return [
        {"display": a["display"], "visit_type": a["visit_type"]}
        for a in body.get("appointments", [])
    ]


def by_conversation(conversation_sid: str | None) -> InteractiveSession | None:
    for sess in store.sessions.values():
        if sess.vendor == VENDOR and sess.extra.get("conversation_sid") == conversation_sid:
            return sess
    return None


# ---------- Conversations webhook ----------


async def _answer(sess: InteractiveSession, text: str, t0: float | None = None) -> None:
    """Run the text agent for one patient message and post its reply as Ava. For a website
    visitor, t0 (when the webhook arrived) starts the turn's hop timings (see timing.py)."""
    gateway = get_gateway()  # the real gateway: the reply goes into the Conversation
    clock = timing.TurnClock(t0) if t0 is not None and sess.extra.get("visitor_id") else None
    token = timing.CLOCK.set(clock)
    try:
        with new_session() as session:
            result = await interactive._text_turn(session, sess, text)
        post_s = 0.0
        for r in result["replies"]:
            posted_at = time.perf_counter()
            await run_in_threadpool(
                gateway.post_conversation_message, sess.extra["conversation_sid"], BOT, r["text"]
            )
            post_s += time.perf_counter() - posted_at
        if clock and result["replies"]:
            hops = clock.hops("chat", time.perf_counter(), post_s)
            await run_in_threadpool(timing.emit_hops, sess.conversation_id, "chat", hops)
    except Exception as exc:  # noqa: BLE001 - never raise into the background task runner
        log.warning("web chat reply failed: %s", type(exc).__name__)
    finally:
        timing.CLOCK.reset(token)


@router.post("/conversations-webhook")
def conversations_webhook(
    background: BackgroundTasks,
    params: dict = Depends(verify_conversations_webhook),
    session: Session = Depends(get_session),
):
    """onMessageAdded. Only a message authored by the patient this conversation was opened for
    gets an answer: Ava's own posts, other authors and unknown conversations are ignored. The
    answer runs after the 200 so a slow model never makes Twilio retry. A plain def on purpose: the
    database calls here run in the threadpool, never on the event loop (SQLite's write lock is
    taken at BEGIN, so a blocking wait on the loop could stall the holder that needs the loop)."""
    t0 = time.perf_counter()
    sess = by_conversation(params.get("ConversationSid"))
    author = params.get("Author") or params.get("ClientIdentity") or ""
    if sess is None or not sess.extra.get("identity") or author != sess.extra["identity"]:
        return {"ok": True, "ignored": True}
    dup = params.get("MessageSid") or ""
    seen: set = sess.extra.setdefault("seen", set())
    if dup and dup in seen:
        return {"ok": True, "ignored": True}
    seen.add(dup)
    text = (params.get("Body") or "").strip()[:500]
    if not text:
        return {"ok": True, "ignored": True}
    if sess.extra.get("visitor_id"):  # the daily ceiling applies to visitors, never the presenter
        is_resting = limits.resting(session)
        session.commit()  # no lock held while the answer runs in the background
        if is_resting:
            if not sess.extra.get("rest_notified"):
                sess.extra["rest_notified"] = True
                background.add_task(
                    run_in_threadpool, get_gateway().post_conversation_message,
                    sess.extra["conversation_sid"], BOT, limits.REST_TEXT,
                )  # fmt: skip
            return {"ok": True, "resting": True}
    try:
        store.count_message(sess)
    except LimitError as exc:
        background.add_task(
            run_in_threadpool,
            get_gateway().post_conversation_message,
            sess.extra["conversation_sid"],
            BOT,
            LIMIT_TEXT if isinstance(exc, SessionLimitError) else BUSY_TEXT,
        )
        return {"ok": True, "limited": True}
    if sess.extra.get("visitor_id"):
        limits.count_turn(session)
    background.add_task(_answer, sess, text, t0)
    return {"ok": True}
