"""Deterministic seed data.

python -m app.seed --reset        recreate the database and seed everything
python -m app.seed --if-missing   seed only when the database has no data (used on deploy)
"""

import argparse
import random
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

from faker import Faker
from sqlalchemy import Engine
from sqlmodel import Session, SQLModel, select

from app import models  # noqa: F401  (registers tables)
from app.catalog import (
    CLINIC_HOURS,
    CLINICS,
    PROVIDERS,
    normalize_phone,
    visit_types_for,
)
from app.config import (
    CLINIC_TZ,
    SCHEDULE_DAYS,
    SLOT_MINUTES,
    db_path,
    demo_patient_phone,
    demo_waitlist_phone,
)
from app.db import get_engine, reset_engine
from app.models import Appointment, Clinic, Consent, Patient, Provider, Slot, WaitlistEntry
from app.timeutil import local_to_utc, utcnow

SEED = 42
SYNTHETIC_PATIENTS = 200
RANDOM_APPOINTMENTS = 600
RANDOM_WAITLIST = 12


def _weekday_on_or_after(d: date) -> date:
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def day_slots(provider: Provider, d: date) -> list[tuple[Slot, time]]:
    """One weekday's slots for a provider, 8 AM to 5 PM clinic time, with each slot's local time."""
    out = []
    for i in range((17 - 8) * 60 // SLOT_MINUTES):
        start_local = datetime.combine(d, time(8, 0), CLINIC_TZ) + timedelta(minutes=SLOT_MINUTES * i)
        slot = Slot(
            provider_id=provider.id,
            clinic_id=provider.clinic_id,
            start=local_to_utc(start_local),
            end=local_to_utc(start_local + timedelta(minutes=SLOT_MINUTES)),
            local_date=d,
            local_hour=start_local.hour,
        )
        out.append((slot, start_local.time()))
    return out


def extend_schedule(session: Session, today: date) -> int:
    """Add the weekday slots missing between the last scheduled day and today + SCHEDULE_DAYS, so a
    long-running server never runs out of open times. No commit. Returns slots added."""
    from sqlalchemy import func

    last = session.exec(select(func.max(Slot.local_date))).one()
    d = max(last + timedelta(days=1), today) if last else today
    added = 0
    providers = session.exec(select(Provider)).all()
    while d < today + timedelta(days=SCHEDULE_DAYS):
        if d.weekday() < 5:
            for p in providers:
                for slot, _ in day_slots(p, d):
                    session.add(slot)
                    added += 1
        d += timedelta(days=1)
    if added:
        session.flush()
    return added


def _fictional_phones(rng: random.Random, n: int) -> list[str]:
    # 555-0100..0199 is reserved for fiction in every North American area code.
    pool = [f"+1{area}55501{i:02d}" for area in (312, 773, 872) for i in range(100)]
    return rng.sample(pool, n)


def seed(engine: Engine, today: date | None = None) -> dict:
    SQLModel.metadata.drop_all(engine)
    SQLModel.metadata.create_all(engine)

    rng = random.Random(SEED)
    Faker.seed(SEED)
    fake = Faker("en_US")
    today = today or datetime.now(CLINIC_TZ).date()
    now = utcnow()

    with Session(engine, expire_on_commit=False) as s:
        clinics = {}
        for c in CLINICS:
            clinic = Clinic(
                name=c["name"], address=c["address"], phone=c["phone"], hours=CLINIC_HOURS
            )
            s.add(clinic)
            clinics[c["name"]] = clinic
        s.flush()

        providers = []
        for first, last, specialty, clinic_name in PROVIDERS:
            p = Provider(
                first_name=first,
                last_name=last,
                specialty=specialty,
                clinic_id=clinics[clinic_name].id,
            )
            s.add(p)
            providers.append(p)
        s.flush()
        patel = providers[0]

        # Demo patients come first so their ids are stable (1 and 2).
        maria = Patient(
            first_name="Maria",
            last_name="Lopez",
            dob=date(1988, 4, 12),
            phone=normalize_phone(demo_patient_phone()),
            email="maria.lopez@example.com",
            preferred_clinic_id=clinics["Lakeshore North"].id,
        )
        james = Patient(
            first_name="James",
            last_name="Carter",
            dob=date(1979, 9, 30),
            phone=normalize_phone(demo_waitlist_phone()),
            email="james.carter@example.com",
            preferred_clinic_id=clinics["Lakeshore North"].id,
        )
        s.add_all([maria, james])
        s.flush()

        clinic_ids = [c.id for c in clinics.values()]
        patients = []
        for phone in _fictional_phones(rng, SYNTHETIC_PATIENTS):
            first, last = fake.first_name(), fake.last_name()
            patients.append(
                Patient(
                    first_name=first,
                    last_name=last,
                    dob=fake.date_of_birth(minimum_age=1, maximum_age=90),
                    phone=phone,
                    email=f"{first}.{last}@example.com".lower(),
                    preferred_clinic_id=rng.choice(clinic_ids),
                )
            )
        s.add_all(patients)
        s.flush()

        slots: list[Slot] = []
        slot_index: dict[tuple[int, date, time], Slot] = {}
        for offset in range(SCHEDULE_DAYS):
            d = today + timedelta(days=offset)
            if d.weekday() >= 5:
                continue
            for p in providers:
                for slot, at in day_slots(p, d):
                    slots.append(slot)
                    slot_index[(p.id, d, at)] = slot
        s.add_all(slots)
        s.flush()

        # Maria: booked 2 days out (next weekday) at 2:40 PM with Dr. X, Lakeshore North.
        maria_day = _weekday_on_or_after(today + timedelta(days=2))
        maria_slot = slot_index[(patel.id, maria_day, time(14, 40))]
        # James: booked later with Dr. X and on the waitlist for anything earlier.
        james_day = _weekday_on_or_after(today + timedelta(days=9))
        if (patel.id, james_day, time(9, 20)) not in slot_index:
            james_day = maria_day + timedelta(days=1)
            james_day = _weekday_on_or_after(james_day)
        james_slot = slot_index[(patel.id, james_day, time(9, 20))]

        s.add(
            Appointment(
                patient_id=maria.id,
                slot_id=maria_slot.id,
                visit_type="follow_up",
                status="booked",
                conversation_id="seed",
            )
        )
        s.add(
            Appointment(
                patient_id=james.id,
                slot_id=james_slot.id,
                visit_type="follow_up",
                status="booked",
                conversation_id="seed",
            )
        )
        s.add(
            WaitlistEntry(
                patient_id=james.id,
                visit_type="follow_up",
                clinic_id=clinics["Lakeshore North"].id,
                earliest_date=today,
                latest_date=today + timedelta(days=SCHEDULE_DAYS - 1),
                created_at=now - timedelta(days=45),  # first in line,
            )
        )

        reserved = {maria_slot.id, james_slot.id}
        provider_by_id = {p.id: p for p in providers}
        future = [sl for sl in slots if sl.id not in reserved and sl.start > now]
        for sl in rng.sample(future, min(RANDOM_APPOINTMENTS, len(future))):
            specialty = provider_by_id[sl.provider_id].specialty
            s.add(
                Appointment(
                    patient_id=rng.choice(patients).id,
                    slot_id=sl.id,
                    visit_type=rng.choice(visit_types_for(specialty)),
                    status="confirmed" if rng.random() < 0.2 else "booked",
                    conversation_id="seed",
                )
            )

        for p in rng.sample(patients, RANDOM_WAITLIST):
            specialty = rng.choice([pr.specialty for pr in providers])
            start = today + timedelta(days=rng.randint(0, 5))
            s.add(
                WaitlistEntry(
                    patient_id=p.id,
                    visit_type=rng.choice(visit_types_for(specialty)),
                    clinic_id=rng.choice([None, *clinic_ids]),
                    earliest_date=start,
                    latest_date=start + timedelta(days=rng.randint(3, 8)),
                    created_at=now - timedelta(days=rng.randint(1, 30), hours=1),
                )
            )

        for p in [maria, james]:
            for channel in ("sms", "voice"):
                s.add(
                    Consent(
                        patient_id=p.id,
                        channel=channel,
                        granted=True,
                        source="demo_seed",
                        timestamp=now - timedelta(days=30),
                    )
                )
        for p in patients:
            for channel in ("sms", "voice"):
                s.add(
                    Consent(
                        patient_id=p.id,
                        channel=channel,
                        granted=rng.random() < 0.92,
                        source="intake_form",
                        timestamp=now - timedelta(days=rng.randint(30, 700)),
                    )
                )
        s.commit()

        return {
            "today": today.isoformat(),
            "maria_patient_id": maria.id,
            "maria_appointment_slot_id": maria_slot.id,
            "james_patient_id": james.id,
            "slots": len(slots),
        }


def has_data(engine: Engine) -> bool:
    try:
        with Session(engine) as s:
            return s.exec(select(Clinic)).first() is not None
    except Exception:
        return False


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seed the Lakeshore demo database.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--reset", action="store_true", help="drop everything and reseed")
    group.add_argument("--if-missing", action="store_true", help="seed only an empty database")
    args = parser.parse_args(argv)

    if args.reset:
        reset_engine()
        path = Path(db_path())
        for suffix in ("", "-wal", "-shm"):
            Path(str(path) + suffix).unlink(missing_ok=True)

    engine = get_engine()
    if args.if_missing and has_data(engine):
        print(f"Database already seeded at {db_path()}")
        return 0
    info = seed(engine)
    print(f"Seeded {db_path()}: {info}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
