"""Shared helpers for the scripts: load backend/.env, build a REST client, write a key back to .env.

Run every script from the repo root with backend/.venv/bin/python. Nothing here prints a secret.
"""

import os
import re
import sys
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / "backend" / ".env"
BACKEND = ROOT / "backend"
SERVICE_NAME = "lakeshore-router"  # the Serverless service, found by name, never by SID
EVENT_DESC = "lakeshore-live-feed"  # Event Streams sink and subscription description
ORCH_NAME = "lakeshore-demo"  # Orchestrator configuration and Memory store display name

load_dotenv(ENV_FILE, override=True)
env = os.environ


def need(*names: str) -> None:
    missing = [n for n in names if not env.get(n)]
    if missing:
        sys.exit(f"missing in backend/.env: {', '.join(missing)}")


def api_key() -> tuple[str, str]:
    key = env.get("TWILIO_API_KEY") or env.get("TWILIO_API_KEY_SID")
    secret = env.get("TWILIO_API_SECRET") or env.get("TWILIO_API_KEY_SECRET")
    if not (key and secret):
        sys.exit("missing in backend/.env: TWILIO_API_KEY and TWILIO_API_SECRET")
    return key, secret


def client():
    from twilio.rest import Client

    need("TWILIO_ACCOUNT_SID")
    key, secret = api_key()
    return Client(key, secret, env["TWILIO_ACCOUNT_SID"])


def public_url() -> str:
    url = (env.get("PUBLIC_BASE_URL") or "").rstrip("/")
    if not url.startswith("https://"):
        sys.exit("PUBLIC_BASE_URL is not set to an https URL in backend/.env (run scripts/dev.sh)")
    return url


def set_env(key: str, value: str) -> None:
    """Replace or append KEY=value in backend/.env and in this process."""
    text = ENV_FILE.read_text() if ENV_FILE.exists() else ""
    line = f"{key}={value}"
    if re.search(rf"^{key}=", text, flags=re.M):
        text = re.sub(rf"^{key}=.*$", lambda _: line, text, flags=re.M)
    else:
        text = text.rstrip("\n") + f"\n{line}\n"
    ENV_FILE.write_text(text)
    os.environ[key] = value


def serverless_environment(c, environment: str = "dev"):
    """(service, environment) of the deployed `lakeshore-router` service, found by name."""
    service = next((s for s in c.serverless.v1.services.list() if s.unique_name == SERVICE_NAME), None)
    if service is None:
        sys.exit(f"no Serverless service named {SERVICE_NAME}; deploy twilio/functions first")
    envs = c.serverless.v1.services(service.sid).environments.list()
    found = next((e for e in envs if e.unique_name == environment or e.domain_suffix == environment), None)
    if found is None:
        sys.exit(f"service {SERVICE_NAME} has no environment {environment}; deploy it first")
    return service, found
