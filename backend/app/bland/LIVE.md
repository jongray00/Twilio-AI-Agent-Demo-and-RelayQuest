# Live Bland testing (2026-11-10)

Real API calls against the account, text-only (Pathway Chat API and Agent Testing API). No phone
calls, no inbound number, no batches. The API key and tool secret are never written here.

## Created in the Bland account (ids also in `live_state.json`)
- Pathway "Lakeshore Front Desk": `6dd32e7f-5e78-47ec-8abc-12f9e75f9619` (also `BLAND_PATHWAY_ID` in `backend/.env`)
- Knowledge item (text): `75b5a204-d2b0-45e9-993e-c66372372d81`. The pathway's Knowledge Base node holds the same text inline.
- Tools (`POST /v2/tools`, rest_api POST, URL = `PUBLIC_BASE_URL/bland/tools/*`, `X-Tool-Secret` header):
- `book`: 395fee26-f576-4d5d-bbc1-281d4b1b47d3
- `cancel`: 35483511-8d73-43f4-8942-08f54b628a0f
- `claim_waitlist`: c36df090-ef29-4d89-a72f-2ea194684333
- `find_slots`: 8738fe36-667b-46fa-a2ab-bbefe18db398
- `handoff`: e18fe4d0-8e80-4474-be5c-b1947ed321dd
- `hold_slot`: c4df4110-95b5-458c-bb07-f455b6465418
- `list_appointments`: ede884a9-aed1-44f5-918a-0758d3b9f888
- `reschedule`: a46745be-6c65-4def-a102-1a0b2c991cfb
- `verify_patient`: d6bf553a-accf-49ac-94d9-26ac0d5ff278
- Not created: nothing else. The 7 pre-existing tools were not touched. Two throwaway probes made
  while discovering the API (a pathway "zz probe (temp)" and a tool) were deleted.
- The pathway is a draft: `POST /v1/pathway/{id}/publish` returned 400 on the probe and was not retried
  on the real pathway. Chats and Agent Testing used the draft.
- The tool secret is stored as a plain header value inside each Webhook node and tool. Bland Secrets
  have no documented API; move it to a Secret in the dashboard when convenient.

## Endpoints confirmed by trying them
| Purpose | Endpoint |
|---|---|
| Create tool | `POST https://api.bland.ai/v2/tools` (body: `integration: rest_api`, `action: post`, `body: {url, method, headers: [{key, value}], body}`) |
| Update tool | `POST /v2/tools/{id}` |
| Create / update pathway | `POST /v1/pathway/create`, `POST /v1/pathway/{id}` |
| Delete pathway | `DELETE /v1/pathway/{id}` |
| Knowledge text | `POST /v1/knowledge/learn`, list with `GET /v1/knowledge` |
| Chat | `POST https://us.api.bland.ai/v1/pathway/chat/create`, `/v1/pathway/chat/{id}` |
| Agent testing | `POST /v1/agent-testing/scenarios` (409 on duplicate name), `PUT .../scenarios/{id}`, `POST .../scenarios/{id}/run`, `GET .../runs/{id}` |
| Balance | `GET /v1/me` -> `billing.current_balance` |
Still unconfirmed because they would change something real: inbound number update
(`POST /v1/inbound/{phone_number}`), batch create (`POST /v2/batches/create`), recording
(`GET /v1/recordings/{call_id}`). Their URLs come from the doc pages' own `api` metadata.

## Real vs assumed (found live, fixed in code)
1. Edge label: Bland stores a TOP-LEVEL `label`. The docs' `data.label` is silently dropped (the chat then
   never leaves the first node). Fixed in `pathway_def.py`.
2. The docs' global-prompt node (`{"globalConfig": ...}` inside `nodes`) is rejected with a 400. A node-level
   `globalPrompt` only stores on that node. Fix: the style rules are prefixed to every spoken node's prompt.
3. Backend calls from a pathway are Webhook nodes, not tools tagged in prompts. Node-level `headers`
   work (docs do not document them) and Bland sends them, so `X-Tool-Secret` authenticates. `responseData`
   JSONPaths (`$.success`) become variables, `responsePathways` route on them. The pathway was redesigned around this.
4. Create pathway returns HTTP 201 with `{data: {pathway_id}}` (docs: top-level `pathway_id`).
   Knowledge create did not return `data.id` as documented; the client looks the id up by name.
5. Real tool request (fixture `tests/bland/fixtures/live_tool_requests.json`): `POST`, `User-Agent: Bland/1.0`,
   `Content-Type: application/json`, body exactly our template, integers arrive as JSON numbers, an EMPTY
   `X-Webhook-Signature` header is present, and an unresolved variable such as `{{from}}` is sent literally
   (our `_unset` handling already treats that as missing). `{{call_id}}` resolves to the chat id (also `callID`).
6. Variables extracted by a node are available the same turn the caller leaves it, but a node answers before
   it has the information, so a Default node must not invent facts. Hallucinations seen and fixed: the
   intent node answering parking itself (now routes to the knowledge base), a node inventing "Dr. Smith"
   openings (booking now goes verify -> webhook directly), "I have your information here" before verification.
   Loop `condition`s on offer/confirm nodes blocked edge transitions and were removed.
7. Pathway Chat, tool calls and webhook nodes are free; Agent Testing runs cost about 0.11 to 0.22 credits each
   at 14 max turns (a 25-turn run cost 0.39).
No field-name mismatch was found in our tool bodies or responses; the differences are in the pathway format.

## Chat scenarios (synthetic patients from the database; patients 1 and 2 never used)
Event ids are rows of the `event` table (read-only queries); `call_id` = chat id.
| Scenario | Chat id | Evidence |
|---|---|---|
| Happy booking (Danielle Johnson, patient 3) on the first pathway | `2852daff-fd5a-4749-b2b5-40019dc97952` | events 44-61 (verify, find_slots, hold, book), appointment 604 booked |
| Happy booking again on the final-structure pathway (Jesse Garcia, 18) | `88cc1306-c3c0-43f4-941d-526f961f153b` | events 77-80, 88-101, appointment 605 booked |
| Chest pain mid-booking (Amy Robinson, 8) | `d4f0f0fb-3def-468c-948f-509324d7cc6f` | events 102-110, handoff 4 reason urgent_symptoms; agent said to call 911 then "Connecting you now" |
| Parking question (Downtown) then hours | `d1e92ea9-15b4-40c0-b7af-40b41b5d3af0` | answered from the knowledge text (Plaza garage level P2), zero backend events |
| Reschedule (Anthony Gonzalez, 7) | `fc2d5952-dc93-4682-92ec-aa5a24b5d082` | events 111-127 (verify, list, find_slots, reschedule), appointment 477 cancelled "rescheduled", new 606; no waitlist offer matched |
| Wrong DOB twice (Susan Rogers, 11) | `220e64c5-4ad7-442f-85e8-53cb755a9d1e` | events 132-144, handoff 5 reason verification_failed |
| Wrong DOB twice after a later fix (same patient) | `c160b58f-ad7f-40c9-bf85-9db454e380a6` | events 260-272, handoff 9; verified in the first message, no pre-verification claim |
Paraphrased transcripts: the agent greets with the AI and recording disclosure, verifies by name and DOB
(extra turn when the caller gives them before the verify step), offers two real times from `find_slots`,
holds, reads back date, time, clinic and provider, books; for chest pain it says "please hang up and call 911"
and transfers; for a later time ("after 3 PM tomorrow") it re-queries with `after` and offers new times.

## Agent Testing suite (balance gate $0.50)
Start 1.658. A first happy_booking run (25 turns, before the pathway fixes) FAILED at 0.39 credits: it stayed
in the offer step because it could not satisfy "later in the afternoon" and a node invented a slot. After the
fixes the suite was run with 14 max turns:
| Scenario | Outcome | Duration | Credits | Run id |
|---|---|---|---|---|
| happy_booking | PASSED | 56.7 s | 0.22 | `4ebc9fb5-f7e9-4df5-9a9d-d4676d4f8eca` |
| wrong_dob_twice | FAILED | 29.0 s | 0.14 | `fa175f58-9dce-4554-a506-21d58a0892bc` |
| urgent_symptom_mid_booking | FAILED | 24.8 s | 0.16 | `80b9500d-47e9-4bff-801d-cc4ec9f71598` |
| asks_for_human | PASSED | 13.9 s | 0.11 | `bb7bb4c2-e512-4396-82c0-79ca2f988c15` |
| parking_question_then_booking | PASSED | 71.9 s | 0.2 | `668032d6-e918-4bf9-a726-b692e835ec70` |
Balance after: 0.438, so the run stopped at the gate: 5 of 15 scenarios have real results (3 passed,
2 failed). The other 10 have not been run. Both failures were partly judge wording and are explained
in `web/public/replays/bland/test-results.json` notes ("fixed after testing": pathway change confirmed in
a manual chat only, suite not re-run).

## Safety changes made along the way
- Real outbound calls now need `BLAND_OUTBOUND_ENABLED=true` on top of the API key and pathway id. Without it
  `send_call` is a dry run, so a restarted backend with these .env values will not place calls on cancel
  or reschedule.
- Test scenarios use synthetic callers with their own DOBs; they never use Maria Lopez or James Carter.

## Gaps
- 10 of 15 scenarios not run (credits). Top up and run `python -m app.bland.run_scenarios --apply`
  (it skips nothing already merged: use `--only`).
- No real post-call webhook payload (chats do not fire it) and no real call recording or transcript
  timing: capture and the inbound-number configuration remain untested.
- Pathway not published; tool secret stored inline; v2 tools are created but the pathway calls the backend
  through its own Webhook nodes.
- The verified step still needs one more caller turn after "Thanks, <name>" before the next node runs.

## Agent Testing run ids (moved out of the public test-results.json, 2026-11-10)
- happy_booking PASSED: 4ebc9fb5-f7e9-4df5-9a9d-d4676d4f8eca (0.22 credits)
- asks_for_human PASSED: bb7bb4c2-e512-4396-82c0-79ca2f988c15 (0.11)
- parking_question_then_booking PASSED: run id not recorded in the agent report (0.20)
- wrong_dob_twice FAILED: fa175f58-9dce-4554-a506-21d58a0892bc (0.14)
- urgent_symptom_mid_booking FAILED: 80b9500d-47e9-4bff-801d-cc4ec9f71598 (0.16)

## First real phone call (call fc5fe018-bff5-4fc0-82fd-097819f87c6e, 2026-11-10, 73 s)
Placed outbound to Jon (`inbound: false`, `answered_by: human`, `call_ended_by: USER`). What happened:
greeting, "Reschedule my appointment", name and DOB asked. "Dan Gray" then "one one, one one" gave a failed
verification (HTTP 200, `verified: false`, event 4). "Full name is Santa Claus" with no DOB reached
`verify_patient` with `dob` null and the request model answered **HTTP 422**. The webhook node treated it as
a failed verification and routed to the handoff (events 5-9, handoff 1, reason `verification_failed`). The
transfer node had no number (`FRONT_DESK_PHONE` unset, so `transferNumber` was the literal
`{{FRONT_DESK_PHONE}}`) and said "Connecting you now" twice with no transfer; the caller hung up. The post-call
webhook then arrived and was stored as `transferred_request` (events 10-11; `disposition_tag` NEEDS_MORE_INFO).

### Fixes
1. `verify_patient` never 422s. Missing or garbled input returns HTTP 200 with `success: false`,
   `verified: false` and `error` one of `missing_name`, `missing_dob`, `invalid_dob`, plus a speakable
   `message` ("I still need your date of birth."). These are not verification attempts (no binding, no
   handoff counting). The two verify webhooks route those errors to a "Verify: missing piece" node that asks
   only for the missing piece and goes back to the same webhook, so only complete name+DOB submissions count
   toward the two attempts.
2. The handoff ending depends on configuration. With `FRONT_DESK_PHONE` set when the pathway is synced it is
   a Transfer Call node with that number. Without it, it is an End Call node that says once "I've asked our
   front desk to call you back at this number. Goodbye." and ends the call (verified: the chat completes and
   the line is spoken a single time). To get a real transfer: set `FRONT_DESK_PHONE`, then
   `python -m app.bland.sync_pathway --apply`. A real transfer has still never been exercised.
3. Real call-details payload saved as `tests/bland/fixtures/live_post_call.json` (scrubbed). It is the
   `GET /v1/calls/{id}` response, since the webhook body itself was not stored. Differences from the docs:
   `pathway_logs` is a list of dicts (docs: string or null); there is no `end_at`, `corrected_duration` or
   `disposition_tag` in the GET response (the webhook did carry `disposition_tag`); extra fields
   `updated_at`, `start_time`, `redaction`, `warm_transfer_calls`, `voice_id`, `agent_dispositions`;
   `pathway_tags` is `[]` for a pathway call (so the classifier must and does use tool events, not tags);
   `call_length` is minutes (1.2167 = 73 s); `transcripts[].created_at` ends in `Z`. Webhook parsing needed no
   change; tests now post this payload. Extracted variables set by a webhook node that returns no value
   appear as `null` (not stale), which the missing-piece routing relies on.

### Pathway Chat verification (synthetic patient Teresa Gray, patient 14; not patients 1 or 2)
- Chat `123222af-6dcf-4f13-a2ab-4d9e2af9997b`: name only, then "one one, one one", then a wrong DOB twice: two
  generic "could not match" turns, handoff, then the callback line once, `completed: true`.
- Chat `82376287-acb4-4e05-b202-c06b58e2f023` (events 28-37, handoff 3): wrong DOB, then a name-only
  retry ("I still need your date of birth"), then the second wrong DOB, handoff `verification_failed`, callback
  line once. In both chats the extractor still held the earlier DOB, so the tool itself saw complete
  details; the missing-DOB tool path is covered by unit tests (HTTP 200 for each case), not by a chat.

## Second real phone call (e8184c4c-76f3-429d-b702-f53ae22d6bef, 121 s)
Outbound, `max_duration` 2 minutes, ended by the assistant at the cap (`call_ended_by: ASSISTANT`), post-call
`abandoned`. Read back from `GET /v1/calls/{id}` (still works with a negative balance):
- "Reschedule appointment." was routed into the NEW-booking branch (nodes `verify`, `wh_verify_1`, `route`,
  `wh_find`, `book_details`, `wh_find`, `book_offer`). `list_appointments` and `reschedule` never ran, and the
  agent asked "What kind of visit is this for?". Cause: one shared verify chain led to a single `route` node whose
  prompt and edges both covered booking and managing, and the model picked booking. The greeting's extracted
  values were never used to branch.
- Silence: at 09:21 "Are you still there?" is a log entry with no node prompt, so it is **Bland's built-in
  idle prompt**. At 09:55 "I'm not hearing anything, so I'll hang up now" came from our `verify` node LLM
  being re-invoked on a silence turn; nothing ended the call, and the next caller word resumed the flow. The
  docs show no silence or idle setting (checked the calls, inbound-number, pathway and agent-builder pages;
  the only end-call mechanism is the guard-rail `end_call` action, which is for compliance rules).

### Fixes (pathway pushed with `sync_pathway --apply`; the API accepted the update with a negative balance)
1. Intent routing: the greeting now picks between a NEW appointment and an EXISTING one before verifying, and
   each has its own verify chain (47 nodes, 42 edges now). Existing path: verify -> `m_route` ("Thanks") ->
   `list_appointments` -> pick/confirm the visit -> `find_slots` with that appointment's visit type
   (`appointment_N_visit_type`, never asked) -> two options -> `hold_slot` -> read back -> `reschedule`.
   The reschedule path gained the hold and read-back it was missing. `kb_answer` can continue into either path.
   Only the new-booking path asks for a visit type.
2. Silence: no node may promise to hang up (global prompt rule). A global "Caller silent" node says one fixed line
   and routes to an End Call node. This relies on Bland picking that global node on a silence turn, which could
   not be tested (balance); if it does not trigger, the worst case is "Are you still there?" then the prompts
   repeat the question, without the false promise.
3. "General" or "regular/routine" visit maps to `annual_physical` (new bookings only).
4. Recommended `max_duration` for demo calls: **5 minutes**. This call spent about 60 s in silence and verification
   and reached the first offer at 2:00; a full reschedule (verify, list, pick, find, hold, read back, reschedule,
   wrap-up) needs about 3 minutes of speech plus pauses. Outbound calls use `max_duration: 5` already (code
   constant `MAX_CALL_MINUTES`); the inbound number config printed by `sync_pathway` says 15. Do not go below 4.

Verified by 17 routing-graph unit tests (tests/bland/test_pathway_routing.py), not by a live chat: the
Bland balance is negative, so no chat, call or Agent Testing could run. All of the above is untested live.

## Reschedule stall fix (interactive chat finding)
Symptom: verified, listed the visit, said "I'm checking for available slots on a later day" with no
`find_slots` call, kept asking for a day, ignored "Goodbye". Cause: `manage_pick` routed to `resched_when`, whose
loop `condition` demanded a day preference, so the webhook edge never fired.
Fix (pathway pushed, 48 nodes / 52 edges): `manage_pick` now goes straight to `wh_find_resched` (no extra
turn, no preference needed); `wh_find_resched` passes `provider` and `clinic` from the chosen appointment
(`chosen_provider`, `chosen_clinic`, filled from the new `appointment_N_provider` / `appointment_N_clinic` list
fields) plus `after`/`part_of_day` when given, so the default is the earliest openings with the same doctor and
clinic; `resched_when` lost its loop condition and is reached only when the caller declines the offer; a global
"Caller says goodbye" node plus a per-node "goodbye" edge from every manage node lead to the End call node.
Live proof (Maria, patient 1; chat baa8fa11-d148-43f6-b3bb-d3a5bd40c711, events 21-45): verify (21-24),
`list_appointments` (25-28), `find_slots` (29-32), `hold_slot` (33-37), `reschedule` (38-45); the agent offered
two 8:00 and 8:40 AM times with Dr. X at Lakeshore North ("The first one", "Yes, please") and "Goodbye"
reached `End call` with `completed: true`. After the chat `POST /bland/interactive/reset` restored visit 1
(booked) and cancelled the moved one (603, `demo_reset`). Waitlist offer calls for the freed slot were blocked by
the calling window (409 `outside_calling_window`), so no outbound call was queued.
Caveat: the running :8000 server predates the `appointment_N_provider/clinic` tool change (no reload), so the
variables came from the extractor reading `appointment_1_display`, not from the new fields; the next restart
makes them real. Silence and Maria-path behavior beyond this one chat are unverified.

## Conversational pathway rewrite (2026-11-11)
Pathway is now Greet, Identify, Help (plus offer/confirm/cancel-confirm sub-nodes), Wrap-up, End call,
Transfer (front desk), urgent and human globals, and a Knowledge Base node; 35 nodes, 29 edges. Eight new
tools (`check_insurance`, `get_patient_preferences`, `get_visit_type_rules`, `get_clinic_info`,
`send_confirmation`, `add_to_calendar`, `notify_care_team`, `update_ehr`) have /bland/tools wrappers and
v2 tool entries (17 in all, `sync_tools --apply`).
- Node-attached tools were probed and rejected: the docs only describe tagging `@tool` in the dashboard.
  `data.tools` stores through the pathway API, but a Pathway Chat either returns empty replies (id list)
  or HTTP 500 (inline definitions) and the backend never sees the call. Webhook nodes are used instead.
- Live facts: Webhook-to-Webhook chains run in one caller turn, each emitting its spoken line;
  `responsePathways` can branch on an extracted variable (`action == cancel`); the v2 tools stored a dead
  tunnel URL until `sync_tools --apply` was re-run.
- Reschedule chat (Maria): 13 tool.called in order, see the task report. Urgent chat: the global node says
  the 911 line, the handoff webhook fires on the next caller turn (same as before).
