# Prep-guide build: contract for all units (2026-11-14)

Lakeshore Health is the single interview demo (Twilio Principal Presales Engineer, Tue 2026-11-17).
This build folds the "Riverside" learning lab (`../twilio testing`, read-only reference) into the
Lakeshore `/twilio` route so that every item in the Twilio SE Candidate Preparation Guide (Path 1 and
Path 2) is covered by something that runs. One customer story (Lakeshore Family Health), one backend,
one console. All patient data is synthetic.

Read `CLAUDE.md`, `backend/CLAUDE.md`, `README.md` and (web units) `web/AGENTS.md` first.
Reference implementation to port from, already proven live on this Twilio account:
`../twilio testing/app/**`, `../twilio testing/scripts/**`, `../twilio testing/twilio/**`,
and its `SESSION_HANDOFF.md` + `LEDGER.md` (real pitfalls; reuse the lessons).

## Ground rules

- Work only in the files your unit owns. Do not touch `web/app/bland/**`, `backend/app/bland/**`,
  or the `~/Desktop/claude-test` copy. No git commands. Never print or log secrets.
- Do not place calls, send SMS, or change the Twilio account (no REST writes, no deploys). The
  orchestrator does all live work. Unit tests use fakes (`tests/twilio/conftest.py`).
- Backend runs on port 8200, web on 3200 (the old copy holds 8000/3000).
  Backend: `cd backend && .venv/bin/python -m uvicorn app.main:app --port 8200`.
  Tests: `cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider` (332 pass at baseline; keep them passing).
  Web checks: `cd web && npx tsc --noEmit -p . && npm run lint && npm run check:isolation && npm run test:replay && npm run test:whiteboard`.
- Vendor names are allowed in `backend/app/twilio/**` and `web/app/twilio/**` only. Shared code
  (`backend/app/services`, `backend/app/routers`, `web/components`, `web/lib`) stays vendor-neutral
  (the isolation check fails on the word "twilio" there, including file names).
- Copy rules for anything a person reads (UI text, docs): no em or en dashes, and never the words
  "just", "simply", "easy", "easily", "straightforward".
- Keep it small and explainable: the owner must defend every piece unaided in an interview. Prefer
  60 clear lines over 200 clever ones. Comments say why, not what.
- Environment names (already in `backend/.env`): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` (signature
  checks only), `TWILIO_API_KEY` + `TWILIO_API_SECRET` (REST + access tokens; `config.api_key_sid()`
  must also accept the old names `TWILIO_API_KEY_SID`/`TWILIO_API_KEY_SECRET`), `TWILIO_PHONE_NUMBER`
  (main line +19496766362), `DEV_PHONE_NUMBER` (+19495416116, the Dev Phone, also `DEMO_PATIENT_PHONE`
  so the Dev Phone caller signs in as Maria Lopez), `DEV_PHONE_CLIENT`, `CRM_API_KEY`,
  `STUDIO_FLOW_SID`, `TWILIO_CONVERSATION_CONFIGURATION_ID`, `TWILIO_MEMORY_STORE_ID`,
  `TWILIO_MEMORY_COMMUNICATIONS_LIMIT=0`, `TAC_ANALYTICS_DISABLED=true`, `PUBLIC_BASE_URL`, `PORT`.
  New optional names: `LIVE_CONTROLS_ENABLED` (1 turns on `/twilio/live` write endpoints),
  `FRONT_DESK_CLIENT` (Voice SDK client identity for staff, default `front_desk`),
  `TWILIO_VERIFY_SERVICE_SID`, `FUNCTIONS_BASE_URL` (the deployed Serverless domain).

## Event contract (extends backend/CLAUDE.md "Events")

Everything the console shows is an `Event` row written with `app.services.events.emit(session,
conversation_id, type, component, label, payload)` and committed. Payload keys shown to the browser
are limited to `SAFE_PAYLOAD_KEYS` in `app/services/metrics.py`: display, old_display, outcome,
reason, channel, kind, status, allowed, latency_ms, tool, ok, count, verified. Use only those.
`conversation_id` for a phone call is `call-<CallSid>` unless the call continues an existing
conversation. Events with no call use a stable id per source (given below).

Existing types stay as they are (call.started, call.ended, voice.turn, voice.interrupt, tool.called,
tool.result, handoff.requested, sms.received, sms.sent, sms.status, caller.identified, ...). New ones:

| component | type | label example | payload | emitted by |
|---|---|---|---|---|
| ivr | ivr.webhook | POST /twilio/classic/voice | kind: "gather" | classic.py |
| ivr | ivr.routed | Routed to staff | kind: tier (urgent, vip, standard, unknown, crm_down) | classic.py |
| crm | crm.lookup | Account lookup | kind: tier, status: 200/404/401, latency_ms | crm.py |
| studio | studio.started / studio.step / studio.ended | ask_account -> lookup_account | kind: transition event name, status | feed.py (Event Streams) |
| call | call.status | completed 42 s | status, channel: "status-callback" or "event-streams" | feed.py |
| messaging | sms.status | delivered | status | feed.py (Event Streams message events) |
| security | security.rejected | Invalid signature on /twilio/classic/voice | reason: "missing" or "invalid" | signature.py (conversation_id "security") |
| agent-llm | llm.first_token | First token | latency_ms, channel | tac_agent.py |
| tac | tac.session | TAC session started | channel: voice or sms, kind: "orchestrator" or "relay-only" | tac_agent.py |
| memory | memory.recalled | Memory recalled | count (observations), kind: "summaries:<n>" | tac_agent.py |
| verify | verify.sent | Code sent | channel: sms/call/email, status: pending | verify.py |
| verify | verify.checked | Code checked | status: approved/pending/failed, verified: bool | verify.py |
| media-stream | stream.started / stream.stopped | Media stream started | count (media frames), kind: "mulaw/8000" | media_stream.py |
| line | line.pointed | Main line -> tac | kind: target | line.py (conversation_id "line") |

The Twilio ops scope (`app/twilio/ops.py` SCOPE components) is widened to include every component
above so these events appear in `GET /twilio/ops/events` and `/twilio/ops/stream`.

## HTTP surface added under /twilio (all Twilio webhooks validate X-Twilio-Signature)

Path 1 (classic router, Capstone A), `classic.py`:
- `POST /twilio/classic/voice`: `<Gather numDigits=4 action=/twilio/classic/account>` with `<Say>` inside,
  then `<Say>` + `<Redirect>` for no input. Copy says Lakeshore Family Health, synthetic data.
- `POST /twilio/classic/account`: looks the 4 digits up (same rule as the CRM endpoint), then:
  urgent or vip -> `<Say>` + `<Dial>` staff (`<Client>` FRONT_DESK_CLIENT with a whisper URL, or
  FRONT_DESK_PHONE), with a spoken fallback after the Dial; standard -> send the self-service SMS
  link through the gateway (to the caller) then `<Say>` + `<Hangup>`; unknown -> say so + `<Redirect>`
  to /voice (give up after 3 tries); lookup failure -> staff. The SMS send must not block the TwiML
  response for long: do it in a FastAPI BackgroundTask (guide pitfall: blocking the webhook).
- `POST /twilio/classic/whisper?conv=`: whisper TwiML for staff (who is calling and why).
Mock CRM, `crm.py`:
- `GET /twilio/crm/accounts/{account_no}` with header `X-Records-Key: CRM_API_KEY` (constant-time
  compare; 401 otherwise). Account number = 1000 + patient.id (Maria Lopez 1001, James Carter 1002,
  1003+ are the seeded synthetic patients). Returns facts only: `{account_no, first_name, vip,
  care_flags, next_appointment: {display}, self_service_url, synthetic: true}`. Tier is decided by the
  caller (the Function): care flag -> urgent, vip -> vip, else standard. Demo flags live in a small
  dict in crm.py: patient 1 care_flags ["post-op"], patient 2 vip True. Optional headers
  `X-Call-Sid` let the event join `call-<CallSid>`.
- `GET /twilio/crm/self-service/{token}`: tiny HTML page for the SMS link (opaque token, synthetic
  banner, 404 when unknown). Tokens persisted in a small SQLModel table in app/twilio/models.py.
Event feed ingest, `feed.py`:
- `POST /twilio/feed/call-status` (number StatusCallback, form, signed).
- `POST /twilio/feed/event-stream` (Event Streams webhook sink: JSON array of CloudEvents, signed
  with `?bodySHA256=`; validate with RequestValidator on the raw body). Use event time, not arrival
  time, for `Event.t`. Field names: see `../twilio testing/app/events.py` and real captured payloads
  in `../twilio testing/.run/cloudevents.jsonl`.
Main line switch, `line.py` (module, no routes): `point(target) -> dict` sets the main number's voice
URL, fallback URL (the Twilio-hosted fallback Function, `FUNCTIONS_BASE_URL/fallback`) and status
callback. Targets: `studio` (Studio flow webhook), `raw` (/twilio/classic/voice), `relay`
(/twilio/voice/inbound, the hand-written ConversationRelay loop), `tac` (/twilio/tac/twiml),
`stream` (/twilio/stream/twiml). `current() -> str` reads the number and names the target.
Live console API, `live.py` (prefix /twilio/live):
- `GET /transcript?since=<iso>`: `{items: [{t, conversation_id, channel: "voice"|"sms", speaker:
  "patient"|"agent"|"staff", text}]}` from VoiceTurn + SmsMessage rows, oldest first, phone numbers
  and dates of birth scrubbed the same way metrics.py does.
- `GET /status`: `{controls: bool, target: str|null, staff_client: str, public_base_url_set: bool}`.
- `POST /target {target}`, `POST /staff-token` -> `{token, identity, ttl}` (AccessToken minted with
  the API key, VoiceGrant incoming_allow=True, ttl 600), both 404 unless LIVE_CONTROLS_ENABLED=1.
Path 2 (TAC), `tac_agent.py`, routes registered by TAC under `/twilio/tac/`: `twiml`, `ws`, `webhook`
(Orchestrator callbacks), plus ours: `POST /twilio/tac/after-relay`, `POST /twilio/tac/whisper`.
Verify, `verify.py`: service functions `start(to, channel="sms") -> dict`, `check(to, code) -> dict`
(Twilio Verify v2, service SID from TWILIO_VERIFY_SERVICE_SID, emits verify.sent / verify.checked);
no public routes needed beyond what the agent tools call.
Media Streams sample, `media_stream.py`: `POST /twilio/stream/twiml` -> `<Connect><Stream url=wss://.../twilio/stream/ws>`,
`WS /twilio/stream/ws`.
Quest, `quest.py` (prefix /twilio/quest): `POST /check {objective, since, player?}` -> `{done, evidence}`.

## Units and ownership

- U1 backend Path 1 + feed + live: `backend/app/twilio/{classic,crm,feed,line,live}.py`,
  `config.py`, `signature.py`, `gateway.py`, `ops.py`, `models.py`, `backend/.env.example`,
  `backend/tests/twilio/test_{classic,crm,feed,line,live}.py`.
- U2 backend Path 2: `backend/app/twilio/{tac_agent,verify}.py`, `voice.py` (after-relay staff target
  only), `backend/tests/twilio/test_{tac_agent,verify}.py`, `backend/pyproject.toml`.
- U3 web Live page, boards, staff softphone, Prep guide page, nav: `web/app/twilio/(console)/{live,guide}/**`,
  `web/app/twilio/(console)/layout.tsx`, `web/components/console/{types.ts,ConsoleShell.tsx}` (icons only).
- U4 Developer Quest: `web/app/twilio/(console)/quest/**`, `backend/app/twilio/quest.py`,
  `backend/tests/twilio/test_quest.py`.
- U5 docs: `docs/prep/**`.
- U6 Twilio assets and scripts: `twilio/**` (Serverless project, Studio flow builders), `scripts/**`,
  `backend/app/twilio/media_stream.py`, `backend/tests/twilio/test_media_stream.py`, `.github/**`.
