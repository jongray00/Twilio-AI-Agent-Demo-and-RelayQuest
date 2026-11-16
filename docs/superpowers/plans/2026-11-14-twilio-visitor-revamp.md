# Twilio Visitor Revamp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the visitor side of `/twilio` with a landing choice, a spotlight-guided health app (chat or voice with Ava beside a live diagram), a master architecture page, and a short walkable game "Lakeshore Town" ending in a real browser call, while Jon's presenter console keeps working.

**Architecture:** Rebuild inside the existing Next.js (`web/`) and FastAPI (`backend/`) app. Visitors are identified by a random visitor id kept in the browser; each gets a cloned synthetic Maria. Chat reuses the existing Conversations widget path; voice goes through the Voice JS SDK into a TwiML App that lands on the Twilio Agent Connect (TAC) agent. A visitor handoff redirects the same call into a new Studio "front desk" flow (Gather, Run Function, Split, Say). The diagram, tour and game all light from the visitor's own backend events.

**Tech Stack:** Next.js 16.4.6, React 19.3.0, Tailwind 4.3.3, `@twilio/voice-sdk` 2.18.5, `@twilio/conversations` 3.0.1, Phaser 3.90.0 (new), FastAPI, SQLModel, twilio-agent-connect 2.5.0, Twilio Studio and Serverless Functions.

**Spec:** `docs/superpowers/specs/2026-11-14-twilio-visitor-revamp-design.md` (approved 2026-11-14). Executors read both.

## Global Constraints

- Not a git repo, and Jon's rule is git explicit-only: no `git` commands. Each task ends with a checkpoint (tests green, files listed), not a commit.
- Tue 2026-11-17 interview: the presenter path (calls to the main number +19496766362, `/twilio/live`, staff softphone handoff, `scripts/test_calls.py`) must not regress. Tasks marked **[presenter check]** end by running `backend/.venv/bin/python scripts/preflight.py` (16/16) and `backend/.venv/bin/python scripts/test_calls.py ai-handoff` (handoff Dials `client:front_desk`).
- No texting anywhere on `/twilio`. No SMS sends from any visitor code path.
- Verify on the visitor path is simulated: no Verify API call; event `verify.simulated`. The presenter path keeps real Verify.
- No outage simulation for visitors.
- Route isolation per `CLAUDE.md`: nothing under `web/app/twilio/**` imports from or mentions `/bland`; shared code in `web/components/**` and `web/lib/**` stays vendor-neutral (no vendor names in shared code, props or copy).
- All patient data synthetic and labelled "Synthetic demo" on every visitor screen.
- No TwilioQuest names, characters, art or text. Credit line on the game's end screen and README: "Inspired by TwilioQuest." Kenney assets credited: "Town tiles by Kenney (kenney.nl), CC0."
- Health app theme "Clinical light": background `#f6f9fb`, surface `#ffffff`, border `#dbe6ec`, ink `#12303f`, muted `#5b7a8a`, accent `#0f766e`, accent soft `#e6f4f1`, accent ring `#99d5cc`.
- Every Twilio API, SDK, Studio widget and TwiML detail is checked against current Twilio docs before coding; record the doc URL in a code comment where the behavior is non-obvious.
- Every real call: `time_limit` 300 s, hang up, verify `end_time` set afterward. Never dial emergency numbers.
- Script versions pinned exactly; `npm install phaser@3.90.0 --save-exact`.
- Written copy: no em dashes, never "just", "simply", "easy", "easily", "straightforward".
- Screenshots go to `docs/screenshots/2026-11-DD-<name>.jpg`.

## Review Focus

1. Two visitors at the same time: each sees only their own Maria, appointments, diagram lights and game lights. (Task 2, Task 3 tests.)
2. Visitor denies or has no microphone: Voice switch and phone box show a plain message and a "Continue without voice" path; nothing hangs. (Task 11, Task 15 tests.)
3. Visitor reloads or returns later: same visitor id resumes the tour step and game progress; after the 24 h purge the visitor is recreated cleanly with no error. (Task 2, Task 10, Task 13 tests.)
4. Visitor goes off script (asks the medical question first, never asks to reschedule): the tour waits on the current step, later steps still advance from their events, nothing throws. (Task 10 test.)
5. Tab closed or left open during a call: the 300 s time limit ends it, no ghost call, and the next visit is not stuck "in call". (Task 5, Task 15 tests.)

---

### Task 1: Live spikes for three unproven assumptions (gate)

The design assumes three things no test has shown. Prove or refute each with capped live calls before building on them.

**Files:**
- Create: `docs/superpowers/specs/2026-11-14-visitor-spike-results.md`
- Create (throwaway, delete at end): `scripts/spike_visitor.py`

**Interfaces:**
- Produces: verdicts CONFIRMED / REFUTED / INCONCLUSIVE with call SIDs for S1 to S3, read by Tasks 5, 6 and 4.

- [ ] **Step 1: S1, browser identity through TAC.** Create a TwiML App (voice URL `<PUBLIC_BASE_URL>/twilio/tac/twiml`, fallback `https://lakeshore-router-6595-dev.twil.io/fallback`). Mint a Voice token for identity `visitor_spike01`, place a 60 s capped call from a headless Voice SDK page in Chrome (or `Device.connect` from the Live page console), say one sentence. Record: does TAC answer, what `from_number` reaches `inbound_twiml`, does Orchestrator create or match a profile and does `memory` arrive non-null on a second call from the same identity.
- [ ] **Step 2: S2, redirect a live call into a Studio flow.** In `after_relay`, behind a temporary query flag, return `<Redirect>https://webhooks.twilio.com/v1/Accounts/<AC>/Flows/<FW>` for a test flow that says one line. Record whether Studio runs on the in-progress call and what `trigger.call` contains (CallSid, From).
- [ ] **Step 3: S3, Conversations chat for a `visitor_` identity.** Call `POST /twilio/web/session` style logic with identity `visitor_spike01`; confirm `TWILIO_CONVERSATIONS_SERVICE_SID` is set and the webhook fires for that author.
- [ ] **Step 4: Verify every spike call ended.** `client.calls(sid).fetch().end_time` is set for each SID.
- [ ] **Step 5: Write the results file** with verdict, evidence (SIDs, log lines) and the consequence for this plan per spike. If S1 Memory is REFUTED for client identities, stop and report to Jon before Task 4 (spec promises real Memory per visitor). If S2 is REFUTED, Task 6 uses `<Dial><Client>`-free fallback: TwiML `<Redirect>` to backend-hosted TwiML that mirrors the flow, and the doc says so; report to Jon first.
- [ ] **Step 6: Delete `scripts/spike_visitor.py` and the temporary flag.** Checkpoint.

---

### Task 2: Visitor sessions and per-visitor Maria (core, vendor-neutral)

**Files:**
- Modify: `backend/app/models.py` (add tables)
- Create: `backend/app/services/visitors.py`
- Test: `backend/tests/test_visitors.py`

**Interfaces:**
- Produces:
  - `class Visitor(SQLModel, table=True)`: `id: str` (primary key, visitor id), `patient_id: int` (FK patient.id), `created_at: datetime`.
  - `class VisitorConversation(SQLModel, table=True)`: `id: int | None` pk, `visitor_id: str` (indexed FK), `conversation_id: str` (indexed, unique).
  - `VISITOR_ID = re.compile(r"^[a-z0-9]{16,32}$")`
  - `VISITOR_TTL = timedelta(hours=24)`
  - `get_or_create(session, visitor_id: str, now: datetime) -> Patient` (clone of `DEMO_PATIENTS["maria"]` with her future appointments, first/last name unchanged, `phone` = `"+1555" + 7-digit counter` so it never matches a real caller; raises `ValueError` on a bad id)
  - `link_conversation(session, visitor_id: str, conversation_id: str) -> None` (idempotent)
  - `conversations_for(session, visitor_id: str) -> list[str]`
  - `visitor_for_conversation(session, conversation_id: str) -> str | None`
  - `purge_expired(session, now: datetime) -> int` (deletes visitors older than `VISITOR_TTL`, their patient clone, appointments and links; never touches seeded patients)

- [ ] **Step 1: Write the failing tests**

```python
def test_two_visitors_get_separate_marias(db_session, now):
    a = visitors.get_or_create(db_session, "a" * 16, now)
    b = visitors.get_or_create(db_session, "b" * 16, now)
    assert a.id != b.id and a.first_name == b.first_name == "Maria"
    assert appointments_of(a) and {x.id for x in appointments_of(a)}.isdisjoint({x.id for x in appointments_of(b)})

def test_same_visitor_returns_same_patient(db_session, now):
    assert visitors.get_or_create(db_session, "c" * 16, now).id == visitors.get_or_create(db_session, "c" * 16, now).id

def test_bad_visitor_id_rejected(db_session, now):
    with pytest.raises(ValueError):
        visitors.get_or_create(db_session, "../etc", now)

def test_clone_phone_never_matches_seeded_patients(db_session, now):
    p = visitors.get_or_create(db_session, "d" * 16, now)
    assert p.phone.startswith("+1555") and voice.patient_by_phone(db_session, os.environ["DEMO_PATIENT_PHONE"]).id == DEMO_PATIENTS["maria"]

def test_purge_after_24h_then_recreate(db_session, now):
    p = visitors.get_or_create(db_session, "e" * 16, now)
    assert visitors.purge_expired(db_session, now + timedelta(hours=25)) == 1
    assert db_session.get(Patient, p.id) is None and db_session.get(Patient, DEMO_PATIENTS["maria"]) is not None
    assert visitors.get_or_create(db_session, "e" * 16, now + timedelta(hours=25)).id != p.id

def test_links_are_per_visitor(db_session, now):
    visitors.get_or_create(db_session, "f" * 16, now); visitors.get_or_create(db_session, "g" * 16, now)
    visitors.link_conversation(db_session, "f" * 16, "call-CA1")
    assert visitors.conversations_for(db_session, "g" * 16) == []
    assert visitors.visitor_for_conversation(db_session, "call-CA1") == "f" * 16
```

- [ ] **Step 2: Run, expect FAIL** `cd backend && .venv/bin/pytest tests/test_visitors.py -v` (module missing).
- [ ] **Step 3: Implement** the tables and functions above. Use the existing `db_session` style fixtures from `tests/conftest.py` (`db.new_session`, not the `session` fixture, per the AutoSession.flush lesson).
- [ ] **Step 4: Run, expect PASS**, then the full suite `.venv/bin/pytest -q` (446+ pass).
- [ ] **Step 5: Checkpoint.**

---

### Task 3: Visitor API (`/twilio/visitor/*`)

**Files:**
- Create: `backend/app/twilio/visitor.py`
- Modify: `backend/app/twilio/router.py` (include router)
- Modify: `backend/app/twilio/web.py` (accept `visitor_<id>` identities in `patient_for_identity` and the Conversations webhook author check)
- Test: `backend/tests/twilio/test_visitor_api.py`

**Interfaces:**
- Consumes: Task 2 functions; `web.mint_token(identity)`, `gateway.open_conversation`, `ops` events.
- Produces (all JSON, `visitor_id` validated by `VISITOR_ID`, 400 `{"error":"bad_visitor"}` otherwise):
  - `POST /twilio/visitor/start {visitor_id}` -> `{token, identity: "visitor_<id>", conversation_sid, conversation_id, patient_label, account_number, visits}`; links `conversation_id`.
  - `GET /twilio/visitor/events?visitor_id=&since=` -> `{events: OpsEvent[]}` only for that visitor's linked conversations (same shape as `/twilio/live/events`).
  - `GET /twilio/visitor/handoff?visitor_id=` -> `{reason, summary}` latest handoff for that visitor, scrubbed.
  - `GET /twilio/visitor/status` -> `{live: bool, resting: bool}`.
  - Identity helper `visitor_identity(visitor_id) -> str` and `visitor_from_identity(identity: str) -> str | None` (accepts `client:visitor_<id>`).
- Event names used later: `verify.simulated`, `frontdesk.answered`, `frontdesk.callback`, plus existing ones.

- [ ] **Step 1: Failing tests:** start returns token and identity `visitor_<id>`; events for visitor A never include events linked to visitor B; bad id 400; handoff 404 `{"error":"no_handoff"}` before any handoff; `/twilio/web/conversations-webhook` answers a message authored by `visitor_<id>` with that visitor's patient (fake gateway).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Reuse `demo_state.store` caps per session. No SMS import in this module.
- [ ] **Step 4: Run, expect PASS**, full suite green.
- [ ] **Step 5: Checkpoint.**

---

### Task 4: Chat path for visitors, with simulated Verify

**Files:**
- Modify: `backend/app/twilio/interactive.py` (`_text_turn`) and `backend/app/twilio/agent.py` (gate)
- Test: `backend/tests/twilio/test_visitor_chat.py`

**Interfaces:**
- Consumes: Task 3 identity helpers.
- Produces: for a visitor conversation, the first gated tool call (`book`, `reschedule`, `cancel`) is preceded by event `verify.simulated` (component `verify`, label "Identity check (simulated)", payload `{"simulated": true}`) and then runs; `send_confirmation` on a visitor conversation records an on-screen confirmation event `booking.confirmed` and never sends SMS; Memory continuity per Task 1 S1 verdict (if CONFIRMED, chat summaries are written to the visitor's Memory profile; if not, stop per Task 1).

- [ ] **Step 1: Failing tests:** gated tool on a visitor chat emits `verify.simulated` once then succeeds; no `sms.send_outbound` call on any visitor chat turn (patch and assert not called); presenter (non-visitor) chat keeps the existing Verify behavior (existing tests unchanged).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** with a single predicate `is_visitor_conversation(session, conversation_id) -> bool` in `visitor.py`.
- [ ] **Step 4: Run, expect PASS**, full suite green.
- [ ] **Step 5: Checkpoint.**

---

### Task 5: Voice path for visitors through TAC **[presenter check]**

**Files:**
- Modify: `backend/app/twilio/tac_agent.py` (`start_call`, verify gate, `after_relay`)
- Modify: `scripts/sync_all.py` (`twiml_app` step creates or updates "Lakeshore visitor" TwiML App: voice URL `<base>/twilio/tac/twiml`, fallback `https://lakeshore-router-6595-dev.twil.io/fallback`, writes `TWILIO_TWIML_APP_SID`)
- Modify: `backend/.env.example` (`TWILIO_TWIML_APP_SID`, `STUDIO_FLOW_FRONTDESK_SID`, `VISITOR_DAILY_CEILING`)
- Test: `backend/tests/twilio/test_tac_visitor.py`

**Interfaces:**
- Consumes: Task 2, Task 3, Task 1 S1 and S2 verdicts.
- Produces:
  - `start_call` maps caller `client:visitor_<id>` to that visitor's patient, links `call-<CallSid>`, greets Maria by name.
  - Chat-to-voice continuity: `start_call` for a visitor appends the last 10 turns of that visitor's linked chat conversation to the system prompt, so switching modes continues the conversation.
  - When the call ends (`on_ended`), the call summary is written to the visitor's Memory profile (per Task 1 S1) and event `memory.saved` is emitted.
  - Visitor calls use simulated Verify (`verify.simulated`), presenter calls keep real Verify.
  - `after_relay` with HandoffData on a visitor call returns `<Redirect method="POST">` to the Studio front desk flow URL (`STUDIO_FLOW_FRONTDESK_SID`); non-visitor calls keep `voice.staff_dial` unchanged.
  - Visitor token grants: `VoiceGrant(outgoing_application_sid=TWILIO_TWIML_APP_SID)`; every visitor call capped by a 300 s limit (TAC/TwiML `timeLimit` or REST update after start, per docs).

- [ ] **Step 1: Failing tests:** visitor caller greeted as Maria and linked; a visitor with a prior chat gets those turns in the call's system prompt; `on_ended` for a visitor emits `memory.saved`; visitor handoff returns Redirect to the flow URL and contains no `<Dial>`; presenter handoff still contains `<Dial>` with `<Client>front_desk</Client>`; visitor gated tool emits `verify.simulated` and never calls the Verify API (fake gateway asserts zero Verify calls); tab-close case: a visitor call row with no status after 300 s is reported ended by the call-status feed test.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**, full suite green.
- [ ] **Step 5: Presenter check** (see Global Constraints). Checkpoint.

---

### Task 6: Studio front desk flow and lookup Function **[presenter check]**

**Files:**
- Modify: `twilio/studio/build_flows.py` (new flow `lakeshore-front-desk`, `--apply` writes `STUDIO_FLOW_FRONTDESK_SID`)
- Create: `twilio/functions/functions/front-desk.protected.js`
- Modify: `backend/app/twilio/crm.py` (`GET /twilio/crm/front-desk?call_sid=&account=` with `X-Records-Key`)
- Test: `backend/tests/twilio/test_front_desk.py`, `twilio/functions/test/front-desk.test.js` (match existing Function test style)

**Interfaces:**
- Consumes: Task 5 redirect; existing CRM key and `lookup_account`.
- Produces:
  - Flow: Trigger (incoming call) -> Gather `account` (DTMF, `numDigits` 4, prompt "Please confirm your four digit account number on the keypad.") -> on no input repeat once, then Say goodbye -> Run Function `front-desk` -> Split on `{{widgets.front_desk.parsed.tier}}`: `vip` or `urgent` -> Say "This is Sam at the front desk. " + `{{widgets.front_desk.parsed.summary}}`; `standard` -> Say "This is Sam at the front desk. I can call you back at " + `callback`; any other -> Say "This is Sam at the front desk. Thanks for holding." -> end.
  - Backend: response `{tier: "vip"|"urgent"|"standard"|"unknown", summary: str, callback: str}`; emits `crm.lookup` and `frontdesk.answered` (or `frontdesk.callback`) linked to the visitor's call conversation; `urgent` when the handoff record is urgent.
  - The visitor clone's account number is the seeded Maria account number, returned by `/visitor/start` as `account_number` for the on-screen keypad hint.

- [ ] **Step 1: Failing tests:** backend returns `urgent` with the handoff summary for an urgent visitor handoff; `standard` with a callback slot otherwise; 401 without key; wrong account -> `unknown`; Function test: forwards key in header, never in URL, returns parsed JSON, maps fetch failure to `{tier:"unknown"}`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, deploy Functions with the Serverless Toolkit to the dev environment, `build_flows.py --apply`.
- [ ] **Step 4: Run, expect PASS.** One live capped visitor call (Task 1 tooling) through to the front desk; record SID, verify ended.
- [ ] **Step 5: Presenter check.** Checkpoint.

---

### Task 7: Event-to-component mapping (shared)

**Files:**
- Create: `web/lib/visitor-events.ts`
- Test: `web/scripts/test-visitor-events.mjs` (same compile-with-tsc pattern as `test-replay-state.mjs`); add `"test:visitor": "node scripts/test-visitor-events.mjs"` to `package.json`

**Interfaces:**
- Produces:
  - `type ComponentId = "relay" | "agent" | "model" | "tools" | "verify" | "handoff" | "studio" | "function" | "records" | "memory" | "conversations"`
  - `componentsFor(e: { type: string; component?: string }): ComponentId[]`
  - `type ZoneId = "relay" | "agent" | "verify" | "desk" | "library"`; `zoneFor(c: ComponentId): ZoneId | null` (relay->relay; agent, model, tools->agent; verify->verify; handoff, studio, function, records->desk; memory, conversations->library)

- [ ] **Step 1: Failing test** with a table: `voice.turn`->relay+agent; `llm.first_token`->model; `tool.called`->tools; `verify.simulated`->verify; `handoff.requested`->handoff; `studio.step`->studio; `crm.lookup`->function+records; `frontdesk.answered`->studio; `memory.recalled`->memory; `memory.saved`->memory; `chat.message`->conversations; unknown type -> `[]`.
- [ ] **Step 2: Run** `cd web && npm run test:visitor`, expect FAIL.
- [ ] **Step 3: Implement** (check the real event `type` strings in `backend/app/twilio/*.py` and `/twilio/live/events` output; the test table must use real names).
- [ ] **Step 4: Run, expect PASS.** Checkpoint.

---

### Task 8: Visitor shell, landing page and visitor id

**Files:**
- Create: `web/app/twilio/(visitor)/layout.tsx`, `web/app/twilio/(visitor)/page.tsx` (landing at `/twilio`), `web/app/twilio/(visitor)/theme.css` (Clinical light tokens as CSS variables, class prefix `cl-`, imported in the layout; global CSS per the Turbopack lesson, no CSS modules)
- Create: `web/lib/visitor-id.ts`
- Delete: `web/app/twilio/(console)/page.tsx` (Operations at `/twilio`, replaced)
- Test: `web/scripts/test-visitor-id.mjs` (add to `test:visitor`)

**Interfaces:**
- Produces: `getVisitorId(storage?: Storage | null): string` (32 lowercase hex chars, persisted under `lakeshore.visitor`, every storage access in try/catch, falls back to an in-memory id); layout header "Lakeshore Family Health" with "Synthetic demo" tag and "Built by Jon Gray"; `<meta name="robots" content="noindex">`.
- Landing copy (exact): heading "Lakeshore Family Health: an AI receptionist on Twilio". Sub: "A fictional clinic group with synthetic data, built by Jon Gray on a personal Twilio account." Card 1: "Explore the health app" / "Recommended first. Chat or talk with Ava and watch the architecture light up. About 5 minutes." -> `/twilio/app`. Card 2: "Play Lakeshore Town" / "A short game about how the AI receptionist is built. About 5 minutes." -> `/twilio/game`.

- [ ] **Step 1: Failing test:** id is stable across calls with a working storage; with a throwing storage it returns a valid id and does not throw; format matches `/^[a-f0-9]{32}$/`.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run, expect PASS.**
- [ ] **Step 5: Look at it.** `npm run build && npm start`, open `/twilio` in Chrome, screenshot `docs/screenshots/2026-11-DD-landing.jpg`. Checkpoint.

---

### Task 9: Remove old visitor pages, hide the presenter console **[presenter check]**

**Files:**
- Delete: `web/app/twilio/(console)/{brief,conversations,guide,interactive,quest,replay,whiteboard,[...missing]}`, `web/app/twilio/portal`, `web/app/twilio/dashboard`, and their now-unused modules (`pilot.ts`, `scenarios.ts`, `lens-content.ts`, `whiteboard-config.ts`, `web-client.ts` only if unused after Task 11; shared components only when nothing imports them, including `/bland`)
- Delete: `backend/app/twilio/quest.py` and its router include and tests
- Modify: `web/app/twilio/(console)/layout.tsx` (no nav links to removed pages; the console group now only hosts `/twilio/live`)
- Modify: `web/app/twilio/(console)/live/page.tsx` (renders "Presenter console is off" unless `/twilio/live/status` reports controls enabled; noindex)

**Interfaces:**
- Produces: `/twilio/live` unchanged in behavior for Jon, unlinked from every visitor page.

- [ ] **Step 1:** Delete, then `cd web && npm run build` (runs `check:isolation`): expect success with no missing-import errors. `npm run test:replay` still passes if replay remains in use by `/twilio/live`, else remove that script too.
- [ ] **Step 2:** `grep -rn "twilio/live" web/app/twilio/(visitor)` returns nothing.
- [ ] **Step 3: Presenter check**, plus open `/twilio/live` in Chrome and confirm the timeline loads. Checkpoint.

---

### Task 10: Spotlight tour engine (shared)

**Files:**
- Create: `web/components/tour/tour.ts` (pure state), `web/components/tour/Spotlight.tsx`, `web/components/tour/index.ts`
- Test: `web/scripts/test-tour.mjs` (add to `test:visitor`)

**Interfaces:**
- Produces:
  - `type TourStep = { id: string; target: string /* value of data-tour attribute */; title: string; body: string; hint?: string; advance: { event?: string[] /* event types */; click?: boolean; manual?: boolean } ; optional?: boolean }`
  - `type TourState = { index: number; done: string[]; skipped: boolean }`
  - `tourReducer(steps: TourStep[], s: TourState, a: { kind: "event"; type: string } | { kind: "click"; target: string } | { kind: "next" } | { kind: "skip" } | { kind: "restore"; state: TourState }): TourState`
  - `<Spotlight steps state onNext onSkip onHint />` dims the page except `[data-tour=<target>]`, places a bubble beside it ("Step N of M", title, body, Hint, Skip tour, Next when `manual` or `optional`), accent `#0f766e`, keyboard focus moves to the bubble, Escape skips.
  - Persistence key `lakeshore.tour` (try/catch).

- [ ] **Step 1: Failing tests:** event advances only the current step; an event for a later step marks it done so that step is skipped when reached (off-script case); `skip` ends the tour; `restore` resumes at the saved index; unknown target never throws.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run, expect PASS.** Checkpoint.

---

### Task 11: Health app page (`/twilio/app`)

**Files:**
- Create: `web/app/twilio/(visitor)/app/page.tsx`, `HealthApp.tsx`, `ChatPanel.tsx`, `VoicePanel.tsx`, `Keypad.tsx`, `StaffCard.tsx`, `ConfirmCard.tsx`, `VerifyPanel.tsx`, `steps.ts`, `diagram.ts` (Phase 2 diagram config: Caller browser, ConversationRelay, Agent Connect, Claude, Tools, Verify, Handoff, Front desk (Studio, Function, Records), Orchestrator and Memory, Conversations)
- Create: `web/lib/visitor-api.ts` (`start(visitorId)`, `events(visitorId, since)`, `handoff(visitorId)`, `status()`)

**Interfaces:**
- Consumes: Tasks 3, 5, 7, 8, 10.
- Produces: page with `data-tour` targets `chat`, `mode-switch`, `verify`, `confirm`, `staff`, `diagram`, `architecture-link`; Voice SDK loaded by dynamic import only when Voice is chosen; diagram lights `componentsFor` of new events (poll every 1.5 s).
- Steps (copy exact, `steps.ts`):
  1. `welcome`, target `chat`, manual: "Welcome" / "You are Maria Lopez, a synthetic patient. Ava is the clinic's AI receptionist."
  2. `reschedule`, target `chat`, advance on `tool.called`: "Ask Ava to move your Tuesday appointment" / "Type it in your own words. Watch the agent, the model and the calendar tool light up." Hint: "I need to move my Tuesday appointment."
  3. `verify`, target `verify`, advance on `verify.simulated`: "Proof it's you" / "Changes need proof it is you. Simulated here because this demo account does not text; in production this is Twilio Verify."
  4. `confirm`, target `confirm`, advance on `booking.confirmed`: "Pick a time" / "Choose one of the times Ava offers. Your confirmation appears here, not by text." Hint: "The first one works."
  5. `handoff`, target `staff`, advance on `handoff.requested`: "Ask a medical question" / "For example about your medication. Ava hands you to a person, with a summary." Hint: "Can I take ibuprofen with my blood pressure medicine?"
  6. `voice`, target `mode-switch`, optional, advance on `voice.turn`: "Try it by voice" / "Switch to Voice and talk to Ava. Your browser will ask for the microphone. On a call, a handoff reaches the front desk, which asks for your account number on the keypad."
  7. `memory`, target `chat`, advance on `memory.recalled` or the next `chat.message` reply: "Ask what your appointment is now" / "Ava answers from the conversation she remembers."
  8. `architecture`, target `architecture-link`, click: "See the whole build" / "Every part you just used, and the classic keypad path beside it."
- Mic denied or unavailable: VoicePanel shows "Voice needs a microphone. You can continue in chat." and the tour's step 6 shows Next.
- Front desk during a voice call: Keypad appears when `studio.step` for the Gather arrives, sends digits with `call.sendDigits`, shows the hint "Your account number is <account_number>."
- Resting: if `status().resting`, show "The live demo is resting. Here is a recorded run." with the existing replay of `public/replays/twilio/live-capture`.

- [ ] **Step 1:** Implement components. Run `npm run build`, `npm run lint`, `npm run test:visitor`: all pass.
- [ ] **Step 2: Live check in Chrome** (backend and tunnel up via `scripts/dev.sh`): run the tour in chat end to end as a new visitor; screenshot each of steps 2, 3, 5 and 8 to `docs/screenshots/`. Open a second browser profile as visitor B at the same time and confirm B's diagram does not light from A's messages.
- [ ] **Step 3: Voice check:** one capped voice call in Chrome through handoff and keypad to "This is Sam at the front desk"; verify `end_time`. Deny mic in a fresh profile and confirm the fallback message. Checkpoint.

---

### Task 12: Master architecture page (`/twilio/architecture`)

**Files:**
- Create: `web/app/twilio/(visitor)/architecture/page.tsx`, `Architecture.tsx`, `cards.ts`, `diagram.ts`

**Interfaces:**
- Consumes: diagram component, Task 10 Spotlight (one final step).
- Produces: one diagram with zones "Phase 2: AI receptionist" (ConversationRelay, Agent Connect, model, tools, Verify, Orchestrator, Memory, Conversations) and "Phase 1: classic building blocks" (Studio, Function, Records, TwiML Say/Gather/Redirect, signature check, fallback Function, status callbacks); clicking a node opens its card `{what, why, number?, tradeoff, evidence?}`; "Which path when" panel from `CIO-RECOMMENDATION.md` (keypad router about 2 cents per call; AI path about 29 cents for 2.5 minutes before model tokens, 60 percent ConversationRelay; median first word 2.1 s with tools, 0.6 s without); Verify card links the real test call `CA87ad2233` as evidence; fallback card says it is explained, not demonstrated.
- Final bubble (exact): "Ready to learn how it works? Play Lakeshore Town." button -> `/twilio/game`.

- [ ] **Step 1:** Implement. Every number in `cards.ts` cites `RESULTS.md` or a doc URL in a comment.
- [ ] **Step 2:** Build, lint, Chrome screenshot `docs/screenshots/2026-11-DD-architecture.jpg`, click three cards. Checkpoint.

---

### Task 13: Game foundation (`/twilio/game`)

**Files:**
- Modify: `web/package.json` (`phaser` 3.90.0 exact)
- Create: `web/public/game/` (Kenney Tiny Town tiles and characters, CC0, with `LICENSE-kenney.txt`), `web/app/twilio/(visitor)/game/page.tsx`, `GameCanvas.tsx` (client only, dynamic import of Phaser), `scenes/Town.ts`, `map.ts` (tile layout in code or Tiled JSON), `Hud.tsx`, `Dialogue.tsx`, `progress.ts`, `game.css` (warm palette, prefix `lt-`)
- Test: `web/scripts/test-game-progress.mjs` (add to `test:visitor`)

**Interfaces:**
- Produces:
  - `type GameState = { zone: number /* 0..5, 5 = all cleared */; answered: Record<string, boolean>; badges: string[]; extras: string[]; finale: "locked" | "ready" | "calling" | "done" }`
  - `answer(state, zoneId: ZoneId, questionId: string, correct: boolean): GameState` (zone opens when all its main questions are correct; wrong answers change nothing)
  - `progressLabel(state): string` ("Zone N of 5", "All zones open")
  - `milestone(state): "halfway" | "recap" | null` ("halfway" right after zone 3 opens, "recap" when zone 5 opens)
  - Persistence key `lakeshore.game` (try/catch).
  - Town: lakeside path, five labelled buildings (Relay Tower, Agent House, Verify Gate, Front Desk, Memory Library) in order, a gate between each, the phone box visible at the end from the start, optional Studio Workshop side building. Arrow keys and WASD, tap-to-walk on touch, `E` or tap to talk. HUD always shows the objective "Get Maria's appointment moved, then call Ava at the phone box." and `progressLabel`.

- [ ] **Step 1: Failing tests:** wrong answer never advances; zone opens only after all its main questions; extras never change `zone`; halfway fires once after zone 3; restore from saved state.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run, expect PASS.**
- [ ] **Step 5:** Chrome: walk the whole path with placeholder dialogue at desktop and phone widths; screenshot `docs/screenshots/2026-11-DD-town.jpg`. Checkpoint.

---

### Task 14: Game content: characters, questions, encouragement

**Files:**
- Create: `web/app/twilio/(visitor)/game/content.ts`
- Test: extend `web/scripts/test-game-progress.mjs`

**Interfaces:**
- Produces: `ZONES: { id: ZoneId; building: string; character: string; intro: string[]; questions: Question[]; unlockLine: string; badge: string }[]`, `EXTRAS: Extra[]`, `Question = { id: string; prompt: string; choices: string[]; correct: number; hint: string; explain: string }`.
- Coverage (spec table): Relay Tower: ConversationRelay STT, TTS, barge-in; why not rebuild STT on raw Media Streams (8 kHz mu-law). Agent House: `on_message_ready`, model behind an adapter, tools. Verify Gate: Verify vs custom OTP (fraud and SMS pumping, channel fallback, pricing). Front Desk (Sam): handoff with context (`handoffData`, summary, Flex or third-party desk). Memory Library: Conversations model, Orchestrator, Memory across sessions and channels. Extra: Studio Workshop (ConversationRelay widget, type `run-conversation-relay`).
- Main path: 2 questions per zone (about 5 minutes); extras add 1 deeper question per zone plus Studio Workshop (about 10 minutes).
- Each fact is checked against the matching `docs/prep/*.md` file and current Twilio docs; nothing marked UNVERIFIED there is used as a correct answer.
- These questions are not the questions in `docs/prep/QUIZ.md` (Jon's study list stays unanswered).

- [ ] **Step 1: Failing tests:** every zone has exactly 2 main questions; every question has 3 or 4 choices, a valid `correct` index, a non-empty hint and explanation; no string contains an em dash or the banned words; no string contains "TwilioQuest" except the credit.
- [ ] **Step 2: Run, expect FAIL. Step 3: Write content. Step 4: Run, expect PASS.**
- [ ] **Step 5:** Play the main path in Chrome and time it; target under 6 minutes. Checkpoint.

---

### Task 15: Game finale: the phone box call

**Files:**
- Create: `web/app/twilio/(visitor)/game/Finale.tsx`, `FinalePrompts.ts`
- Modify: `scenes/Town.ts` (building glow API), `Hud.tsx`

**Interfaces:**
- Consumes: Tasks 3, 5, 6, 7, 11 (`Keypad`, voice connect helper), 13.
- Produces: `town.light(zone: ZoneId)`; at the phone box: recap card (one line per zone), "Call Ava" button, live call with prompts in order (exact): "Ask Ava to move your appointment." / "Ava checks it's you (simulated)." / "Pick a time." / "Now ask her a medical question." / "Enter your account number for the front desk." Prompts advance on the same events as the tour; buildings light via `zoneFor(componentsFor(event))`; on call end the completion screen shows badges, lit buildings, "Inspired by TwilioQuest. Town tiles by Kenney (kenney.nl), CC0.", and links to `/twilio/architecture` and `/twilio`.
- No mic: "The finale is a voice call. Without a microphone, watch a recorded call instead." plays the recorded capture with the same lights.
- Tab closed mid-call: on next load, `finale` "calling" with no live call resets to "ready".

- [ ] **Step 1: Failing test** (progress module): `calling` without an active call restores to `ready`.
- [ ] **Step 2: Implement; tests pass; build and lint pass.**
- [ ] **Step 3: Live check:** one capped call in Chrome from the phone box through to the front desk; screenshot the lit town to `docs/screenshots/`; verify `end_time`. Checkpoint.

---

### Task 16: Limits and resting mode

**Files:**
- Modify: `backend/app/services/demo_state.py` (daily ceiling), `backend/app/twilio/visitor.py` (`status`), `backend/app/twilio/web.py` token mint refuses when resting
- Test: `backend/tests/twilio/test_visitor_limits.py`

**Interfaces:**
- Produces: `VISITOR_DAILY_CEILING` (env, default 2000 chat turns plus calls per UTC day); per visitor: 30 chat turns per session (existing cap), 3 calls per hour; when tripped, `/visitor/status` -> `{resting: true}`, token mint returns 429 `{"error":"resting"}`, chat webhook posts "The live demo is resting. Here is a recorded run." once.

- [ ] **Step 1: Failing tests** for ceiling trip, per-visitor call cap, reset at UTC midnight.
- [ ] **Step 2: Implement; PASS; full suite green.** Checkpoint.

---

### Task 17: Rules and docs

**Files:**
- Modify: `CLAUDE.md` (Purpose: `/twilio` allows live chat with Ava and live browser calls on Jon's account, no texting; `/bland` unchanged), `README.md` (visitor flow, how to run, credits), `DEMO-RUNBOOK.md` (presenter console still at `/twilio/live`, unlinked; visitor flow is the hiring manager's path), `docs/prep/PRESENTATION-GUIDE.md` (Quest section replaced by Lakeshore Town)

- [ ] **Step 1:** Edit. Grep the changed docs for em dashes and banned words: none. Checkpoint.

---

### Task 18: End-to-end verification and cleanup **[presenter check]**

- [ ] **Step 1:** `scripts/dev.sh`, preflight 16/16, `pytest -q` green, `npm run build && npm run lint && npm run test:visitor && npm run test:replay` green.
- [ ] **Step 2:** As a fresh visitor in Chrome: landing -> health app tour (chat) -> architecture -> game main path -> finale call. Record a GIF `visitor_walkthrough.gif`; screenshots per page to `docs/screenshots/`.
- [ ] **Step 3:** Two simultaneous visitors (two Chrome profiles): no cross-talk in chat, diagram or town.
- [ ] **Step 4:** Presenter check, including one presenter AI handoff call that rings `client:front_desk`.
- [ ] **Step 5:** List every call SID placed today; all have `end_time`; none active.
- [ ] **Step 6:** Write `RESULTS.md` section "Visitor revamp, 2026-11-DD" with evidence; stop all processes started (`scripts/dev.sh --stop`), close Chrome tabs opened.
