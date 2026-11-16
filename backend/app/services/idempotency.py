"""Idempotency-Key handling: the first response for (key, endpoint) is stored and replayed."""

import hashlib
import json
from collections.abc import Callable

from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.models import IdempotencyRecord


def _find(session: Session, key: str, endpoint: str) -> IdempotencyRecord | None:
    return session.exec(
        select(IdempotencyRecord).where(
            IdempotencyRecord.key == key, IdempotencyRecord.endpoint == endpoint
        )
    ).first()


def _replay(rec: IdempotencyRecord, request_hash: str) -> JSONResponse:
    if rec.request_hash != request_hash:
        return JSONResponse(
            {
                "ok": False,
                "error": "idempotency_key_reused",
                "message": "This Idempotency-Key was already used with a different request.",
            },
            status_code=422,
        )
    return JSONResponse(
        json.loads(rec.response_body),
        status_code=rec.status_code,
        headers={"Idempotent-Replayed": "true"},
    )


def idempotent(
    session: Session,
    key: str | None,
    endpoint: str,
    request: dict,
    fn: Callable[[], tuple[int, dict]],
) -> JSONResponse:
    if not key:
        status, body = fn()
        return JSONResponse(body, status_code=status)

    request_hash = hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()
    existing = _find(session, key, endpoint)
    if existing:
        session.commit()
        return _replay(existing, request_hash)

    status, body = fn()
    session.add(
        IdempotencyRecord(
            key=key,
            endpoint=endpoint,
            request_hash=request_hash,
            status_code=status,
            response_body=json.dumps(body),
        )
    )
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        existing = _find(session, key, endpoint)
        session.commit()
        if existing:
            return _replay(existing, request_hash)
    return JSONResponse(body, status_code=status)
