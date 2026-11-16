# Patient web widget and "Web client" whiteboard tab (agreed with Jon, 2026-11-11)

Goal: each route gets a mock Lakeshore patient portal with a chat bubble and a "Call us" button that really work through each vendor's web products, and the whiteboard gets a separate "Web client" tab that names every Twilio or Bland API and library involved. The existing whiteboard tabs stay as they are.

Decisions (Jon): new tab on the same whiteboard; scope is the patient web widget; vendor products as named boxes with tags on arrows and click cards listing the exact calls; build browser voice for real; portal page per route; Twilio chat on Twilio Conversations; Bland chat on the Pathway Chat API (Bland's web SDK has no documented text chat); Bland voice on the Bland web SDK; Claude may create the vendor resources (keys, apps, services, web agent) via API.

Vendor facts (docs research 2026-11-11, cite these; anything not listed is unconfirmed):
- `@twilio/voice-sdk` 2.18.5. Access Token `VoiceGrant(outgoing_application_sid)`, signed with an API Key SID/secret (Standard key). `device.connect({params})` params reach the TwiML App voice URL; treat them as untrusted. `From` is `client:<identity>`.
- TwiML App: `client.applications.create(voice_url, voice_method, friendly_name)`. API Key: `client.iam.v1.new_api_key.create(friendly_name, account_sid)`, secret returned once.
- `@twilio/conversations` 3.0.1. `ChatGrant(service_sid)`. Service: `client.conversations.v1.services.create(friendly_name)`. Conversation-scoped webhook: `conversations(sid).webhooks.create(target="webhook", configuration_url, configuration_method="POST", configuration_filters=["onMessageAdded"])`; payload is form-encoded with ConversationSid, MessageSid, Author, Body, ClientIdentity. Reply: `conversations(sid).messages.create(author, body)` (max 1600 chars). Ignore messages authored by the bot (no reply loops). Validate X-Twilio-Signature (unconfirmed for Conversations: log and reject only if a signature is present and invalid; note it in LIVE notes).
- `@blandsdk/client` 1.0.1: browser global `Bland.Webchat` (needs `window.react = {}` before load) or `@blandsdk/client/react` `useWebchat({agentId, getToken})`; `start({agentId, sessionId: token})`; events open/message/update/closed. Exposes no audio stream and no call id.
- Bland web agent: create with `pathway_id` (overrides prompt), `max_duration` (minutes). Per-session variables go in `request_data` on the authorize call (`POST https://api.bland.ai/v1/agents/{agent_id}/authorize`, path unconfirmed: inferred from the doc slug), response `{token}` single use. Pathway webhook nodes get `{{call_id}}`.

## Identity: the portal patient is signed in (server decision)

The portal's patient picker (Maria / James, same demo patients) is the sign-in. The backend issues everything from that choice; the browser never supplies a patient id the server trusts.

- Twilio: token identity `patient_<id>`; the voice webhook reads `From=client:patient_<id>`, the Conversations webhook reads ClientIdentity/Author `patient_<id>`; both map to the patient server side.
- Bland: tools authorize a call/chat today by a `BlandVerifiedPatient(call_id)` row. A web call's call id is unknown until it starts, so add a stateless signed ticket: the backend puts `signin_ticket = HMAC(BLAND_TOOL_SECRET, patient_id)` (plus the patient variables from `interactive._request_data`) into `request_data`; every patient-scoped webhook body in the pathway also sends `"signin_ticket": "{{signin_ticket}}"`; `tools.authorize` accepts a valid ticket for that patient_id as signed in (constant-time compare). Chat keeps working (it can also carry the ticket). Unverified requests are still refused.

## Backend

Twilio (backend/app/twilio/web.py, mounted under /twilio/web):
- `POST /twilio/web/session {patient}`: returns `{token, identity, patient_label, conversation_sid}`. Token has ChatGrant + VoiceGrant, TTL 1 hour. Creates a Conversation (REST), adds the patient identity as participant, adds the conversation-scoped onMessageAdded webhook to `/twilio/web/conversations-webhook`, runs the record read (`sms.reminder_lookup`-style audited `list_appointments`), and posts Ava's first message (greeting naming the next visit, same wording as the SMS reminder) via REST.
- `POST /twilio/web/conversations-webhook`: on a patient message, run the same Claude agent as the text thread (`agent.py`, SMS_STYLE, patient from identity, thread memory per conversation), then post the reply as author `Ava`. Emit the same events the SMS path emits so the diagram lights.
- `POST /twilio/voice/web` (TwiML App voice URL, X-Twilio-Signature validated): `From=client:patient_<id>` gives the patient; `voice.sign_in` + `relay_twiml(..., patient_id)` (same path as an inbound known caller). Max call length and the existing hang-up rules apply.
- Gate all of this behind INTERACTIVE_ENABLED and the existing per-session caps; CORS as today.
- `python -m app.twilio.setup_web` (dry run) / `--apply`: creates the API Key, TwiML App (voice URL = PUBLIC_BASE_URL + /twilio/voice/web) and Conversations Service, prints SIDs (never the secret), writes `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_TWIML_APP_SID`, `TWILIO_CONVERSATIONS_SERVICE_SID` into backend/.env by appending only those names (do not rewrite other lines; do not print values). `--sync-url` updates the TwiML App voice URL when the tunnel changes. Claude (orchestrator) runs --apply, not the implementer.

Bland (backend/app/bland/web.py, mounted under /bland/web):
- `POST /bland/web/chat` and `/message`: reuse the Interactive Pathway Chat session code (`open_signed_in_chat`), returning the greeting and replies (portal UI only differs).
- `POST /bland/web/call-token {patient}`: authorize the web agent with `request_data` = patient variables + `signin_ticket`; return `{token, agent_id}`. Emit `call.started` (web) and the audited record read under a portal conversation id so the diagram shows it; tool events from the call come under Bland's call id (map by ticket/patient into the ops scope if feasible; otherwise document the gap).
- `python -m app.bland.setup_web_agent` (dry run) / `--apply`: creates a web agent with `pathway_id` from live_state, `max_duration` 5, stores `web_agent_id` in live_state.json. Orchestrator runs --apply.
- Pathway: add `signin_ticket` to every patient-scoped webhook body; sync is done by the orchestrator.

## Web

- `/twilio/portal` and `/bland/portal` (inside each route, own components under app/{vendor}/portal, shared UI pieces vendor-neutral in web/components): Lakeshore-branded patient portal (teal style from CLAUDE.md), header "Hi, Maria" with patient switch, an "Upcoming visits" card from the backend, a floating chat bubble (panel with messages and input) and a "Call us" button (call state, mute, hang up, auto hang-up at 5 minutes).
- Twilio: `@twilio/conversations` 3.0.1 and `@twilio/voice-sdk` 2.18.5 from npm, loaded only on the portal page (dynamic import). Bland: `@blandsdk/client` 1.0.1 (set `window.react = {}` before load), chat over our API.
- Link the portal from each route's console nav (no cross-route links).

## Whiteboard "Web client" tab

- A third tab on each whiteboard ("Web client"), with its own boxes. Extend the vendor-neutral whiteboard so a tab (flow) can carry its own diagram config; the existing tabs and their layout are untouched. Lenses (Interfaces, Security) and Discovery work on it.
- Boxes, Twilio: Patient browser (portal) containing two library boxes "Conversations JS SDK" and "Voice JS SDK"; "Sign-in & tokens" with "twilio Python helper (AccessToken, REST)"; Twilio zone (BAA) with "Conversations service" and "Programmable Voice · TwiML App" and "ConversationRelay"; AI agent; Claude model API; Lakeshore service; Systems of record (EHR, Eligibility) as on the main board.
- Boxes, Bland: Patient browser with "Bland web SDK"; "Sign-in & tokens" ("httpx REST client"), stacked with the Lakeshore service in one Lakeshore cloud zone (2026-11-12); Bland zone (BAA) with "Web agent · authorize", "Agent pathway", "Pathway Chat API"; tool webhooks into the Lakeshore service; systems of record.
- Arrows tagged with the real call (e.g. `POST /twilio/web/session`, `AccessToken · ChatGrant+VoiceGrant`, `WebRTC · device.connect`, `TwiML App voice URL`, `onMessageAdded webhook`, `messages.create`, `POST /v1/agents/{id}/authorize`, `pathway/chat`, `webhook · X-Tool-Secret`). Interfaces cards list the exact methods/endpoints and versions above; Security cards say what carries PHI, token TTLs, signature checks, and the ticket.
- Two flows per tab would crowd it; use one flow with the chat path then the call path, or two small flows (Web chat, Web call) if the tab bar allows. Your call; keep it uncrowded and pass the whiteboard layout test at 1440x900 and 1280x720.

## Tests

Backend: token claims (grants, identity, TTL); voice web webhook maps client identity to patient and refuses an unknown identity; conversations webhook ignores bot-authored messages and replies once; ticket accepted for its patient and refused for another patient or tampered; setup scripts dry-run print no secrets. Web: tsc, lint, isolation, test:replay, test:whiteboard (extended to the new tab).

## Constraints

Route isolation; copy rules (no em-dashes; never just/simply/easy/easily/straightforward); no git; never print secrets; never read or print backend/.env values (appending the four new names via the setup script is allowed only when the orchestrator runs it); no live vendor calls by the implementer; do not start/stop servers on 3000 or 8000; nothing dials a phone number.
