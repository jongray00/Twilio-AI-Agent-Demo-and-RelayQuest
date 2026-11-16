import os
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

CLINIC_TZ = ZoneInfo("America/Chicago")
HOLD_SECONDS = 120
SLOT_MINUTES = 20
SCHEDULE_DAYS = 14


def db_path() -> str:
    return os.getenv("LAKESHORE_DB", str(BASE_DIR / "data" / "lakeshore.db"))


def admin_token() -> str | None:
    return os.getenv("ADMIN_TOKEN") or None


def allowed_origins() -> list[str]:
    """CORS origins. Defaults to the local web app (http://localhost:3000) when unset."""
    raw = os.getenv("ALLOWED_ORIGINS", "http://localhost:3000")
    return [o.strip() for o in raw.split(",") if o.strip()]


def demo_patient_phone() -> str:
    return os.getenv("DEMO_PATIENT_PHONE", "+15550100001")


def demo_waitlist_phone() -> str:
    return os.getenv("DEMO_WAITLIST_PHONE", "+15550100002")
