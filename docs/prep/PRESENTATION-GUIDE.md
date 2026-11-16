# Presentation guide: Twilio Principal Presales assessment, Tue 2026-11-17, 9:00 Central

How to run the hour so that every topic in the candidate prep guide (Path 1 and Path 2) comes up, with
something real behind it. `DEMO-RUNBOOK.md` has the setup and recovery steps; this file is the story.
`PRESENTING-twilio.md` at the repo root is the older 10-minute console tour from 2026-11-10 and is not
this talk.

## What "exceeds expectations" looks like for a Principal SE

The prep guide grades four things: the webhook lifecycle, tool selection, demo fluency, and security or
AI architecture. A senior candidate shows those. A principal candidate also does these five things, and
each is already in the build:

1. **Starts from the customer's outcome, not the product.** Open with Lakeshore's problem (missed
   calls at the Monday peak, 18 percent no-shows) before any screen.
2. **Recommends, with trade-offs and a number.** "Path 1 now, Path 2 as a pilot" with 2 cents against
   29 cents a call (`CIO-RECOMMENDATION.md`).
3. **Proves claims with evidence.** Call SIDs, measured latency, a log line. Say "I measured" and
   "I did not test" with the same calm.
4. **Shows the failure path on purpose.** Kill the server mid-call. Most candidates hope nothing breaks.
5. **Hands over control.** Offer the interviewer the Dev Phone or their own number. Confidence reads as
   letting someone else drive.

## First two minutes: find the format

Ask: "Would you like me to show what I built, whiteboard an architecture, or build something live? I
can do any of them." Then pick the plan below. If they say "your call", choose the demo plan.

| Format | Plan | Section |
|---|---|---|
| Your demo | 15 min demo, 10 min visitor experience (health app and Lakeshore Town), rest is their questions | A |
| Whiteboard | Draw Path 1, then Path 2, then trade-offs | B |
| Live build | Build the webhook handler from an empty folder | C |
| Pure Q and A | Use the topic map in section D as your index | D |

## A. Demo plan (60 minutes)

| Min | Block | What you show | Prep-guide topics it covers |
|---|---|---|---|
| 0 to 3 | Frame | Lakeshore's goals: answer within 30 s at the peak, 60 percent of scheduling without a human, no-shows 18 to 12 percent. Synthetic data, said once. | Evaluation model: outcomes first |
| 3 to 6 | Discovery | Ask the interviewer, playing Lakeshore, 3 questions from `TOOL-SELECTION.md` (who edits the call flow, what systems hold the records, peak concurrency). Use their answers later. | Tool selection |
| 6 to 8 | Setup | Dev Phone window beside the Live page. Point at the path switcher: the main line's voice URL, fallback URL and status callback move together. Say the Dev Phone is on its own spare number, never the main line. | Dev Phone, CLI, manual number and tunnel, the production-number pitfall |
| 8 to 13 | Path 1, Studio | Call, press 1003: Studio steps, Function CRM lookup, SMS link sent and delivered. Call again, 1002: VIP, whisper, staff softphone answers. | Studio flow, DTMF, Run Function, CRM tier, VIP routing, SMS self-service, REST vs TwiML, status events |
| 13 to 15 | Path 1, under the hood | Switch to "Raw webhooks". Open `backend/app/twilio/classic.py`: Say, Gather with action, Redirect on no input, Dial with a spoken fallback after it. Then the Make HTTP Request story (key in the access log). | Inbound TwiML handler, sequential TwiML pitfall, HTTP widget vs Function |
| 15 to 17 | Security | `curl` an unsigned request: `security.rejected` on the timeline. Explain HMAC-SHA1 over URL plus sorted params with the Auth Token. API key for REST, Auth Token only for signatures. | X-Twilio-Signature, API keys vs Auth Token, hard-coded token pitfall |
| 17 to 24 | Path 2, AI | Switch to "AI: TAC". "I need to reschedule." Verify code, booking, "yes, text me". Then interrupt Ava. Then a medication question: handoff, staff rings, summary on the card. | TAC on_message_ready, ConversationRelay STT, TTS, barge-in, Verify, tools, human handoff with context |
| 24 to 26 | Memory | Text the main line: "what time is my appointment now?" The reply knows you. | Conversations model, Orchestrator, Memory, omnichannel |
| 26 to 28 | Failure | Call, then `scripts/dev.sh --stop`. The Twilio-hosted fallback answers and staff rings. | Fallback URL, 5xx, 15 s timeout, connection overrides |
| 28 to 30 | Studio widget | Switch to "AI: Studio widget" and show the flow: the same agent from inside Studio, handoff returns to Studio. | ConversationRelay widget |
| 30 to 32 | Recommendation | `CIO-RECOMMENDATION.md`: decision, cost per call, HIPAA eligibility, what has to be true first. | Compliance, 10DLC, governance |
| 32 to 42 | Visitor experience | Open `/twilio/app`: chat with Ava while the diagram lights from that visitor's own events, simulated Verify, on-screen confirmation, handoff to the Studio front desk. Then one zone of Lakeshore Town (`/twilio/game`). Offer the interviewer the keyboard. | Enablement and omnichannel (beyond the guide) |
| 42 to 60 | Their questions | Section D is the index. | Anything |

Cut list if time runs short, in order: Studio widget, visitor experience to 5 minutes (health app only, skip the game), raw webhooks code.
Never cut the failure demo or the recommendation.

## B. Whiteboard plan

Draw from the Live page boards (toggle Architecture), left to right.

1. **Path 1.** Caller, PSTN, Twilio number, Studio (greeting, Gather digits), Run Function (holds the
   records key, returns `standard`, `vip`, `unknown` or `crm_down`), split. VIP: Dial with whisper to
   staff. Standard: SMS via REST in the background, then hang up. Fallback Function under the number.
   Status callback and Event Streams to the app.
2. **Path 2.** Caller, Twilio number, ConversationRelay (STT, TTS, barge-in) over a WebSocket of text,
   TAC (on_message_ready), the model behind an adapter, tools (calendar, Verify, send text), the
   Orchestrator tying voice and SMS to one profile, Memory, handoff via `end` with handoffData to a Dial.
3. **Media Streams beside it.** `<Connect><Stream>`, 8 kHz mu-law both ways, you own STT, TTS,
   turn-taking and barge-in. Then say why ConversationRelay is the default and when Streams wins
   (`MEDIA-STREAMS-VS-CONVERSATIONRELAY.md`).
4. **Trust boundary.** Box what holds PHI and what is on the HIPAA eligible list (`HIPAA-AND-DATA.md`).
5. **Numbers on the board.** 2 cents vs 29 cents, 2.1 s first token with tools, 15 s ceiling, 5 s override.

## C. Live build plan (25 minutes, from an empty folder)

Practise this unaided twice before Tuesday. Time yourself.

1. Python venv, `pip install flask twilio` (or FastAPI if you prefer it).
2. `/voice`: the prep guide's sample (Say, Gather `numDigits` and `action`, Redirect).
3. `/handle-key`: branch on `Digits`, one branch Dials, one Says and hangs up.
4. Signature validation with `RequestValidator` on both routes. Show a 403 with `curl`.
5. Tunnel, point a spare number at it, call from the Dev Phone.
6. Stretch: send an SMS with the REST client from `/handle-key`, after the response, not before it.
7. Stretch: set the fallback URL to a TwiML Bin and stop the server to show it.

Talk while you type: why `action` matters, why TwiML stops at the first blocking verb, why the SMS
should not delay the TwiML answer. If something breaks, read the Twilio debugger aloud. That is the demo.

## D. Topic map: every prep-guide item, where you show it, what proves it

Tick each box during the mock. The checklist lives here and in `docs/COVERAGE.md`.

### Section 1: evaluation model
- [ ] Webhook and call-state lifecycle: Live timeline of one call (webhook, TwiML, status events).
- [ ] Tool selection, Studio vs Functions vs SDK vs raw primitives vs turnkey AI: the path switcher, 7 targets. `TOOL-SELECTION.md`.
- [ ] Demo fluency with the Dev Phone: every call in the demo.
- [ ] Security and compliance (Path 1): signatures, API keys, 10DLC.
- [ ] Conversational AI and omnichannel (Path 2): TAC, ConversationRelay, Orchestrator.

### Section 2: environment
- [ ] Dev Phone via the CLI: `twilio dev-phone`, `localhost:1337` in this setup (the guide says 3001; the port is printed at start).
- [ ] Manual number, tunnel, Console webhook: `scripts/dev.sh` writes the tunnel URL; `line.py` repoints the number.
- [ ] CLI profile switching: explain `twilio profiles:list` and `profiles:use` (not demoed). `DEV-PHONE-AND-CLI.md`.

### Section 3: core telephony and messaging
- [ ] REST vs TwiML: SMS link by REST, call answered by TwiML.
- [ ] Inbound TwiML handler (Say, Gather, Redirect): `classic.py`.
- [ ] X-Twilio-Signature: the `curl` 403; signed request 200. `SIGNATURE-AND-SECURITY.md`.
- [ ] Fallback URL, 5xx, 15 s: the failure demo. Proof: CAd140a113 (fallback in the same second).

### Section 4: Studio and Functions
- [ ] Studio flow: Path 1 demo, execution FNe63eaafb.
- [ ] Make HTTP Request vs Run Function: the access-log story, execution FN61eb117e.
- [ ] ConversationRelay widget (Path 2): "AI: Studio widget", CA08f836ef.
- [ ] Serverless Toolkit, environments, CI/CD: `twilio/functions/`, deployed to the dev environment, `.github/workflows/deploy-functions.yml`.

### Section 5: Verify and multi-channel
- [ ] Verify vs custom OTP (fraud and SMS pumping, channel fallback, pricing): `VERIFY-VS-CUSTOM-OTP.md`. Proof: CA87ad2233 approved.
- [ ] Conversations API model: one conversation across voice and SMS on the transcript.
- [ ] Orchestrator and Memory: `tac.session`, `memory.recalled`. SM47e3aa70.
- [ ] Human-in-the-loop handoff (Flex or third-party): the staff softphone stands in for the agent desktop. Say how it maps to Flex (TaskRouter task attributes) and to a third-party center (`<Dial><Sip>` with `x-` headers).

### Section 6: capstones
- [ ] A: Studio DTMF account number, Function CRM tier, VIP to a live agent, non-VIP SMS and graceful end. The guide says "SIP phone"; the build dials a browser client. Say so and show where `<Sip>` would replace `<Client>`.
- [ ] B (Path 1): `<Connect><Stream>`, 8 kHz mu-law, echo sample CAcc855de9 (1,009 frames).
- [ ] B (Path 1): what Twilio abstracts (PSTN, transcoding, jitter buffer). Whiteboard only.
- [ ] B (Path 2): TAC `on_message_ready`, LLM provider behind an adapter, ConversationRelay STT and TTS and barge-in (CA1dc8a932), handoff (CA858a972f), summaries into Memory, live via Dev Phone.
- [ ] "Conversation Relay to Transcription handoff": explained, not built. After handoff, start real-time Transcription on the human leg so the record continues. `TAC-ORCHESTRATOR-MEMORY.md`.

### Section 7: checklist
- [ ] Conversational AI pitfall (rebuilding STT yourself): the Streams vs ConversationRelay comparison.
- [ ] Testing pitfall (Dev Phone on a production number): the switcher and the spare number.
- [ ] Webhooks: 200, retries, async, the blocking pitfall. The SMS send runs after the TwiML answer.
- [ ] Messaging compliance: 10DLC brand and campaign, toll-free verification, STOP and START. Proof: 30034 on unregistered traffic. `MESSAGING-COMPLIANCE.md`.
- [ ] Voice architecture: verb list including Play and Record (explained, `VOICE-ARCHITECTURE.md`), call state events (built), SIP trunking (explained).
- [ ] Sequential TwiML pitfall: the spoken line after the VIP Dial.
- [ ] Security: API keys vs Auth Token (built), IP ACLs and scoping (explained), hard-coded token pitfall (env only, and the rotation story).

## Stories to use

Pick one per question from `docs/STORIES.md`. Map:

| If they ask about | Tell |
|---|---|
| Debugging, ownership | 1, the 403 on a correctly signed request |
| Customer empathy, failure design | 2, the records outage that texted a blank link |
| Reliability, curiosity | 3, fifteen seconds of silence |
| Creativity, testing | 4, the Verify code a robot could not read |
| Low-code trade-offs | 5, the Studio widget that could not send a header |
| AI risk | 6, the AI that said "texted" when it had not |
| Scale, capacity | 8, the concurrency cap |

## Principal-level answers to have ready

Write your own answer to each before Tuesday; these are prompts, not answers.

- How does this change at 3,000 calls a day and 30 clinics? (concurrency, hosting, two regions)
- What would you hand to the customer's ops team, and what stays with engineering?
- What is your rollout and what metric stops it?
- What would you tell a CIO who says "AI cannot touch PHI"?
- Where would you not use Twilio's AI layer, and what would you use instead?

## Closing line

"Twilio carries the conversation and Lakeshore keeps the logic. Path 1 this quarter, Path 2 as a gated
pilot, and the first gate is a signed BAA and an approved 10DLC campaign."

## Do not

- Do not read slides or this file during the session.
- Do not claim anything marked UNVERIFIED in `docs/prep/` as fact; say "I did not test that".
- Do not run `scripts/test_calls.py` live; it repoints numbers. It is for rehearsal. After `ai-handoff`, point the main line back with `scripts/point_line.py studio`.
- Visitor calls on `/twilio/app` and in Lakeshore Town show up as `call.status` events on the Live feed. They are not calls to the main line.
- Do not reload the web app after preflight is green.
