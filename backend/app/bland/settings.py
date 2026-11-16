"""Environment-backed settings for the Bland integration (read at call time so tests can patch)."""

import os

API_BASE = "https://api.bland.ai"


def api_key() -> str | None:
    return os.getenv("BLAND_API_KEY") or None


def tool_secret() -> str | None:
    return os.getenv("BLAND_TOOL_SECRET") or None


def webhook_secret() -> str | None:
    """Account webhook signing secret (Dev Portal > Keys), used for X-Webhook-Signature."""
    return os.getenv("BLAND_WEBHOOK_SECRET") or None


def pathway_id() -> str | None:
    return os.getenv("BLAND_PATHWAY_ID") or None


def inbound_number() -> str | None:
    return os.getenv("BLAND_INBOUND_NUMBER") or None


def public_base_url() -> str:
    return os.getenv("PUBLIC_BASE_URL", "http://localhost:8000").rstrip("/")


def front_desk_phone() -> str | None:
    return os.getenv("FRONT_DESK_PHONE") or None


def batch_url() -> str | None:
    """Optional. The Create Batch docs page does not state its URL, so batches only use the
    batch API when this is set; otherwise each call goes through POST /v1/calls."""
    return os.getenv("BLAND_BATCH_URL") or None


def post_call_webhook_url() -> str:
    """URL given to Bland. The token query parameter is a shared-secret fallback because the
    docs show no way to add custom headers to the post-call webhook."""
    url = f"{public_base_url()}/bland/webhook/post-call"
    secret = tool_secret()
    return f"{url}?token={secret}" if secret else url


def outbound_enabled() -> bool:
    """Real outbound Bland calls need this explicit opt-in on top of the API key."""
    return os.getenv("BLAND_OUTBOUND_ENABLED", "").lower() in ("1", "true", "yes")
