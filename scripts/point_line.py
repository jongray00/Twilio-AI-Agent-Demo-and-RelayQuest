"""Point the main line at one of the demo's call handlers (thin CLI over app.twilio.line).

  backend/.venv/bin/python scripts/point_line.py              show where the line points now
  backend/.venv/bin/python scripts/point_line.py studio       Studio flow lakeshore-contact-router
  ... raw | tac | relay | stream                              classic webhook, TAC agent, hand-written relay, media stream

Setting a target also sets the fallback URL (the deployed Function) and the status callback.
"""

import sys

import common

sys.path.insert(0, str(common.BACKEND))
from app.twilio import line  # noqa: E402


def main(argv: list[str]) -> int:
    if not argv:
        print(f"main line target: {line.current()}")
        return 0
    if argv[0] not in line.TARGETS:
        print(f"usage: point_line.py [{'|'.join(line.TARGETS)}]")
        return 2
    try:
        result = line.point(argv[0])
    except ValueError as exc:
        print(f"cannot point the line: {exc}")
        return 1
    print(f"main line -> {result['target']}: {result['voice_url']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
