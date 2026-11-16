"""Shared wrapper for every tool call: tool.called -> work -> audit row -> tool.result."""

import time
from collections.abc import Callable
from dataclasses import dataclass

from sqlmodel import Session

from app.services.audit import audit
from app.services.events import emit

_REDACT = {"dob", "phone"}


@dataclass
class ToolResult:
    status: int
    body: dict
    resource: str
    resource_id: str | None = None
    component: str = "scheduling-api"


def _redact(request: dict) -> dict:
    return {k: ("***" if k in _REDACT and v else v) for k, v in request.items()}


def run_tool(
    session: Session,
    name: str,
    conversation_id: str | None,
    request: dict,
    fn: Callable[[], ToolResult],
) -> tuple[int, dict]:
    emit(
        session,
        conversation_id,
        "tool.called",
        "scheduling-api",
        name,
        {"request": _redact(request)},
    )
    session.commit()

    started = time.perf_counter()
    try:
        result = fn()
    except Exception:
        session.rollback()
        raise
    latency_ms = round((time.perf_counter() - started) * 1000, 1)

    audit(session, f"tool:{name}", name, result.resource, result.resource_id, conversation_id)
    emit(
        session,
        conversation_id,
        "tool.result",
        result.component,
        name,
        {"status": result.status, "latency_ms": latency_ms, "result": result.body},
    )
    session.commit()
    return result.status, result.body
