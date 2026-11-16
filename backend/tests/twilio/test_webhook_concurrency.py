"""Final review C4: the Conversations webhook never holds the SQLite write lock across the event
loop. Every transaction starts with BEGIN IMMEDIATE, so even a SELECT takes the write lock; a
lock left open across an await (or taken on the loop itself) stalled a second visitor's webhook
until the 30 s busy timeout, and Twilio gave up at 5 s (error 50076).
"""

import asyncio
import inspect
import sqlite3
import threading
import time

from app.twilio import agent, interactive, web
from tests.twilio.test_visitor_api import A, B, hook, on, start  # noqa: F401  (on is autouse)


def lock_free(path) -> bool:
    """True when nobody holds the write lock right now (a zero-timeout BEGIN IMMEDIATE succeeds)."""
    conn = sqlite3.connect(str(path), timeout=0, isolation_level=None)
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("ROLLBACK")
        return True
    except sqlite3.OperationalError:
        return False
    finally:
        conn.close()


def test_webhook_handler_is_a_plain_def():
    # FastAPI runs a plain def in the threadpool, so its database calls never block the loop.
    assert not inspect.iscoroutinefunction(web.conversations_webhook)


def test_no_write_lock_is_held_while_the_model_runs_or_twilio_is_called(client, gw, db_file, monkeypatch):
    seen = {"llm": [], "open": []}
    real_open = gw.open_conversation

    def open_conversation(*a, **k):
        seen["open"].append(lock_free(db_file))
        return real_open(*a, **k)

    monkeypatch.setattr(gw, "open_conversation", open_conversation)

    async def slow_llm(messages, tools=None, system=None, **_):
        seen["llm"].append(lock_free(db_file))
        yield {"type": "text", "text": "We open at 8."}
        yield {"type": "done", "stop_reason": "end_turn"}

    monkeypatch.setattr(agent, "llm_stream", slow_llm)
    out = start(client, A)
    start(client, A)  # a returning visitor: the existing-clone path used to keep the lock
    hook(client, out["conversation_sid"], f"visitor_{A}", "What are your hours?", "IML1")
    assert seen["open"] == [True, True]
    assert seen["llm"] and all(seen["llm"])


def test_chat_event_runs_with_no_transaction_left_open(client, gw, monkeypatch):
    states = []
    real = interactive._chat_event

    def spy(session, sess, role, text):
        states.append(session.in_transaction())
        return real(session, sess, role, text)

    monkeypatch.setattr(interactive, "_chat_event", spy)

    async def llm(messages, tools=None, system=None, **_):
        yield {"type": "text", "text": "Hello."}
        yield {"type": "done", "stop_reason": "end_turn"}

    monkeypatch.setattr(agent, "llm_stream", llm)
    out = start(client, A)
    hook(client, out["conversation_sid"], f"visitor_{A}", "hi", "IMC1")
    assert states and states[0] is False  # the visitor lookup committed before the await


def test_two_overlapping_visitor_webhooks_both_return_quickly(client, gw, monkeypatch):
    """Two visitors chat at once, three messages each, with a model that yields to the loop
    mid-turn. Each request must finish well inside Twilio's 5 s webhook timeout."""

    async def llm(messages, tools=None, system=None, **_):
        await asyncio.sleep(0.2)  # the loop is free for the other visitor's webhook here
        yield {"type": "text", "text": "Noted."}
        yield {"type": "done", "stop_reason": "end_turn"}

    monkeypatch.setattr(agent, "llm_stream", llm)
    a, b = start(client, A), start(client, B)
    timings, errors = [], []

    def send(out, vid, n):
        for i in range(3):
            t0 = time.monotonic()
            try:
                r = hook(client, out["conversation_sid"], f"visitor_{vid}", f"msg {i}", f"IM{n}{i}")
                assert r.status_code == 200, r.text
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)
            timings.append(time.monotonic() - t0)

    threads = [threading.Thread(target=send, args=(a, A, "a")),
               threading.Thread(target=send, args=(b, B, "b"))]  # fmt: skip
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert not errors and len(timings) == 6
    assert max(timings) < 4.0, timings
    replies = [m for m in gw.conversation_messages if m["body"] == "Noted."]
    assert len(replies) == 6
