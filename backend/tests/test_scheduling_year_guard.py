"""A model that guesses last year must still find this year's open times (seen live 2026-11-16)."""

from datetime import timedelta

from app.services import scheduling
from app.timeutil import to_local, utcnow


def test_find_slots_rolls_a_past_year_forward(session):
    now_local = to_local(utcnow())
    start = (now_local + timedelta(days=1)).date()
    end = (now_local + timedelta(days=21)).date()
    right = scheduling.find_slots(session, "follow_up", None, None, start.isoformat(), end.isoformat(), None, "t")
    wrong = scheduling.find_slots(
        session, "follow_up", None, None,
        start.replace(year=start.year - 1).isoformat(), end.replace(year=end.year - 1).isoformat(), None, "t",
    )
    assert right.body["count"] > 0
    assert wrong.body["slots"] == right.body["slots"]
