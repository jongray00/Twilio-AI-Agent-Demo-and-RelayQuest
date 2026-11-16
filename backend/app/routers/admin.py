import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import func
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.config import admin_token
from app.db import get_engine, get_session, reset_engine
from app.models import ALL_TABLES
from app.seed import seed


def require_admin(x_admin_token: str | None = Header(default=None, alias="X-Admin-Token")):
    expected = admin_token()
    if not expected:
        raise HTTPException(503, "Admin endpoints are disabled: ADMIN_TOKEN is not set.")
    if not x_admin_token or not secrets.compare_digest(x_admin_token, expected):
        raise HTTPException(401, "Invalid admin token.")


router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])


@router.get("/summary")
def summary(session: Session = Depends(get_session)):
    counts = {
        model.__tablename__: session.exec(select(func.count()).select_from(model)).one()
        for model in ALL_TABLES
    }
    session.commit()
    return {"counts": counts}


def _reseed() -> dict:
    reset_engine()
    return seed(get_engine())


@router.post("/reset-demo")
async def reset_demo():
    info = await run_in_threadpool(_reseed)
    return {"ok": True, "seed": info}
