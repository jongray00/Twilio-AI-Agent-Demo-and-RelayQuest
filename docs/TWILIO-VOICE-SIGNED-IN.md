# Twilio Voice signed in, like Text and Bland (agreed with Jon, 2026-11-11)

Goal: Twilio Voice behaves like Twilio Text and the Bland chat: the patient is already identified, the record is read before the first word, the greeting names the upcoming visit, and the agent never asks for a name or date of birth.

## Identity (server decision, never the model's)

- Interactive "Voice (typed)" session: the demo patient chosen in the app.
- Real outbound call (the "call me" callback): the patient the call was placed to (`To`).
- Real inbound call: caller ID, the `From` number matched to a patient's phone (same rule the text thread uses: the number identifies the patient).
- Unknown number on a real inbound call: keep today's behavior (ask for name and date of birth, verify_patient). This is the only case that still verifies.

## Backend (backend/app/twilio/voice.py, router.py, interactive.py, agent.py)

- One shared helper, e.g. `voice.sign_in(session, patient, conversation_id) -> (greeting, context_line)`:
  1. emit `caller.identified` (component `voice-agent`, label "Caller signed in", payload patient_id only, no phone);
  2. run `list_appointments` through `run_tool` under the conversation id (tool.called / audit / tool.result), like `sms.reminder_lookup`;
  3. build a personalized greeting: "Hi {first_name}, this is Ava, an AI assistant at Lakeshore Family Health. This call may be recorded. I see you're set for {day} at {time} with Dr. {last_name}. Is that what you're calling about?" (outbound: "...calling about your text message..." variant; no visit: "How can I help?"). Use the same day/time wording as `sms.reminder_text`. No year, no ids, no DOB.
  4. a system context line: the patient is signed in as {first_name}; their upcoming visits (display, appointment_id, visit_type, provider, clinic) for tool use; never ask for name or date of birth; do not call verify_patient.
- Inbound and outbound TwiML: resolve the patient, call `sign_in` at TwiML time, put the greeting in `welcome_greeting`, and pass `patient_id` as a ConversationRelay custom parameter. `on_setup` sets `self.patient_id` from it and appends the context line to the system prompt (the WebSocket is already signature-checked). Keep the SMS context line behavior.
- Interactive voice `create_session`: call `sign_in`, set `vs.patient_id` and the context, use the personalized greeting, and keep the `call.started` event (emit it before `sign_in`).
- `agent.VOICE_STYLE`: verification is no longer the default. Keep a separate short instruction appended only for an unidentified caller: ask for full name and date of birth, call verify_patient, two attempts then front desk. Tool description for verify_patient: only for an unidentified caller.
- Tools stay patient-scoped exactly as today (`Host.patient_id`); the signed-in patient_id comes only from the server.

## Web (web/app/twilio/flows.ts)

Voice flow: hop 1 "Call connects" (unchanged match list), then a new hop 2 "Read record" (agent-llm to tool-list, `once: true`, match `[{type:"caller.identified"}, {type:"tool.called", label:"list_appointments"}]`), then the rest. Remove the Verify hop and the separate Look up hop from the voice flow; renumber. Hop chains stay derived (`withToolThen`). Update any copy on /twilio that says voice asks for name and date of birth (Brief, scenarios, lens cards, diagram notes).

## Tests

- Backend: interactive voice session starts with call.started, caller.identified, list_appointments tool call; the agent's system prompt carries the signed-in line; a tool works without verify_patient; an unknown inbound caller still gets the verify instruction; inbound TwiML for a known number has the personalized greeting and patient_id parameter; existing voice tests updated.
- Web: test:replay and test:whiteboard pass (the call-me-continuity replay will be re-recorded by the orchestrator; if only that old recording fails, report which check).

## Constraints

Route isolation, copy rules (no em-dashes; never just/simply/easy/easily/straightforward), no git, never touch backend/.env, no live Twilio or Anthropic calls, do not start/stop servers on 3000 or 8000. Never dial anything.
