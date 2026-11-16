# Natural Bland chat, and one Lakeshore zone on the Web tabs (agreed with Jon, 2026-11-12)

Two independent units. Unit A is backend (Bland pathway). Unit B is web (whiteboard Web tabs). They share no files.

## Unit A: Bland chat reads like one person talking

Problem (Jon's screenshot, Bland Interactive, Maria): after "I need to reschedule" the agent says it will run checks and stops; the patient has to say "okay"; then five filler bubbles arrive ("Let me check your insurance real quick", "I see your plan...", "I am looking at your history...", "I am grabbing the clinic details now", "I am looking at the schedule") before the two times. Cause: every check is its own Webhook node, and Bland makes each node speak. The same thing happens after the change (confirmation, calendar, care team, EHR: four more bubbles). Twilio's agent runs the same tools silently and sends one reply.

Agreed fix (Jon picked "one prep step"):

1. New tool endpoint `POST /bland/tools/prepare` (backend/app/bland/tools.py, same auth: X-Tool-Secret, ticket/verified-row authorize, call_id required). Body: patient_id, visit_type, provider, clinic, part_of_day, after, action, signin_ticket. It runs, in this order, each through the existing audited per-tool path so each one emits its own `tool.called` / audit / `tool.result` under the call id (the live diagram must still light Check insurance, Patient preferences, Visit-type rules, Clinic info, Find open times in order): check_insurance, get_patient_preferences, get_visit_type_rules, get_clinic_info, then find_slots unless action is cancel. Returns one flat body with all the fields the old five nodes returned (plan_name, insurance_status, copay_usd, preferred_*, duration_minutes, prep_notes, hours, address, parking, slot_count, option_* , success, ...). A failing check does not stop the rest (today's `_next` behavior); success follows find_slots (or true for cancel). Reuse the existing tool functions; do not duplicate their logic.
2. New endpoint `POST /bland/tools/wrap_up`: runs send_confirmation, add_to_calendar, notify_care_team, update_ehr in order, each audited as above, one flat body back.
3. Pathway (pathway_def.py): replace wh_insurance, wh_prefs, wh_rules, wh_clinic, wh_find with one Webhook node `wh_prepare` ("Checks and open times"), say: one short line such as "Sure, one moment while I check." Routes: action cancel to help_cancel; success to help_offer; else help. Replace the four follow-up nodes with one `wh_wrap_up` ("Follow-ups"), say: one short line, then wrapup. Re-searches that used to go to wh_find (later time, hold failed, book/reschedule failed) go to a find-only path: keep `wh_find` as a standalone node for re-searches only, or call prepare again; your call, pick whichever keeps the diagram truthful.
4. No "okay" turn: when the patient's intent and visit are already clear (for example "I need to reschedule" with one upcoming visit), the pathway goes from the patient's message to wh_prepare without the agent first announcing checks and waiting. Help's prompt must not end by announcing checks; route on the patient's message instead (Greet or Help edges straight to wh_prepare, with Greet extracting the chosen_* variables from the appointment_1_* fields when there is one visit). If Bland chat semantics make this impossible, say why in your report.
5. help_offer: offer the two times in one or two sentences, may mention the plan is active / copay / that they like mornings, as today.
6. Tool spec / sync: add the two endpoints wherever tools are registered or listed for Bland (tools_spec.json, sync_tools, pathway_spec.md, DOCS.md) only if those lists drive behavior or docs Jon reads; keep the per-tool entries.
7. Tests (backend/tests/bland): prepare emits the five tool.called events in order under the call id and returns the merged fields; prepare skips find_slots for cancel; prepare refuses an unverified call; wrap_up emits its four in order; pathway has no wh_insurance/wh_prefs/wh_rules/wh_clinic and the follow-up nodes are one node; every edge target exists. Update existing pathway tests. Run the full backend suite and ruff.

Do not touch web/. The web flows match `tool.called` labels, which do not change. The orchestrator syncs the pathway to Bland, re-records replays and checks the chat live.

## Unit B: one Lakeshore zone on the Web client tabs

Problem (Jon's screenshot, Bland whiteboard, Web client tab, Security lens): "Lakeshore API (PHI)" and "Lakeshore cloud (PHI)" are two zones, which reads as two separate Lakeshore systems.

Agreed fix (Jon picked "one Lakeshore zone"), in web/app/bland/web-client.ts and web/app/twilio/web-client.ts (Web chat and Web call tabs), plus their lens content if it lives elsewhere:

- One zone "Lakeshore cloud (PHI)" holds two stacked boxes with plain names: "Sign-in & tokens" (the endpoints the browser calls: session, chat, call-token; the ticket badge on Bland; on Twilio the twilio Python helper minting AccessTokens and creating the conversation) and "Lakeshore service" (what the AI's tools call; audit badge). Systems of record (EHR, Eligibility) sit beside them as on the main board, inside or adjacent to the same Lakeshore zone so there is one visual Lakeshore area.
- Left to right: Patient browser, vendor zone (BAA), Lakeshore cloud. The browser's sign-in/token arrow crosses to Sign-in & tokens; Sign-in & tokens talks to the vendor (authorize / Pathway Chat API on Bland; Conversations REST / token on Twilio); the vendor's tool calls go to Lakeshore service.
- Library names stay visible as small sub-lines or click-card details (httpx REST client, twilio Python helper), not as box titles.
- Keep every arrow tag, flow hop, lens card and click card working; rename any user-visible "Lakeshore API" to "Sign-in & tokens" where it means that box. Copy rules: no em-dashes; never just, simply, easy, easily, straightforward.
- No overlap at 1440x900 and 1280x720: `npm run test:whiteboard` must pass (extend it if a new box or tag is not covered). Also tsc, lint, isolation, test:replay.

Do not touch backend/. Do not start or stop servers on 3000 or 8000. No git. The orchestrator rebuilds and checks it in Chrome.
