# Prep guide coverage

Every item of the Twilio SE Candidate Preparation Guide (Path 1 and Path 2), mapped to code, a demo moment, a Developer Quest mission and a talking point.

> Removed pages (2026-11-15): the Developer Quest (/twilio/quest) and the console's Prep guide page (/twilio/guide, which read `coverage.json`) were removed in the visitor revamp. The Quest column is kept as a historical mapping only; no page shows those missions now. "Live page" below means the presenter console at /twilio/live, which still exists.

Built means something in this repo runs it and it was exercised live on 2026-11-14 (RESULTS.md); explained means a doc in docs/prep covers it.

42 items: 34 built, 8 explained.


## SE evaluation dimensions

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Webhook and telephony lifecycle | both | built | `backend/app/twilio/classic.py, feed.py` | Live page: one call shows webhook, TwiML answer and status events in order | 2 The webhook loop | Every call is a chain of signed HTTP requests and my answers to them, and I can show each link on the timeline. |
| Architecture and tool selection (Studio, Functions, SDK, raw primitives, turnkey AI) | both | built | `twilio/studio/**, twilio/functions/**, backend/app/twilio/classic.py, tac_agent.py` | Live page path switcher: Studio router, raw webhooks, TAC, hand-written relay | 5 Low-code vs code | I pick the lowest layer that keeps the customer's logic in their hands, and the switcher lets me show the same call on four layers. |
| Live prototyping with the Dev Phone | both | built | `scripts/**, docs/prep/DEV-PHONE-AND-CLI.md` | Dev Phone rings the main line while the Live page shows the call | 1 Set up camp | The Dev Phone gives a real number and a real call in minutes, so I prototype against the actual network. |
| Security, compliance and governance | both | built | `backend/app/twilio/signature.py, verify.py` | Unsigned request shows up as security.rejected on the timeline | 3 Guard the gate | Signature checks, Verify and minimum-necessary payloads are in the build, not on a slide. |
| Conversational AI and omnichannel | both | built | `backend/app/twilio/tac_agent.py, voice.py` | AI path: voice call then SMS thread on one conversation | 8 One conversation, many channels | One customer conversation continues across voice and SMS with memory, not two separate bots. |

## Setup

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Dev Phone via the CLI | both | built | `scripts/**, docs/prep/DEV-PHONE-AND-CLI.md` | Dev Phone window next to the Live page | 1 Set up camp | The CLI Dev Phone is a browser phone on my own Twilio number, which is the fastest honest demo. |
| Manual number purchase, tunnel and Console webhook config | both | built | `backend/app/twilio/line.py, scripts/**` | Path switcher repoints the main line voice URL, fallback URL and status callback | 1 Set up camp | Number, tunnel and webhook URL are the three things that must agree, and line.py sets all three in one call. |

## Phase 1: Webhooks and TwiML

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| REST API versus TwiML | 1 | explained | `docs/prep/WEBHOOKS.md, backend/app/twilio/classic.py` | Classic router answers with TwiML; SMS link is sent through the REST API | 2 The webhook loop | REST is me telling Twilio what to do now; TwiML is Twilio asking me what to do next. |
| Inbound voice TwiML handler: Say, Gather, Redirect | 1 | built | `backend/app/twilio/classic.py` | Call asks for a four digit account number, then redirects on no input | 2 The webhook loop | A Gather with an action URL and a Redirect fallback is the whole IVR loop. |
| X-Twilio-Signature: HMAC-SHA1 over URL and POST params with the Auth Token | both | built | `backend/app/twilio/signature.py` | Replay a request without the header and watch security.rejected appear | 3 Guard the gate | The signature covers the exact URL plus the sorted POST params, so a proxy that rewrites the URL breaks it, and I know why. |
| Primary and fallback URLs, 5xx handling, 15 second timeout | both | built | `backend/app/twilio/line.py, twilio/functions/**` | Point the line at a dead URL and hear the fallback Function answer | 4 When things break | On a 5xx or after 15 seconds Twilio tries the fallback URL, which must live on different infrastructure from the primary. |

## Phase 2: Studio and Functions

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Studio flow | 1 | built | `twilio/studio/**, backend/app/twilio/feed.py` | Studio router path: studio.step events for each transition | 5 Low-code vs code | Studio is the right tool when the flow is a decision tree an ops person will edit. |
| Make HTTP Request versus Run Function widgets | 1 | built | `twilio/studio/build_flows.py (lakeshore-router-http vs lakeshore-contact-router), twilio/functions/**` | Flow calls the lookup Function, which calls the mock CRM | 5 Low-code vs code | Measured: the HTTP widget cannot send headers, so the API key ended up in the query string and in the access log; the Function keeps the key in an environment variable and shapes the answer. |
| Studio ConversationRelay widget | 2 | built | `twilio/studio/build_flows.py (lakeshore-ai-relay), docs/prep/TAC-ORCHESTRATOR-MEMORY.md` | Live page: switch to 'AI: Studio widget'; the agent runs inside the widget and the handoff comes back to Studio | 5 Low-code vs code | The widget (type run-conversation-relay) opens the AI WebSocket from inside Studio and resumes the flow with HandoffData, so operations keeps the front door and the escalation while the AI owns the dialogue. |
| Serverless Toolkit: environments, credentials, CI/CD | both | built | `twilio/functions/**, .github/**` | Fallback Function is deployed from the repo, not from the Console | 7 Rules of the road | Environments separate dev from prod, credentials come from env vars, and CI deploys so nobody edits live code. |

## Phase 3: Verify, Conversations, handoff

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Verify versus a custom OTP: fraud and SMS pumping protection, channel fallback, pricing | both | built | `backend/app/twilio/verify.py` | Verify checked and sent events with channel and status | 6 Trust and identity | Verify gives fraud guard, rate limits and channel fallback that a home-grown OTP would need months to match, and it is priced per successful verification. |
| Conversations API model | 2 | explained | `backend/app/twilio/tac_agent.py, docs/prep/TAC-ORCHESTRATOR-MEMORY.md` | One conversation id on the transcript across voice and SMS | 8 One conversation, many channels | A conversation holds participants and messages across channels, and everything else hangs off that id. |
| Conversation Orchestrator and Memory | 2 | built | `backend/app/twilio/tac_agent.py` | tac.session with kind orchestrator, then memory.recalled with a count | 8 One conversation, many channels | The Orchestrator routes channel events to my agent and Memory carries what was learned to the next conversation. |
| Human-in-the-loop handoff, Flex or a third-party contact center | both | built | `backend/app/twilio/classic.py, tac_agent.py, web/app/twilio/(console)/live` | Front desk softphone rings and the handoff context card appears | 9 Boss: classic contact router | The handoff is a warm transfer with a whisper and a context card; Flex or any desktop would sit where my softphone card sits. |

## Capstone A: Contact router

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Studio DTMF account number | 1 | built | `twilio/studio/**, backend/app/twilio/classic.py` | Caller keys a four digit account number | 9 Boss: classic contact router | DTMF capture is deterministic, so the account number is never mis-heard. |
| Function to mock CRM tier lookup | 1 | built | `twilio/functions/**, backend/app/twilio/crm.py` | crm.lookup event with tier and latency | 9 Boss: classic contact router | The Function holds the CRM key and decides the tier; the CRM only returns facts. |
| VIP or urgent goes to a live agent | 1 | built | `backend/app/twilio/classic.py` | ivr.routed with kind vip, then the front desk softphone rings | 9 Boss: classic contact router | High value and urgent callers skip the queue and the agent hears who is calling before answering. |
| Non-VIP gets an SMS self-service link | 1 | built | `backend/app/twilio/classic.py, crm.py` | sms.sent event and the self-service page | 9 Boss: classic contact router | The SMS goes out in a background task so the TwiML answer is never blocked by a slow send. |

## Capstone B, Path 1: Media Streams

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Media Streams: Connect Stream and a bidirectional WebSocket | 1 | built | `backend/app/twilio/media_stream.py` | Media stream target: stream.started and stream.stopped with frame count | 7 Rules of the road | Connect Stream opens a WebSocket that carries audio both ways, which is the raw layer under every voice AI product. |
| 8 kHz mu-law audio | 1 | built | `backend/app/twilio/media_stream.py` | stream.started payload kind mulaw/8000 | 7 Rules of the road | Telephony audio is 8 kHz mu-law, so any model that wants 16 kHz PCM needs a transcode step I own. |
| What Twilio abstracts: PSTN, transcoding, jitter buffering | 1 | explained | `docs/prep/MEDIA-STREAMS-VS-CONVERSATIONRELAY.md` | Architecture board, Phone number node | 7 Rules of the road | Twilio owns the carrier network, codec conversion and jitter handling, and I own the frames after that. |

## Capstone B, Path 2: TAC

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| TAC SDK on_message_ready | 2 | built | `backend/app/twilio/tac_agent.py` | tac.session then llm.first_token on every turn | 10 Boss: AI receptionist | on_message_ready is the one hook where my agent receives a finished user message and returns a reply. |
| LLM providers | 2 | built | `backend/app/twilio/tac_agent.py, backend/app/llm/adapter.py` | Claude node lights on every turn | 10 Boss: AI receptionist | The model sits behind an adapter, so swapping the provider is a config change, not a rewrite. |
| ConversationRelay STT, TTS and barge-in | 2 | built | `backend/app/twilio/voice.py, tac_agent.py` | voice.turn and voice.interrupt events while the presenter talks over the agent | 10 Boss: AI receptionist | ConversationRelay does speech to text, text to speech and interruption so the agent only handles text. |
| Handoff to a human with context (ConversationRelay end, Orchestrator conversation) | 2 | built | `backend/app/twilio/tac_agent.py` | handoff.requested then staff softphone | 10 Boss: AI receptionist | ConversationRelay ends with handoffData, our action URL dials staff with a whisper of the summary, and the call and texts stay in one Orchestrator conversation. In production the same summary goes into a Flex task or a CRM screen pop. |
| Summaries into Memory | 2 | built | `backend/app/twilio/tac_agent.py` | memory.recalled on the next call, with the count of observations | 10 Boss: AI receptionist | A summary written at the end of one call is what the next call opens with. |
| Live demo via the Dev Phone | 2 | built | `scripts/**, web/app/twilio/(console)/live` | Live page with the AI: TAC target selected | 10 Boss: AI receptionist | The Dev Phone makes the AI path a one-click live demo that the audience can follow on the timeline. |

## Checklist

| Item | Path | Status | Where | Demo moment | Quest | Talking point |
|---|---|---|---|---|---|---|
| Conversational AI middleware | both | explained | `backend/app/twilio/tac_agent.py, docs/prep/TAC-ORCHESTRATOR-MEMORY.md` | Architecture board for Path 2 | 10 Boss: AI receptionist | TAC and ConversationRelay are the middleware; the customer keeps the model, prompts and tools. |
| Testing and prototyping, including the Dev Phone production number pitfall | both | explained | `docs/prep/DEV-PHONE-AND-CLI.md` | Path switcher shows which target the main line points at | 1 Set up camp | The Dev Phone steers a real number, so before a demo I check where the line points or I may hijack production calls. |
| Webhooks: 200 OK, retries, signature validation, async work, the blocking pitfall | both | built | `backend/app/twilio/classic.py, signature.py, feed.py` | Slow SMS send runs in a background task while TwiML returns at once | 2 The webhook loop | Answer fast with a 200, validate the signature first, and push slow work out of the request. |
| Messaging compliance: A2P 10DLC, brand and campaign, toll-free verification, STOP and START | both | explained | `docs/prep/MESSAGING-COMPLIANCE.md` | Consent check before every outbound text | 7 Rules of the road | US long codes need a registered brand and campaign, toll-free needs verification, and STOP must stop everything. |
| Voice architecture: Say, Play, Gather, Dial, Connect, Record, call state events | both | built | `backend/app/twilio/classic.py, feed.py` | call.status events beside each TwiML verb | 7 Rules of the road | Each verb is one step of a call, and the status events tell me which step ended. |
| SIP trunking | both | explained | `docs/prep/VOICE-ARCHITECTURE.md` | Architecture board, Phone number node | 7 Rules of the road | Elastic SIP Trunking connects an existing PBX or carrier to Twilio, so a customer can migrate without changing phones. |
| Sequential TwiML pitfall | 1 | built | `backend/app/twilio/classic.py` | Spoken fallback after the Dial in the VIP route | 2 The webhook loop | TwiML runs top to bottom, so verbs after a Dial only run if the Dial fails, and I use that for the fallback. |
| Security: API keys versus Auth Token | both | built | `backend/app/twilio/config.py, signature.py` | Auth Token used only for signature checks; API key for REST and tokens | 3 Guard the gate | API keys are scoped and revocable, so the Auth Token stays reserved for signature validation. |
| Security: IP ACLs and credential scoping | both | explained | `docs/prep/SIGNATURE-AND-SECURITY.md` | Architecture board, Trust zone | 3 Guard the gate | Restrict by IP where the vendor offers it, and give each service its own scoped key. |
| Hard-coded token pitfall | both | built | `backend/.env.example, scripts/**` | Secrets load from env and never appear on screen | 3 Guard the gate | Secrets live in the environment, and a leaked key is rotated, not edited out of git history. |
