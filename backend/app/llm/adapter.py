"""LLM adapter: Anthropic Claude implementation behind a small vendor-shaped-free interface.

stream_chat yields plain dict events so callers (the voice agent) never touch SDK types:
  {"type": "text", "text": str}
  {"type": "tool_use", "id": str, "name": str, "input": dict}
  {"type": "done", "stop_reason": str | None}
"""

import json
import os
import re
from collections.abc import AsyncIterator

DEFAULT_MODEL = "claude-haiku-5-5"
DEFAULT_MAX_TOKENS = 1024

_client = None


def model_name() -> str:
    return os.getenv("ANTHROPIC_MODEL") or DEFAULT_MODEL


def get_client():
    """Created on first use so importing works without ANTHROPIC_API_KEY."""
    global _client
    if _client is None:
        from anthropic import AsyncAnthropic

        _client = AsyncAnthropic()
    return _client


def _block_value(block, key):
    return block.get(key) if isinstance(block, dict) else getattr(block, key, None)


async def translate_stream(stream) -> AsyncIterator[dict]:
    """Turn an SDK message stream into adapter events.

    Text deltas are forwarded as they arrive; tool calls are emitted once the final message
    is assembled, so their input is always fully parsed.
    """
    async for text in stream.text_stream:
        if text:
            yield {"type": "text", "text": text}
    final = await stream.get_final_message()
    for block in final.content:
        if _block_value(block, "type") == "tool_use":
            yield {
                "type": "tool_use",
                "id": _block_value(block, "id"),
                "name": _block_value(block, "name"),
                "input": _block_value(block, "input") or {},
            }
    yield {"type": "done", "stop_reason": final.stop_reason}


async def stream_chat(
    messages: list[dict],
    tools: list[dict] | None = None,
    system: str | None = None,
    max_tokens: int = DEFAULT_MAX_TOKENS,
) -> AsyncIterator[dict]:
    params: dict = {
        "model": model_name(),
        "max_tokens": max_tokens,
        "messages": messages,
        # Voice turns are latency-sensitive; low effort keeps time to first word short.
        "output_config": {"effort": "low"},
        # Caches the prompt so far: the tool rounds inside one turn, and the next turn, re-read it from cache.
        "cache_control": {"type": "ephemeral"},
    }
    if system:
        params["system"] = system
    if tools:
        params["tools"] = tools
    async with get_client().messages.stream(**params) as stream:
        async for event in translate_stream(stream):
            yield event


_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$")


def parse_json_text(text: str) -> dict:
    cleaned = _FENCE.sub("", text.strip())
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end < start:
        raise ValueError(f"No JSON object in model output: {text[:200]!r}")
    return json.loads(cleaned[start : end + 1])


async def complete_json(system: str, user: str, schema_hint: str, max_tokens: int = 512) -> dict:
    """Single non-streaming call that must return one JSON object (classification etc.)."""
    prompt = (
        f"{system}\n\nRespond with exactly one JSON object and nothing else. Shape: {schema_hint}"
    )
    response = await get_client().messages.create(
        model=model_name(),
        max_tokens=max_tokens,
        system=prompt,
        messages=[{"role": "user", "content": user}],
        output_config={"effort": "low"},
    )
    text = "".join(_block_value(b, "text") or "" for b in response.content if b.type == "text")
    return parse_json_text(text)
