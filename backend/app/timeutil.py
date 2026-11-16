from datetime import UTC, date, datetime, time, timedelta

from app.config import CLINIC_TZ


def utcnow() -> datetime:
    """Naive UTC, which is how every datetime is stored."""
    return datetime.now(UTC).replace(tzinfo=None)


def to_local(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC).astimezone(CLINIC_TZ)


def iso_local(dt: datetime) -> str:
    return to_local(dt).isoformat(timespec="seconds")


def iso_utc_ms(dt: datetime) -> str:
    return dt.replace(tzinfo=UTC).isoformat(timespec="milliseconds")


def local_to_utc(dt_local: datetime) -> datetime:
    return dt_local.astimezone(UTC).replace(tzinfo=None)


def parse_when(value: str, end_of_day: bool = False) -> datetime:
    """Parse an ISO date or datetime into naive UTC.

    A bare date means the start of that clinic day (or the end of it when end_of_day is set).
    A datetime without an offset is read as clinic local time.
    """
    value = value.strip()
    if len(value) == 10:
        d = date.fromisoformat(value)
        if end_of_day:
            d += timedelta(days=1)
        return local_to_utc(datetime.combine(d, time(0), CLINIC_TZ))
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=CLINIC_TZ)
    return dt.astimezone(UTC).replace(tzinfo=None)


def spoken_time(dt_local: datetime) -> str:
    hour = dt_local.hour % 12 or 12
    suffix = "AM" if dt_local.hour < 12 else "PM"
    return f"{hour}:{dt_local.minute:02d} {suffix}"


def spoken_datetime(dt: datetime) -> str:
    loc = to_local(dt)
    return f"{loc:%A, %B} {loc.day} at {spoken_time(loc)}"
