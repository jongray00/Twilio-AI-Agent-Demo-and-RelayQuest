# Bland conversation mirrors Twilio, caller already signed in (agreed with Jon, 2026-11-11)

Goal: the Bland chat follows the same conversation shape as the Twilio text agent. The patient is already logged in and verified by the app, so the agent never asks for a name or date of birth.

## Twilio shape being mirrored

1. Before the first message, the system reads the patient's record through the audited tool path (`list_appointments`, see `backend/app/twilio/sms.py` `reminder_lookup`). Diagram hop "Read record".
2. The first message greets the patient by first name and names their upcoming visit ("Hi Maria, ... See you Thursday at 2:40 PM with Dr. Patel. Need to move it?").
3. The patient says what they want in plain words; the agent runs the checklist (insurance, preferences, visit rules, clinic info), finds times, offers them, holds the pick, confirms, acts, then runs the four follow-ups.
4. No verify_patient on this channel.

## Backend (backend/app/bland/interactive.py, create_session)

- The web session's chosen demo patient is the signed-in identity. Record it server side before the chat starts: add `BlandVerifiedPatient(call_id=chat_id, patient_id=patient.id)` so every patient-scoped Bland tool authorizes for this chat (tools use the chat id as call_id). Verification stays a server decision, never the model's.
- Emit `call.started` (as today), then run `list_appointments` through `run_tool` under the chat id (tool.called / audit / tool.result, like Twilio's reminder lookup).
- Create the chat with `request_data` carrying the same variables the old `wh_list` webhook produced, using the same names the pathway already reads: `patient_id`, `first_name`, `appointment_count`, and the `appointment_1_*` / `appointment_2_*` fields (reuse the Bland list_appointments response shaping in tools.py / RENAME / ALIAS so names match exactly).
- Order matters: chat_create needs the chat id, which the tool events and verified row need. Create the chat first, then verified row + lookup + events, then send the first (empty) message so Greet speaks with the variables. If request_data must be set at create time, do the lookup before create under a temporary conversation id and re-key, or pass request_data at create and record the verified row right after; pick the simplest that keeps events under the chat id. Check the Bland chat API docs (docs.bland.ai) for whether request_data is set at create.

## Pathway (backend/app/bland/pathway_def.py)

- Greet: no static script. Prompt: greet {{first_name}} warmly, include the AI and recording disclosure in one short line, name their next visit ({{appointment_1_display}}) if they have one and ask if they need to move it or need anything else; if none, ask how you can help. Extract the same `wants` variables.
- Remove the Identify stage: identify, identify_retry, wh_verify_1, wh_verify_2, wh_handoff_verify (if only used there), wh_list, and every edge into or out of them. Edges that used to go to identify (from greet, kb_answer, clinic_answer) go to help instead.
- Greet edges: wants to book, move or cancel goes to help; clinic questions to clinic_q; general questions to kb_answer; other to other. Globals (urgent symptoms, human request, goodbye) unchanged.
- Help prompt: it no longer greets (Greet already did); otherwise unchanged.
- Keep the rest of the chain (checklist, find, offer, hold, confirm, act, follow-ups, wrap-up) unchanged.
- GLOBAL_PROMPT: add that the caller is already signed in and verified; never ask for a name or date of birth.

## Web (web/app/bland/flows.ts, scenarios, Brief copy)

- Inbound flow: hop 1 Call connects, hop 2 "Read record" (agent pathway to tool-list, `once: true`, matching `tool.called` list_appointments), then "Pathway starts", then the existing tool hops. Remove the Verify hop and the old Look up hop. Keep hop chains (`withToolThen`).
- Update scenario blurbs and any copy that says the agent verifies name and date of birth on Bland (grep web/app/bland and Brief/Presentation content).
- Expected-label assertions in web/scripts tests follow the new hops.

## Tests

- Update tests/bland/* for the removed nodes and the new Greet routing; add: create_session records the verified row and a list_appointments tool call under the chat id, and passes request_data with patient_id, first_name and appointment_1_display.
- Tools still refuse an unverified chat (the security check stays).

## Out of scope (note, do not build)

- Real phone calls to the Bland number have no signed-in patient; they would need caller ID lookup. test_scenarios.yaml (live phone scenarios) still describes verification; leave it and flag it.
- Re-recording the Presentation replays and syncing the pathway to Bland are done by the orchestrator after this lands.

## Constraints

Route isolation, copy rules (no em-dashes; never just/simply/easy/easily/straightforward), no git, never touch backend/.env, do not start/stop servers on 3000 or 8000.
