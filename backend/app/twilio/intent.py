"""Free-text SMS intent: confirm, cancel, reschedule, call_me, other.

The LLM does the work through app.llm.adapter.complete_json; a keyword matcher answers when
the call fails or returns something outside the allowed set.
"""

import asyncio
import logging
import re

from app.llm import adapter

log = logging.getLogger(__name__)

INTENTS = ("confirm", "cancel", "reschedule", "call_me", "other")

SYSTEM = (
    "You classify one text message from a patient replying to a clinic appointment reminder. "
    "Choose the single best intent: confirm (they will attend), cancel (they cannot or will not "
    "attend and want no visit), reschedule (they want a different time), call_me (they want a "
    "phone call or to talk to a person), other (anything else, including questions and medical "
    "details). Do not answer the patient."
)
SCHEMA = '{"intent": "confirm" | "cancel" | "reschedule" | "call_me" | "other"}'

_KEYWORDS = [
    ("call_me", r"\b(call me|call us|phone me|give me a call|talk to (a )?(person|human|someone)|speak to)\b"),  # noqa: E501
    ("reschedule", r"\b(reschedul\w*|different (time|day)|another (time|day)|move (it|my)|change (it|my|the)|later|earlier)\b"),  # noqa: E501
    ("cancel", r"\b(cancel\w*|can'?t make it|cannot make it|won'?t make it|not coming)\b"),
    ("confirm", r"\b(yes|yep|yeah|confirm\w*|ok|okay|sure|see you|i'?ll be there|will be there)\b"),
]  # fmt: skip


def keyword_intent(text: str) -> str:
    lowered = text.lower()
    for name, pattern in _KEYWORDS:
        if re.search(pattern, lowered):
            return name
    return "other"


async def classify(text: str, timeout: float = 8.0) -> str:
    try:
        result = await asyncio.wait_for(
            adapter.complete_json(SYSTEM, f"Patient message: {text}", SCHEMA, max_tokens=60),
            timeout,
        )
        value = str(result.get("intent", "")).strip().lower()
        if value in INTENTS:
            return value
        log.warning("intent classifier returned %r; using keywords", value)
    except Exception as exc:  # LLM unreachable, no key, bad JSON, timeout
        log.warning("intent classifier failed (%s); using keywords", exc)
    return keyword_intent(text)
