"""Twilio settings, read from the environment at call time so tests can change them."""

import os

_PLACEHOLDERS = ("replace-with", "xxxxxxxx", "your-tunnel")


def _env(name: str) -> str | None:
    value = (os.getenv(name) or "").strip()
    if not value or any(p in value.lower() for p in _PLACEHOLDERS):
        return None
    return value


def account_sid() -> str | None:
    return _env("TWILIO_ACCOUNT_SID")


def auth_token() -> str | None:
    return _env("TWILIO_AUTH_TOKEN")


def messaging_service_sid() -> str | None:
    return _env("TWILIO_MESSAGING_SERVICE_SID")


def twilio_phone_number() -> str | None:
    return _env("TWILIO_PHONE_NUMBER")


def front_desk_phone() -> str | None:
    return _env("FRONT_DESK_PHONE")


def api_key_sid() -> str | None:
    return _env("TWILIO_API_KEY_SID") or _env("TWILIO_API_KEY")


def api_key_secret() -> str | None:
    # A key and its secret come from the same pair of names; never mix old and new.
    if _env("TWILIO_API_KEY_SID"):
        return _env("TWILIO_API_KEY_SECRET")
    return _env("TWILIO_API_SECRET") or _env("TWILIO_API_KEY_SECRET")


def crm_api_key() -> str | None:
    return _env("CRM_API_KEY")


def front_desk_client_env() -> str | None:
    """Set only when staff answer in the browser softphone; None means ring FRONT_DESK_PHONE."""
    return _env("FRONT_DESK_CLIENT")


def front_desk_client() -> str:
    return front_desk_client_env() or "front_desk"


def live_controls_enabled() -> bool:
    return (os.getenv("LIVE_CONTROLS_ENABLED") or "").strip().lower() in ("1", "true", "yes")


def studio_flow_sid() -> str | None:
    return _env("STUDIO_FLOW_SID")


def studio_frontdesk_flow_sid() -> str | None:
    """The Studio "front desk" flow a visitor's handoff is redirected into (Task 6 creates it)."""
    return _env("STUDIO_FLOW_FRONTDESK_SID")


def verify_service_sid() -> str | None:
    return _env("TWILIO_VERIFY_SERVICE_SID")


def functions_base_url() -> str | None:
    value = _env("FUNCTIONS_BASE_URL")
    return value.rstrip("/") if value else None


def twiml_app_sid() -> str | None:
    return _env("TWILIO_TWIML_APP_SID")


def conversations_service_sid() -> str | None:
    return _env("TWILIO_CONVERSATIONS_SERVICE_SID")


def public_base_url() -> str | None:
    value = _env("PUBLIC_BASE_URL")
    return value.rstrip("/") if value else None


def public_url(path: str) -> str:
    base = public_base_url()
    return f"{base}{path}" if base else path


def public_ws_url(path: str) -> str:
    base = public_base_url() or ""
    return public_url(path).replace("https://", "wss://", 1) if base else path
