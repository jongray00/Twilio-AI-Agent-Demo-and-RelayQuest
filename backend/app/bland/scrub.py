"""Phone scrubbing for exported replay files: every number becomes (555) 01x-xxxx."""

import re

SCRUBBED = "(555) 01x-xxxx"
_PHONE = re.compile(r"(?<![\w.])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)")
_E164 = re.compile(r"\+\d{10,15}")


def scrub_text(text: str, extra: tuple[str, ...] = ()) -> str:
    for number in extra:
        if number:
            text = text.replace(number, SCRUBBED)
    text = _E164.sub(SCRUBBED, text)
    return _PHONE.sub(SCRUBBED, text)


def scrub(value, extra: tuple[str, ...] = ()):
    """Recursively scrub strings in JSON-like data."""
    if isinstance(value, str):
        return scrub_text(value, extra)
    if isinstance(value, list):
        return [scrub(v, extra) for v in value]
    if isinstance(value, dict):
        return {k: scrub(v, extra) for k, v in value.items()}
    return value
