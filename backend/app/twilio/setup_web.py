"""One-time setup for the patient web widget.

WARNING: do not run --sync-url; it would repoint the visitor TwiML App voice URL.

python -m app.twilio.setup_web              dry run: prints the plan, calls nothing
python -m app.twilio.setup_web --apply      creates the API key, TwiML App, Conversations service
python -m app.twilio.setup_web --sync-url   points the TwiML App voice URL at PUBLIC_BASE_URL

--apply prints SIDs only (never the secret) and appends four names to backend/.env. It never
rewrites existing lines, and it refuses to run when any of the four names is already set,
because the API key secret is shown by Twilio once.
"""

import argparse
import sys
from pathlib import Path

from app.config import BASE_DIR
from app.twilio import config
from app.twilio.gateway import NotConfigured, TwilioGateway

NAMES = (
    "TWILIO_API_KEY_SID",
    "TWILIO_API_KEY_SECRET",
    "TWILIO_TWIML_APP_SID",
    "TWILIO_CONVERSATIONS_SERVICE_SID",
)
VOICE_PATH = "/twilio/voice/web"
KEY_NAME = "Lakeshore portal web client"


def voice_url() -> str:
    base = config.public_base_url()
    if not base:
        raise NotConfigured("PUBLIC_BASE_URL is not set.")
    return base + VOICE_PATH


def env_names(path: Path) -> set[str]:
    """Names already defined in the env file (the names only; values are never kept)."""
    if not path.exists():
        return set()
    out = set()
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            out.add(line.split("=", 1)[0].strip())
    return out


def append_env(path: Path, values: dict[str, str]) -> None:
    """Append `NAME=value` lines for new names only, leaving every existing line untouched."""
    existing = path.read_text() if path.exists() else ""
    prefix = "" if not existing or existing.endswith("\n") else "\n"
    with path.open("a") as fh:
        fh.write(prefix + "".join(f"{k}={v}\n" for k, v in values.items()))


def plan_lines() -> list[str]:
    return [
        f"Create an API key named '{KEY_NAME}' (secret is stored, never printed).",
        f"Create a TwiML App with voice URL {config.public_url(VOICE_PATH)} (POST).",
        "Create a Conversations service.",
        "Append to backend/.env: " + ", ".join(NAMES) + ".",
    ]


def apply(gateway, env_path: Path) -> list[str]:
    clash = sorted(set(NAMES) & env_names(env_path))
    if clash:
        raise SystemExit("Already set in the env file: " + ", ".join(clash) + ". Nothing created.")
    url = voice_url()
    key_sid, key_secret = gateway.create_api_key(KEY_NAME)
    app_sid = gateway.create_twiml_app(url, "Lakeshore portal voice")
    service_sid = gateway.create_conversations_service("Lakeshore portal chat")
    append_env(
        env_path,
        {
            "TWILIO_API_KEY_SID": key_sid,
            "TWILIO_API_KEY_SECRET": key_secret,
            "TWILIO_TWIML_APP_SID": app_sid,
            "TWILIO_CONVERSATIONS_SERVICE_SID": service_sid,
        },
    )
    return [
        f"API key SID: {key_sid}",
        f"TwiML App SID: {app_sid}",
        f"Conversations service SID: {service_sid}",
        "Secret written to the env file (not shown).",
    ]


def main(argv: list[str] | None = None, gateway=None, env_path: Path | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--sync-url", action="store_true")
    args = parser.parse_args(argv)
    gateway = gateway or TwilioGateway()
    env_path = env_path or BASE_DIR / ".env"
    try:
        if args.sync_url:
            sid = config.twiml_app_sid()
            if not sid:
                raise NotConfigured("TWILIO_TWIML_APP_SID is not set.")
            gateway.update_twiml_app(sid, voice_url())
            print(f"TwiML App {sid} voice URL set to {voice_url()}")
        elif args.apply:
            print("\n".join(apply(gateway, env_path)))
        else:
            print("Dry run. Nothing is created. Run with --apply to do this:")
            print("\n".join("  " + line for line in plan_lines()))
    except NotConfigured as exc:
        print(f"Not configured: {exc}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
