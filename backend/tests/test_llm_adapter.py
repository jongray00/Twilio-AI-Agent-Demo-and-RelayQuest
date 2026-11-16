import asyncio
from types import SimpleNamespace

import pytest

from app.llm import adapter


class FakeStream:
    def __init__(self, chunks, content, stop_reason):
        self._chunks = chunks
        self._final = SimpleNamespace(content=content, stop_reason=stop_reason)

    @property
    def text_stream(self):
        async def gen():
            for c in self._chunks:
                yield c

        return gen()

    async def get_final_message(self):
        return self._final


async def collect(stream):
    return [e async for e in adapter.translate_stream(stream)]


def test_text_then_tool_use_then_done():
    content = [
        SimpleNamespace(type="text", text="Let me check."),
        SimpleNamespace(
            type="tool_use", id="tu_1", name="find_slots", input={"visit_type": "follow_up"}
        ),
    ]
    events = asyncio.run(collect(FakeStream(["Let me ", "check."], content, "tool_use")))
    assert events == [
        {"type": "text", "text": "Let me "},
        {"type": "text", "text": "check."},
        {
            "type": "tool_use",
            "id": "tu_1",
            "name": "find_slots",
            "input": {"visit_type": "follow_up"},
        },
        {"type": "done", "stop_reason": "tool_use"},
    ]


def test_text_only_ends_with_end_turn():
    content = [SimpleNamespace(type="text", text="Hi")]
    events = asyncio.run(collect(FakeStream(["Hi"], content, "end_turn")))
    assert events[-1] == {"type": "done", "stop_reason": "end_turn"}
    assert [e["type"] for e in events] == ["text", "done"]


def test_stream_chat_passes_params_to_client(monkeypatch):
    seen = {}

    class Ctx:
        async def __aenter__(self):
            return FakeStream(["ok"], [], "end_turn")

        async def __aexit__(self, *a):
            return False

    class Messages:
        def stream(self, **kw):
            seen.update(kw)
            return Ctx()

    monkeypatch.setattr(adapter, "get_client", lambda: SimpleNamespace(messages=Messages()))
    monkeypatch.delenv("ANTHROPIC_MODEL", raising=False)

    async def run():
        return [
            e
            async for e in adapter.stream_chat(
                [{"role": "user", "content": "hi"}], tools=[{"name": "t"}], system="sys"
            )
        ]

    events = asyncio.run(run())
    assert events[0] == {"type": "text", "text": "ok"}
    assert seen["model"] == "claude-haiku-5-5"
    assert seen["system"] == "sys" and seen["tools"] == [{"name": "t"}]


def test_model_env_override(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_MODEL", "claude-test-model")
    assert adapter.model_name() == "claude-test-model"


@pytest.mark.parametrize(
    "text",
    ['{"intent": "confirm"}', '```json\n{"intent": "confirm"}\n```', 'Sure: {"intent": "confirm"}'],
)
def test_parse_json_text_tolerates_fences_and_prose(text):
    assert adapter.parse_json_text(text) == {"intent": "confirm"}


def test_parse_json_text_rejects_non_json():
    with pytest.raises(ValueError):
        adapter.parse_json_text("no json here")


def test_complete_json_uses_text_blocks(monkeypatch):
    class Messages:
        async def create(self, **kw):
            assert "Shape:" in kw["system"]
            return SimpleNamespace(
                content=[
                    SimpleNamespace(type="thinking", thinking=""),
                    SimpleNamespace(type="text", text='{"intent": "reschedule"}'),
                ]
            )

    monkeypatch.setattr(adapter, "get_client", lambda: SimpleNamespace(messages=Messages()))
    out = asyncio.run(adapter.complete_json("classify", "can I move it?", '{"intent": str}'))
    assert out == {"intent": "reschedule"}


def test_client_is_lazy(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert adapter._client is None
