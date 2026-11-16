# Lakeshore demo app: build ledger
Updated: 2026-11-10 (build complete; live testing partial, see Live testing)

## Goal
Build everything in /Users/jonny/Downloads/lakeshore-demo-app-kit.md (Parts A5, B1-B3, C1-C5, D1-D6, E)
inside this folder, on top of the finished Kit 0 backend in backend/. "Done" means: every part's code
exists, backend `pytest -q` passes, `web` builds with the isolation check, `/`, `/twilio`, `/bland`,
every replay route and both dashboards render (screenshots in docs/screenshots/), and everything that
needs credentials, real phones, deploys or git is listed under "Blocked on Jon".

## Shape
2 disjoint files, in waves. No git repo (git is Jon-only), so no worktrees; units own disjoint
directories and dependency installs happen only in wave-1 units.

- Wave 1: U1 backend A5 | U4 web scaffold B1
- Wave 2: U2 twilio backend C1-C4 | U3 bland backend D1-D5 | U5 shared web components B2+B3+charts
- Wave 3: U6 /twilio web C5 + dashboard + PRESENTING-twilio.md | U7 /bland web D6 + dashboard + PRESENTING-bland.md
- Wave 4: U8 polish, isolation audit, root docs (E2, E3); then visual check in Chrome by orchestrator

## Units
- [x] U1 backend A5 — PASS WITH GAPS (verifier 2026-11-10; gap: live API acceptance of output_config effort needs a key) — (llm adapter, router stubs, core waitlist claim, deps, Makefile, root README) — owns: backend/app/llm/**, backend/app/twilio/__init__.py + router.py (stubs), backend/app/bland/__init__.py + router.py (stubs), backend/app/main.py, backend/app/services/waitlist.py, backend/app/routers/tools.py, backend/pyproject.toml, backend/.env.example, backend/tests/test_waitlist_claim.py, backend/tests/test_llm_adapter.py, Makefile, README.md
- [x] U4 web scaffold B1 — PASS WITH GAPS (verifier 2026-11-10; gaps carried to U8: isolation check ignores file names and non-code files like .svg; visual check deferred to final Chrome pass) — — owns: web/** (except components/diagram, replay, charts and app/twilio/**, app/bland/** beyond placeholders)
- [x] U2 twilio backend C1-C4 — PASS WITH GAPS after fix round 1 (verifier 2026-11-10; 131 tests; cross-patient leak fixed; gaps need Twilio account) — backend C1-C4 — owns: backend/app/twilio/**, backend/tests/twilio/**, web/public/replays/twilio/**
- [x] U3 bland backend D1-D5 — PASS WITH GAPS after fix round 1 (verifier 2026-11-10; 127 tests; gaps need a Bland account) — backend D1-D5 — owns: backend/app/bland/**, backend/tests/bland/**, web/public/replays/bland/**
- [x] U5 shared web components — PASS WITH GAPS (verifier 2026-11-10; audio clock untested, no sample mp3; charts verified only via dashboards later; carried to U8: lib/replay.ts stepForEvent maps waitlist.offered to 'finding', status card regresses; diagram needs inner swipe at 390px) — owns: web/components/{diagram,replay,charts}/**, web/public/replays/_sample/**, web/app/preview/**, web/package.json (deps)
- [x] U6 /twilio web — PASS WITH GAPS (web verifier round 3) — built; verify after U2 fix regenerates replays — — owns: web/app/twilio/**, PRESENTING-twilio.md
- [x] U7 /bland web — PASS WITH GAPS (web verifier round 3) — built; web verify after U8 — — owns: web/app/bland/**, PRESENTING-bland.md
- [x] U8 polish + audit — PASS WITH GAPS (web verifier round 3; proxy.ts 404 behavior unverified on a deployed host) + audit — owns: web/app/{layout,not-found,icon,page}.*, web/scripts/**, docs/**

## U8 backlog (from verifiers + orchestrator visual check)
- components/charts: axis/label font scales with chart width (huge on full-width charts, tiny in half-width); use fixed pixel text.
- Replay route pages show the title twice (page h1 + player title).
- lib/replay.ts: schedule row label stays the old patient after a slot changes hands; use payload.patient_label when present, "Open" on cancel/reopen. stepForEvent maps waitlist.offered to "finding".
- Isolation check: also scan file names and non-code files (.svg etc.).
- Diagram at 390px needs inner swipe; check mobile layouts across all pages.
- Dev-only Next "N" badge overlaps play button in screenshots (dev only).

## Rulings
- Replay format (shared contract, see "Replay contract" below) is fixed by the orchestrator so
  backend capture, simulation and the web player agree.
- No vendor credentials exist on this machine. Vendor code is written from current vendor docs;
  fixtures built from doc examples are labeled `"_source": "docs example, not captured live"`.
  Cost if wrong: field-name fixes once Jon captures a real payload.
- Replays on the site come from scripted simulations that drive the real backend handlers with
  vendor I/O mocked. meta.json carries `"simulated": true` and the player shows a visible
  "Simulated run" label until a real capture replaces it. Presenting simulated runs as real runs
  in an interview would be misleading, so the label stays until real captures exist.
- /bland/tests shows an empty state until real Bland scenario results exist; no invented results.
- app/llm, app/twilio, app/bland may name vendors (root CLAUDE.md puts vendor code there).
  Core (app/services, app/routers, app/models, web/components, web/lib) stays vendor-neutral.
- Kit 0 fix carried forward: env var is DEMO_PATIENT_PHONE (kit typo DEMPATIENT_PHONE).

- Synthetic DOB spoken in call-me-continuity transcript is kept: it shows the verify step and the patient is fictional. Real captures must be reviewed before publishing.
- Confirm (C) stays inside app/twilio via run_tool + idempotent until a core confirm tool exists.

## Replay contract
Folder: web/public/replays/<route>/<scenario>/
- meta.json: {scenario, title, story, metric, talking_points: [3 strings], simulated: bool,
  duration_ms, schedule_title?}
- events.json: [{t_ms, type, component, label, payload}] (t_ms from 0)
- messages.json (optional): [{t_ms, direction: "outbound"|"inbound", from_label, body}]
- transcript.json (optional): [{t_ms, end_ms, speaker: "patient"|"agent"|"staff", text}]
- schedule.json (optional): {title, rows: [{slot_id, time, provider, label, status}]},
  status in open|held|booked|offered|cancelled; the player updates rows from events by payload.slot_id
  (slot.held, appointment.booked, appointment.cancelled, appointment.rescheduled old_slot_id/slot_id,
  waitlist.offered, waitlist.claimed)
- audio.mp3 (optional)
Phone numbers scrubbed to (555) 01x-xxxx in every file.

## Blocked on Jon
- Anthropic key: one live stream_chat + complete_json call to confirm `output_config.effort` is accepted on claude-haiku-5-5 (else delete that line in backend/app/llm/adapter.py).
- Bland: set BLAND_API_KEY, BLAND_TOOL_SECRET, BLAND_WEBHOOK_SECRET (optional), BLAND_PATHWAY_ID, BLAND_INBOUND_NUMBER; build tools + pathway (sync_tools / sync_pathway print steps), confirm unverified fields in backend/app/bland/DOCS.md, run run_scenarios --apply for real test-results.json, place real calls, capture replays.
- Twilio: account SID/token, Messaging Service (inbound -> PUBLIC_BASE_URL/twilio/sms/inbound, status -> /twilio/sms/status), voice number webhook -> /twilio/voice/inbound, ConversationRelay AI addendum; live R-then-2 flow and a "call me" call (dials your phone: needs your go-ahead per call); compare WS handshake signature URL; capture real replays. Official Python/FastAPI ConversationRelay tutorial URLs 404'd, handler follows the message tables only.
- Core follow-ups U2 raised (not blocking): a core confirm-appointment tool (C currently confirms inside app/twilio) and a post-commit hook so /tools/cancel triggers SMS offers without POST /admin/twilio/dispatch-offers.
- Real captures may contain spoken DOB in transcripts and unscrubbable audio: review before publishing.
(more added as units report)

## Live testing (2026-11-10, keys from competitive-intel/.env, Jon approved all four live test types)
- Accounts: Twilio trial ($5.63 -> $4.34 after number + tests), Bland ($1.66), Anthropic key valid but $0 credit (400 "credit balance is too low"): live LLM blocked.
- Twilio resources created: number +1 949-446-1205 (SMS webhook via Messaging Service "Lakeshore demo" MGaa84..., voice URL -> tunnel /twilio/voice/inbound). Tunnel: Cloudflare quick tunnel (URL in backend/.env PUBLIC_BASE_URL; ephemeral).
- PROVEN live: outbound send via Messaging Service + StatusCallback; signature validation on real SMS status/inbound webhooks and the ConversationRelay WS handshake; R -> options; "2" -> hold + reschedule committed; undelivered 30034 -> fallback.voice event; inbound call -> TwiML -> relay connected with SMS context -> after-relay -> recording; call completed with end_time set.
- BLOCKED live: SMS delivery to handsets (error 30034, unregistered 10DLC: needs A2P 10DLC brand+campaign or toll-free verification and an upgraded account); voice agent turns (no Anthropic credit).
- Defects found live -> U2 fix round 2: send failure inside inbound webhook -> 500; late "queued" status event after undelivered; 0-turn relay session (investigating).
- Bland live work dispatched to U3: real tools + pathway, Pathway Chat tests, 15-scenario Agent Testing run (stop below $0.50).
- Web verifier FAIL (schedule panel never updates: numeric slot ids) + 9 minor -> U8 fix round 1 dispatched.
- U2 fix round 2 landed (send failures caught -> sms.failed; no regressing status events; LLM failure -> apology + voice.error + handoff; WS message-type logging). Backend restarted 16:3x with FRONT_DESK_PHONE unset (it equaled the caller's own phone).
- Live call 2 PROVEN: Twilio sends setup then prompt; LLM 400 (no credit) -> voice.error -> handoff.requested -> end with handoffData -> after-relay "front desk not available" + Hangup. Both calls completed with end_time set. Call 1's 0 turns: caller audio ended during the greeting (no prompt received).
- U8 web fix round 1 landed (schedule panel now updates; test:replay script passes on all 6 replays). Web re-verify pending until Bland test-results.json lands.
- Bland live (U3): pathway 6dd32e7f-... "Lakeshore Front Desk" (draft) + 9 v2 tools + KB created; 5 chat scenarios proven against the backend; 5/15 Agent Testing runs (3 pass, 2 fail then fixed) in test-results.json; balance gate hit. Tool secret rotated after it appeared in agent output; pathway + tools updated with new secret.
- Bland outbound calls to Jon x3: each forwarded to voicemail by Jon's carrier within 5 s (Bland: answered_by=voicemail, "Your call has been forwarded to voice mail."). Bland side works (dial, greeting node, voicemail detection hang-up). Needs carrier screening off / number whitelisted. Bland balance ~$0.39. Outbound greeting says "Thanks for calling" (no outbound branch yet).
- Anthropic: keys …cAAA (org 54715695) and …aAAA (org 3ca179f9) both "credit balance is too low" as of last check.
- Web re-verify FAIL round 2: D2/D9 claimed fixed but unchanged on disk; D10 slug 200; new D11-D14 -> web fix round 2 dispatched with diff-proof requirement.
- FINAL: backend 159 tests pass; web build + isolation check + test:replay pass; Chrome check of /twilio and a /bland replay (docs/screenshots/chrome-final-*). Backend, tunnel and web server stopped. The Twilio number webhooks and the Bland pathway webhooks point at the now-dead quick tunnel; re-point them when a new tunnel or deploy exists.

## Retry round (2026-11-10, Jon: "try all of this again")
- Accounts unchanged: Anthropic key …cAAA still no credit; Twilio still Trial ($4.26); Bland $0.39.
- New tunnel; Twilio Messaging Service + voice URL and Bland pathway + tools re-pointed; demo DB reset.
- Reminder SMS: undelivered 30034 again; this time NO stray "queued" event (round-2 fix proven live).
- Bland pathway chat booking (synthetic Danielle Johnson) worked end to end; exposed find_slots firing before clinic/part_of_day extraction + visit-type re-ask -> U3 fixed pathway, re-run offers North afternoon slots only (chat 7e261a68-...). 160 backend tests pass.
- Bland call to Jon #4: carrier forwarded to voicemail again. Stopped retrying (carrier-level block, phone never rings).
- Jon texted R then 2: both 200, reschedule committed; waitlist offer SMS to James's fictional number failed 21211 and was caught as sms.failed in James's own conversation (round-2 fix + cross-patient fix proven live). Call: setup + prompt received, LLM 400 -> voice.error -> handoff -> apology; call completed 34 s with end_time set.
- Backend and tunnel stopped again; webhooks point at a dead tunnel.

## Round 3 (2026-11-10, credits added)
- Anthropic key …cAAA now works (haiku-5-5 and sonnet-5-5 return 200). output_config effort accepted live (U1 gap CLOSED). Tool use correct; classifier 5/5 correct (~0.7 s each); tool-only first event 4.5 s.
- Bland call #5 to Jon CONNECTED (answered_by human, 73 s, $0.171). Jon gave non-matching identities; verify failed -> handoff (verification_failed) -> post-call webhook arrived live and classified transferred_request (D3 post-call gap CLOSED). Defects: verify_patient 422 when DOB missing; "Connecting you now" repeated twice with no transfer target. -> U3 fix round dispatched (+ real post-call fixture).
- Jon skipped the Ava phone call; U2 running a live-LLM scripted relay test (5 scenarios, temp DB) instead.
- U3 fixes from call #5 landed (no 422 on missing DOB; single callback line + End Call when no FRONT_DESK_PHONE; live call-details fixture). 176 tests.
- Bland call #6 to Jon (e8184c4c-...): connected 121 s, cut by max_duration 2 ($0.283); Maria verified live; DEFECTS: reschedule intent ran new-booking flow (asked visit type, find_slots annual_physical, never list_appointments/reschedule); "I'll hang up now" without hanging up. Post-call: abandoned. Bland balance now -$0.076 -> all further Bland live tests BLOCKED until top-up. Fix round dispatched (unit-test proof only).

## U9 whiteboard opening (approved by Jon 2026-11-10)
Spec: /twilio/whiteboard and /bland/whiteboard. Full-screen hand-drawn sketch (Caveat marker style, off-white board) rendered from each route's existing diagram config. 4 click-paced steps (patient + channels; vendor pieces; Lakeshore cloud; EHR + production pieces dashed), one short handwritten note per step, arrow keys back/forward. Final press: each marker box tweens (~1.5 s) and sharpens into its exact spot in the clean diagram, then the page becomes the replay player with the first replay pulsing. A "Sketch" toggle in the player returns to the whiteboard. Isolation: per-route files; shared sketch renderer in components/ stays vendor-neutral. Whiteboard becomes stop 1 in both PRESENTING guides. Not linked from story pages.

## Product pass (Jon 2026-11-10: "implement the fixes based on your suggestion, then spin up both apps")
Scope: DESIGN-SWEEP.md blockers 1-3 + all majors + suggestions 1-7. Then run backend + web + tunnel and open both routes.
Waves:
- A (parallel): W2 diagrams/flows/whiteboard correctness | W1a replay + shared component fixes
- B: W1b product console shell + live operations dashboard + story cut to /brief + backend metrics endpoint
- Then: web verifier, orchestrator Chrome check, spin up.

### Flow contract (web/lib/flows.ts types, W1a creates the file first; W2 writes per-route data)
export type HopStyle = "sync" | "async" | "failure";
export type HopMatch = { type?: string; component?: string; label?: string };   // matched against replay events, any field may be a prefix (e.g. type "tool." ) ; all given fields must match
export type FlowHop = { n: string; label: string; from: string; to: string; style?: HopStyle; built?: boolean; match?: HopMatch[] }; // n "1".."12" or "5a"; label 2-4 words; from/to = diagram node ids
export type Flow = { id: string; title: string; goal?: string; hops: FlowHop[] };
Per route (W2 owns): app/<route>/flows.ts exports `flows: Flow[]` and `scenarioFlow: Record<scenarioSlug, flowId>`.
Twilio flows: text, voice, waitlist. Bland flows: inbound, waitlist. Hops per docs/research/vendor-reference-architectures.md section 4.
Replay hop grouping (W1a): each event belongs to the first not-yet-passed hop of the scenario's flow whose match fits; unmatched events attach to the current hop. Markers/arrow keys/pulse labels step by hop.
Nodes with status "production" (not built) never pulse during replays (W1a enforces in player; W2 keeps statuses correct).
- W2 + W1a + W1b built (196 backend tests). End-to-end verifier FAIL: per-event patient attribution in /ops (offer to James shown as Danielle), Bland replay merges two patients' calls in one transcript, whiteboard hop collisions, waitlist flows missing patient hop, built:false hops replayed, raw tool names in live detail, replay diagram text <11px at 1280, free-text reason leaks DOB via /ops, prod build probes localhost, clipped zone label, tap targets, demo wording, minors -> fix round 1 dispatched to W1b. Orchestrator's dev backend + tunnel running on :8000 for Jon (Twilio + Bland re-pointed).

## W3 Presentation + Interactive modes (approved by Jon 2026-11-10: "build it")
Presentation: diagram dim, active flow path draws hop by hop (0.8-1.2 s per hop, paced to the message/turn it belongs to), stays lit as a trail; hop number + label land with it; slower default; arrows/Space or autoplay.
Interactive: phone panel with tabs Text | Voice (typed); user types as the patient; real agent answers; lit path + schedule follow live via ops stream filtered by conversation. Twilio: Text = real SMS handler (codes + LLM free text), Voice = Ava agent with typed turns. Bland: both tabs = Bland Pathway Chat API (needs Bland credit; show "Agent unavailable" on failure). No real SMS/calls ever from interactive paths; demo patients only; reset button; per-session message cap. Interactive only when backend reachable (static deploy = Presentation only). Each session = its own conversation id, appears Live on Operations.

### Interactive API contract (backend W3a implements, web W3b consumes; same shape under /twilio and /bland)
POST /{vendor}/interactive/session {channel: "text"|"voice", patient: "maria"|"james"} -> 200 {session_id, conversation_id, channel, patient_label, greeting: string|null}
POST /{vendor}/interactive/message {session_id, text} -> 200 {conversation_id, replies: [{text: string}], ended: bool}
POST /{vendor}/interactive/reset {} -> 200 {ok: true}   (restores demo schedule state for demo patients)
GET  /{vendor}/interactive/status -> 200 {enabled: bool, text: "ok"|"unavailable", voice: "ok"|"unavailable", reason?: string}
Errors: 429 {error:"limit", message} when a session exceeds 30 messages or global rate exceeded; 503 {error:"agent_unavailable", message} when the LLM/Bland call fails; 404 {error:"session_not_found"}.
Live events: existing GET /{vendor}/ops/stream and /ops/events must accept ?conversation_id= to filter to one session.
Enable flag: INTERACTIVE_ENABLED=1 in backend/.env (default off -> status.enabled=false, other endpoints 404).
- W3 DONE (2026-11-10): verifier PASS WITH GAPS after fix round 1; remaining 3 items fixed after: Bland reschedule stall (manage_pick -> find webhook; goodbye edges; live chat booked + End call), strict goodbye detection (backend only, client trusts `ended`), "Classify intent" hop only on real intent.classified events. Backend 254 tests; web test:replay + whiteboard pass. Running for Jon: backend :8000 (INTERACTIVE_ENABLED=1, tunnel, Twilio + Bland pointed at it), web copy :3000 (scratchpad/web-demo, NEXT_PUBLIC_API_BASE=http://localhost:8000).

- Diagram revamp (2026-11-11): per docs/DIAGRAM-REVAMP.md. 8-tool column grouped by stage (web/lib/tool-column.ts), FlowHop.then lights tool->Scheduling API, waitlist removed from diagrams/Presentation/whiteboard. web checks green (tsc, lint, isolation, test:replay, test:whiteboard, build). Live-checked in Chrome on :3000: Twilio text reschedule (Look up, Find, Hold, Reschedule), Bland chat (Verify, Look up). Known: early handoff in call-me-continuity replay does not light Transfer (forward-only hop matching); Messaging webhook arrow lands on AI agent, not Scheduling API.

## W4 Conversational agents + 16 tools (2026-11-11) — spec docs/CONVERSATIONAL-AGENTS.md
Shape: U1 first (core tools, backend/app/services + routers/tools.py + seed + tests); then U2 Twilio (backend/app/twilio/**), U3 Bland (backend/app/bland/**), U4 web diagram (web/**) in parallel with disjoint ownership; then U5 re-record replays; then verifier.
- [x] U1 core tools: 8 tools in services/visit_support.py, 270 tests pass (implementer evidence)
- [x] U2 Twilio: app/twilio/agent.py shared 16-tool agent; real text reschedule 12 tool calls, voice scenario A 13 calls PASS; tests/twilio 101 pass. Open: SMS turn latency vs 15s Twilio webhook (6-10s seen); simulate.py still scripts old flow
- [x] U3 Bland: 4 conversational stages + webhook-node checklist (node-attached tools rejected by live probe), 17 tools synced, pathway synced; live reschedule 13 tools, urgent handoff ok (slow 1-2 turns); 285 tests pass. Cancel/book not live-run
- [x] U4 web diagram 16 tools/6 stages, out-of-order tool hops; web checks green; Bland + live view not yet eyeballed
- [x] U5 replays re-recorded from real runs (twilio record_live.py, bland record_chat.py); all web+backend checks green; live Chrome check Twilio text reschedule 12 tools (docs/screenshots/w4-twilio-text-live-reschedule.jpg). No separate verifier pass.

- W5 whiteboard lenses (2026-11-11): docs/WHITEBOARD-LENSES.md. Flow|Interfaces|Security toggle, click cards, Discovery panel. web checks green, test:whiteboard 26 PASS. Fix: fitLabel keeps short tool boxes to one line (Transfer to front desk overflowed). Chrome-checked on :3000 both vendors.
- W6 (2026-11-11): reminder starts with an audited list_appointments lookup (sms.reminder_lookup, used by send_reminder and Interactive). Twilio text flow hop 1 'Look up record' (once:true), second Look up hop dropped. Replays re-recorded. backend 285 pass; test:replay, test:whiteboard, tsc, lint, isolation pass. Chrome: docs/screenshots/w6-twilio-text-step1-record-lookup.jpg
- W7 (2026-11-11): systems of record (docs/SYSTEMS-OF-RECORD.md, option B, both vendors). Scheduling API -> Lakeshore service + EHR / practice mgmt (FHIR, mock) + Eligibility (270/271, mock); FlowHop.then is a chain; lenses updated. Hop 1 renamed 'Read record'. tsc, lint, isolation, test:replay, test:whiteboard 55/0 pass; Chrome-checked both whiteboards, both lenses (Twilio), live Interactive text turn. Screens: docs/screenshots/w7-*.jpg
- W8 (2026-11-11): Bland Interactive logs pathway.node per reply (Agent pathway lights live); clinic hours/address/parking questions route clinic_q -> wh_clinic_q (get_clinic_info) -> clinic_answer, kb_answer kept for general questions. Pathway synced to Bland. backend 287 pass. Live chat 'Where do I park?' -> north lit Clinic info + service. docs/screenshots/w8-bland-interactive-parking-clinic-info.jpg
- W9 (2026-11-11): Bland signed-in conversation (docs/BLAND-SIGNED-IN.md). Identify stage removed; open_signed_in_chat (verified row + audited list_appointments + request_data) shared by Interactive and record_chat; Help prompt carries visit details for extraction. Pathway synced; Bland replays re-recorded live (book 12 tools, urgent 7 + handoff). backend 289, web checks pass. docs/screenshots/w9-bland-signed-in-reschedule.jpg
- W10 (2026-11-11): Twilio Voice signed in (docs/TWILIO-VOICE-SIGNED-IN.md): caller ID / outbound To / demo patient -> caller.identified + audited list_appointments + personalized greeting; unknown numbers still verify. call-me-continuity re-recorded (no DOB). backend 295, web checks pass.
- W11 (2026-11-11): patient portals + Web client whiteboard tabs (docs/WEB-CLIENT.md). Created Twilio API key SKb783..., TwiML App AP2689..., Conversations service IS55eb...; Bland web agent 3468b476...; pathway synced with signin_ticket. Live: Twilio Conversations chat round trip, Bland portal chat with tools. Browser voice calls NOT yet tested (need mic). backend 319, web checks pass. docs/screenshots/w11-*.jpg
- W12 (2026-11-12): Bland chat one prep step + one follow-up step (/bland/tools/prepare, /wrap_up, server fills visit from record), Greet routes straight to checks; Bland Web client tab one Lakeshore cloud zone (Sign-in & tokens + Lakeshore service). Pathway synced, inbound-booking + urgent-escalation re-recorded. Backend 332 pass; web checks pass. Twilio web tabs: label rename only. Screens: docs/screenshots/w12-*.
- W12 close-out (2026-11-12): Bland Web client arrows level/plumb with no crossings (test:whiteboard arrow-crossing check, 158 PASS); whiteboard header puts lens bar, flow tabs, Discovery and close in one row (fixed Text tab overlapping Security on Twilio at 1378px); pathway_spec.md and WEB-CLIENT.md updated. All servers and the tunnel stopped.

## Prep-guide build (2026-11-14, Twilio interview)
Contract: docs/PREP-GUIDE-BUILD.md. Riverside lab (../twilio testing) folded in as reference; Lakeshore is the one demo.
Switched backend/.env to the upgraded account (old trial values in backend/.env.trial-account-backup).
- Units: U1 Path 1 + feed + live API, U2 TAC + Verify, U3 Live page + Prep guide, U4 Developer Quest, U5 docs/prep (doc-verified), U6 Functions, Studio, scripts, Media Streams. 446 backend tests pass; web tsc, lint, isolation, test:replay, test:whiteboard pass.
- Live (all automated, capped, end_time checked): raw router standard/VIP/unknown; Studio standard/VIP/CRM-down; Studio HTTP widget; Studio ConversationRelay widget with handoff back to Studio; TAC booking with Verify; TAC verify; barge-in; handoff; SMS + Memory; hand-written relay; Media Streams echo (1,009 frames); forged/tampered signatures 403. Evidence in RESULTS.md.
- Failure: server killed mid AI call -> 64105 + fallback in the same second; frozen -> WebSocket stays open (needs watchdog), action URL gave up in 5 s ("Configured tt is 5000ms").
- Found and fixed live: Studio widget type is run-conversation-relay (validator enum), keys mirror TwiML; validator accepts unknown keys. Make HTTP Request cannot send headers, URL credentials not sent, key ended up in query string and access log. Verify SMS to a Twilio number = 30038, body redacted; Verify voice asks to press a random digit first (scripts handle it via backend/app/twilio/testkit.py). Agent claimed "texted" while send_confirmation only recorded: now a real SMS on calls. CSS modules are empty in this project (Turbopack Tailwind rule makes every .css global): quest styles are dq- prefixed globals. Live board too small at 1,130 units wide: re-flowed to a 3-column grid.
- Not automated: staff answering in the browser softphone needs a one-time microphone permission (Jon). Dev Phone browser call + staff transfer may hit 10004 (4 legs): rehearse Monday (DEMO-RUNBOOK.md).

## UI pass (2026-11-15 evening, Twilio interview demo) — resume here
Done (dev-checked in Chrome on :3000; tsc, lint, test:visitor, test:replay, 482 backend tests pass):
- Diagram: roomier chat layout; voice drawn as 3 stages (Call connects / Ava talks / Front desk, flow.ts STAGES, follows the call, pills to preview); arrows light in sequence (FlowDiagram useSequenced, STEP_MS 900, LIT_MS 2800) with draw-in pulse + glow.
- Chat: larger Chat/Voice switch with icons; voice banner after a settled exchange (booking, handoff, or answered question) with one-click Call Ava (autoStart); Voice tab "Talk to Ava" card.
- Call: equal-width controls (call-controls.css .cc-light); device menu portaled to body; keypad "Enter account number 1001" (Studio Gather waits 6 s between keys; a slow "1" ended Jon's 03:56 UTC call with a 404 lookup); after a call, "See how that call was built" + highlighted link.
- Architecture page: wizard bubble removed; small RelayQuest corner pill kept (hides when bottom card visible).
- Ava voice: ElevenLabs 21m00Tcm4TlvDq8ikWAM (female, Twilio docs example) in voice.py relay_twiml and tac_agent options.
- Dr. Patel renamed Dr. X (catalog, live DB row, backend tests, Twilio replays; Bland replays untouched).
- RelayQuest zone 1 copy rewritten from Twilio <ConversationRelay> docs wording.
- Backend restarted 22:20 local (dev.sh --no-tunnel), 3200 console rebuilt after the animation change.
Open:
- One live browser call to check: call controls, mic menu, Enter 1001 button, after-call build link, and Ava's new voice (not heard yet).
- Banner shows after "Would you like to move it?" style answers; Jon may want it to wait (midTask regex in HealthApp.tsx).
