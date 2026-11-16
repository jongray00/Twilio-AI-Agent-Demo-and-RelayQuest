# Lakeshore core backend

## What this is
A mock clinic scheduling backend for a fictional multi-site clinic group, Lakeshore Family Health.
Conversational front ends (SMS, AI voice agents) call this API as "tools". It plays the role of the
customer's own backend sitting in front of their EHR. The EHR itself is mocked here, with
FHIR-shaped resource names.

## Hard rules
- Synthetic data only. Never real patient data. Fake names come from Faker with a fixed seed.
- No vendor names anywhere in code, comments, README, or commit messages. This code is
  vendor-neutral by design.
- The database is the source of truth. A slot can never be booked twice (enforce in the DB, not just in code).
- Every write endpoint accepts an `Idempotency-Key` header; a repeated key returns the original result.
- Every read or write of patient data writes an audit_log row.
- Every tool call emits an event (see Events) so demos can be replayed later.

## Stack
- Python 3.12, FastAPI, SQLModel, SQLite (file: data/lakeshore.db), Uvicorn
- pytest + httpx for tests
- Faker (seed 42) for synthetic data
- ruff for lint/format

## Domain
- Clinic: 3 sites (Lakeshore North, Lakeshore Downtown, Lakeshore West), each with address and hours
- Provider: 10 providers, each with a specialty (family medicine, pediatrics, dermatology, cardiology) and clinic
- Patient: 200 synthetic patients; plus ONE demo patient whose phone comes from env DEMO_PATIENT_PHONE
  (name: Maria Lopez, DOB 1988-04-12) and ONE waitlist demo patient from env DEMO_WAITLIST_PHONE
  (name: James Carter, DOB 1979-09-30)
- Slot: 20-minute slots, weekdays 8:00–17:00 local clinic time, next 14 days, per provider
- Appointment: patient + slot + visit_type + status (booked, confirmed, cancelled, no_show, completed)
- Hold: slot + conversation_id + expires_at (120 s)
- Waitlist entry: patient + visit_type + clinic + earliest/latest date
- Consent: patient + channel (sms, voice) + granted bool + source + timestamp
- AuditLog: actor, action, resource, resource_id, conversation_id, timestamp
- Event: conversation_id, t (ISO timestamp with ms), type, component, label, payload (JSON)

## Events
Event types used by replays: tool.called, tool.result, slot.held, appointment.booked,
appointment.cancelled, appointment.rescheduled, waitlist.offered, waitlist.claimed, consent.checked,
audit.written, handoff.requested. `component` is a stable id the front end can highlight
(e.g. "scheduling-api", "ehr", "waitlist", "consent", "audit").

## Conventions
- All times stored in UTC; API accepts and returns ISO 8601 with offset; clinic timezone America/Chicago.
- Tool endpoints live under /tools/* and return small, speech-friendly JSON
  (e.g. "display": "Thursday, November 19 at 2:40 PM with Dr. Patel at Lakeshore North").
- Admin endpoints under /admin/* require header X-Admin-Token == env ADMIN_TOKEN.
- Run tests with: pytest -q
