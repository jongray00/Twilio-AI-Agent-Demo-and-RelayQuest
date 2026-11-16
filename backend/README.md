# Lakeshore core backend

Mock clinic scheduling backend for Lakeshore Family Health, a fictional three-site clinic group.
Conversational front ends call the `/tools/*` endpoints. All patient data is synthetic.

## Run locally

Requires Python 3.12 and [uv](https://docs.astral.sh/uv/) (or plain `pip`).

```bash
cd backend
uv venv && uv pip install -e ".[dev]"
cp .env.example .env              # set ADMIN_TOKEN and the two demo phones
.venv/bin/python -m app.seed --reset
.venv/bin/uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000/docs for the interactive API.

```bash
curl -H "X-Admin-Token: $ADMIN_TOKEN" http://127.0.0.1:8000/admin/summary
.venv/bin/pytest -q
.venv/bin/ruff check . && .venv/bin/ruff format .
```

## Vendor modules

Core services (`app/services`, `app/routers`, `app/models`) stay vendor-neutral. Vendor code lives
in separate packages that call the core tool services:

- `app/twilio/` SMS and voice webhooks (validated with `X-Twilio-Signature`), mounted at `/twilio`
  and `/admin/twilio`. See `app/twilio/DOCS.md`.
- `app/bland/` pathway tools and webhooks (validated with a shared secret), mounted at `/bland` and
  `/admin/bland`. See `app/bland/DOCS.md`.
- `app/llm/` the LLM interface (Anthropic Claude implementation) used by the Twilio voice agent
  and SMS classifier.

## Seed data

`python -m app.seed --reset` deletes `data/lakeshore.db` and rebuilds it from Faker seed 42:

- 3 clinics, 10 providers (family medicine, pediatrics, dermatology, cardiology)
- 200 synthetic patients with phones in the reserved fictional 555-01xx range
- 20-minute slots on weekdays from 8 AM to 5 PM clinic time for the next 14 days (about 2,700)
- About 600 existing appointments, a dozen waitlist entries, and sms and voice consent records
- Demo patient 1, **Maria Lopez** (DOB 1988-04-12, phone from `DEMO_PATIENT_PHONE`), booked at
  2:40 PM two days out (next weekday) with Dr. Patel at Lakeshore North
- Demo patient 2, **James Carter** (DOB 1979-09-30, phone from `DEMO_WAITLIST_PHONE`), booked later
  with Dr. Patel and first on the waitlist for an earlier Lakeshore North follow-up, so cancelling
  Maria's visit offers her slot to James

`python -m app.seed --if-missing` seeds only an empty database (used at deploy start).

## Tools

All tools take JSON and return short, speech-ready JSON with a `display` string per slot.
Pass `conversation_id` in the body (or the `X-Conversation-Id` header on read tools) so events
group by conversation.

| Endpoint | Body | Notes |
|---|---|---|
| `POST /tools/verify_patient` | `{name, dob}` or `{phone, dob}` | Same reply for any mismatch |
| `POST /tools/list_appointments` | `{patient_id}` | Upcoming booked or confirmed visits |
| `POST /tools/find_slots` | `{visit_type, clinic?, provider?, after?, before?, part_of_day?}` | Top 3 open slots |
| `POST /tools/hold_slot` | `{slot_id, conversation_id}` | 120 s hold; 409 plus 2 alternatives if taken |
| `POST /tools/book` | `{patient_id, slot_id, visit_type, conversation_id}` | Needs this conversation's hold |
| `POST /tools/reschedule` | `{appointment_id, new_slot_id, conversation_id}` | Atomic; old visit kept on conflict |
| `POST /tools/cancel` | `{appointment_id, conversation_id, reason?}` | Emits waitlist offers |
| `POST /tools/consent_check` | `{patient_id, channel}` | `channel` is `sms` or `voice` |
| `POST /tools/handoff` | `{conversation_id, reason, summary}` | Stores a handoff record |
| `POST /tools/claim_waitlist` | `{waitlist_entry_id, slot_id, conversation_id}` | Books an offered slot for the waitlist patient; the next YES for the same slot is told it was filled |

Visit types: `annual_physical`, `sick_visit`, `follow_up`, `well_child`, `pediatric_sick_visit`,
`skin_check`, `dermatology_consult`, `cardiology_consult`, `cardiology_follow_up` (a specialty name
also works). `clinic` matches part of a name ("north"); `after` and `before` take an ISO date or
datetime; `part_of_day` is `morning`, `afternoon`, `evening` or `any`.

Write tools (`hold_slot`, `book`, `reschedule`, `cancel`, `handoff`, `claim_waitlist`) accept an `Idempotency-Key`
header. Repeating a key returns the stored response with `Idempotent-Replayed: true`; reusing a
key with a different body returns 422.

## How double-booking is prevented

- A partial unique index allows one non-cancelled appointment per slot.
- The hold table has one row per slot.
- Every transaction starts with `BEGIN IMMEDIATE`, so concurrent writers queue on SQLite's write
  lock rather than failing midway.

The test suite races two conversations for the same slot and also inserts a duplicate appointment
directly to show the database rejects it.

## Events and audit

Every tool call writes `tool.called`, any domain events (`slot.held`, `appointment.*`,
`waitlist.offered`, `consent.checked`, `handoff.requested`), one audit row plus `audit.written`,
and `tool.result` with latency. Dates of birth and phone numbers are masked in event payloads.

- `GET /events?conversation_id=X&since=ISO` returns events in time order.
- `GET /events/stream?conversation_id=X` is a Server-Sent Events stream of new events. Add
  `&replay=true` to receive existing events first.
- `python -m app.export_events --conversation-id X --out ./export/X.events.json` writes
  `[{t_ms, type, component, label, payload}]` with `t_ms` counted from the first event.

Watch a conversation live:

```bash
curl -N "http://127.0.0.1:8000/events/stream?conversation_id=demo-1"
```

## Admin

Admin endpoints require `X-Admin-Token` equal to `ADMIN_TOKEN` (they are disabled when it is unset).

- `GET /admin/summary` returns row counts per table.
- `POST /admin/reset-demo` reseeds the database so every recording starts from the same state.

## Configuration

| Variable | Purpose |
|---|---|
| `DEMO_PATIENT_PHONE` | Maria Lopez's phone (E.164) |
| `DEMO_WAITLIST_PHONE` | James Carter's phone (E.164) |
| `ADMIN_TOKEN` | Required header value for `/admin/*` |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins; defaults to `http://localhost:3000`, the web app |
| `TZ` | Process timezone; the clinic timezone is always America/Chicago |
| `LAKESHORE_DB` | Optional SQLite path (default `data/lakeshore.db`) |
| `PUBLIC_BASE_URL` | Public https base URL of this backend, used to build webhook URLs |
| `FRONT_DESK_PHONE` | Phone (E.164) that live handoffs transfer to |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Twilio credentials; the token also validates `X-Twilio-Signature` |
| `TWILIO_MESSAGING_SERVICE_SID`, `TWILIO_PHONE_NUMBER` | Outbound SMS service and the number that receives calls and texts |
| `BLAND_API_KEY`, `BLAND_INBOUND_NUMBER`, `BLAND_PATHWAY_ID` | Bland API access, the inbound number and the front-desk pathway |
| `BLAND_TOOL_SECRET` | Shared secret Bland sends with tool and webhook calls |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | LLM adapter key and model (default `claude-haiku-5-5`) |

## Deploy

The service is one container with a SQLite file on a persistent volume. On start it seeds the
database if it is empty, then runs Uvicorn on `$PORT`.

**Railway**

1. Create a service from this repo and set the root directory to `backend`. Railway builds the
   `Dockerfile`.
2. Add a volume mounted at `/app/data`.
3. Set `ADMIN_TOKEN`, `DEMO_PATIENT_PHONE`, `DEMO_WAITLIST_PHONE`, `ALLOWED_ORIGINS`.
4. Deploy, then check `https://<service>/health`.

**Render**

1. Create a Web Service from this repo with root directory `backend` and the Docker runtime.
2. Add a persistent disk mounted at `/app/data`.
3. Set the same environment variables as above.
4. Deploy, then check `https://<service>/health`.

Without Docker, the `Procfile` runs the same start command; set `LAKESHORE_DB` to a path on the
mounted volume.

To reset a deployed demo:

```bash
curl -X POST -H "X-Admin-Token: $ADMIN_TOKEN" https://<service>/admin/reset-demo
```
