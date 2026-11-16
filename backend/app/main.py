from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import bland, twilio
from app.config import allowed_origins
from app.db import create_tables
from app.routers import admin, events, tools
from app.twilio import tac_agent


@asynccontextmanager
async def lifespan(_app: FastAPI):
    create_tables()
    yield


app = FastAPI(
    title="Lakeshore Family Health scheduling API",
    description="Mock clinic backend. Synthetic data only.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Core tools and the raw event feed: no browser or unauthenticated caller uses them (the voice and
# text agents call the services in-process), so on a public host they need the admin token. The
# calendar file stays open: patients open its link from a confirmation.
admin_only = [Depends(admin.require_admin)]
app.include_router(tools.router, dependencies=admin_only)
app.include_router(tools.calendar_router)
app.include_router(events.router, dependencies=admin_only)
app.include_router(admin.router)
app.include_router(twilio.router)
app.include_router(twilio.admin_router)
app.include_router(bland.router)
app.include_router(bland.admin_router)


# Twilio Agent Connect registers its own routes on the app (needs live credentials; off in unit tests).
if tac_agent.enabled():
    tac_agent.mount(app)


@app.get("/health")
def health():
    return {"ok": True, "service": "lakeshore-core"}
