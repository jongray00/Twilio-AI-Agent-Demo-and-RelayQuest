"""POST /admin/bland/call and /admin/bland/batch (mounted under the admin router's auth)."""

from typing import Literal

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlmodel import Session

from app.bland import outbound
from app.db import get_session

router = APIRouter()

Purpose = Literal["reminder", "recall", "waitlist_offer"]


class CallRequest(BaseModel):
    patient_id: int
    purpose: Purpose
    waitlist_entry_id: int | None = None
    slot_id: int | None = None
    visit_type: str | None = None


class BatchRequest(BaseModel):
    purpose: Purpose
    patient_ids: list[int] = Field(min_length=1, max_length=100)


@router.post("/call")
def call(req: CallRequest, session: Session = Depends(get_session)):
    extra = req.model_dump(exclude={"patient_id", "purpose"}, exclude_none=True)
    status, body = outbound.place_call(session, req.patient_id, req.purpose, None, extra)
    return JSONResponse(body, status_code=status)


@router.post("/batch")
def batch(req: BatchRequest, session: Session = Depends(get_session)):
    status, body = outbound.place_batch(session, req.purpose, req.patient_ids)
    return JSONResponse(body, status_code=status)
