# Twilio Agent Connect, Conversation Orchestrator and Conversation Memory

Checked 2026-11-14. Prices are US, "current as of October 2026".

## Say it in 30 seconds

Twilio Agent Connect (TAC) is an SDK that sits between your LLM code and Twilio. It handles channels (voice, SMS and others), sessions, signature checks, memory retrieval and the handoff plumbing, and calls your `on_message_ready` function with the message and the memory. It does not run your AI logic or decide when to escalate. Conversation Orchestrator groups voice and text traffic into conversations tied to a customer profile, and Conversation Memory stores that profile with observations and summaries. Important for a healthcare customer: the TAC, Orchestrator and Memory docs each say they are not HIPAA eligible, so do not put real PHI through them.

## 1. What TAC is and is not

Sources: https://www.twilio.com/docs/conversations/agent-connect, /core-concepts, /build-with-tac (2026-11-14).

- "TAC handles the infrastructure: channels, memory, tools, and session management, while you provide the agent." It is middleware between your LLM application and Twilio services.
- "TAC does not run your AI logic" and "does not make decisions about what your agent should do" (when to escalate, how to read intents, custom validation).
- LLM providers: the overview says "Integrate with AWS Bedrock, Microsoft Foundry, Google Cloud, OpenAI, or any LLM provider"; the build page examples use OpenAI and include an OpenAI adapter, with no Anthropic example. Measured: TAC 2.5.0 has no Anthropic adapter; we format tools with `TACTool.to_anthropic_format()` and call Claude ourselves.
- Install: `pip install twilio-agent-connect[server]` (Python 3.10+) or `npm install twilio-agent-connect` (Node 22.13+). Environment: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_API_KEY`, `TWILIO_API_SECRET`, `TWILIO_PHONE_NUMBER`, `TWILIO_CONVERSATION_CONFIGURATION_ID`, `TWILIO_VOICE_PUBLIC_DOMAIN`.
- Routes from `TACFastAPIServer`: voice `POST /twiml`, `WebSocket /ws`, `POST /conversation-relay-callback`; messaging `POST /webhook`; an optional Conversation Intelligence webhook (off by default).
- The callback: Python `tac.on_message_ready(handler)`, TypeScript `tac.onMessageReady`. It receives the user message, a `ConversationSession` and an optional memory response, and returns the reply; "TAC automatically sends it through the correct channel." For voice you can stream by passing an async generator to `send_response`.
- Channels per core concepts: voice, SMS, WhatsApp, RCS and chat. The overview page names "voice and messaging" only. I treat the core-concepts list as authoritative for Orchestrator mode.
- Handoff: built-in `create_studio_handoff_tool` routes to a Studio flow. On voice the payload is stored on the session and the call is routed after the LLM's final response plays (via ConversationRelay `end` with handoff data then the `<Connect>` action). On digital channels the payload is POSTed to the Studio Flow Executions API. Needs `TWILIO_STUDIO_HANDOFF_FLOW_SID` (blog: https://www.twilio.com/en-us/blog/developers/best-practices/ai-human-handoff-tac-orchestrator-studio-flex).
- Memory: TAC can read profiles but cannot write them (core concepts). How often TAC recalls is the channel's `memory_mode`: `never` (default), `once` per conversation, or `always` (every turn), per the installed TAC 2.5.0 source. This demo uses `once` (11 recalls in 11 sessions, measured 2026-11-14).
- Measured: TAC sends Segment analytics by default (`TAC_ANALYTICS_DISABLED=true` turns it off). TAC validates signatures from the Host or X-Forwarded-Host header. Relay-only mode keeps no history. TAC's own `<Connect action>` handler returns an empty 200 (the call hangs up), so a handoff needs our own `action_url` route.

### Relay-only versus Orchestrator mode

| | ConversationRelay-only | Full Orchestrator |
|---|---|---|
| Channels | Voice only | Voice, SMS, RCS, WhatsApp, chat |
| Memory and intelligence | None | Automatic memory retrieval, conversation intelligence |
| Needs | Nothing beyond the voice routes | A conversation configuration linked to a memory store |
| Use for | "Simple Voice IVR systems, quick prototypes, or cost-optimized deployments without persistent memory" | Production multi-channel agents |

Orchestrator mode cost: Orchestrator ingestion plus Memory meters (section 6). Relay-only costs ConversationRelay plus voice only.

## 2. Conversation Orchestrator

Sources: https://www.twilio.com/docs/conversations/orchestrator and /concepts/core, /concepts/lifecycle, /concepts/ingestion, /webhooks (2026-11-14).

- What: organizes voice calls, SMS and WhatsApp messages into conversations linked to customer profiles.
- Object model: conversation configuration (top level, one per conversation), conversation (a record of interactions), communication (smallest unit, for example one SMS or one voice transcription), participant (types `CUSTOMER`, `HUMAN_AGENT`, `AI_AGENT`, `AGENT`, `UNKNOWN`; only `CUSTOMER` gets a profile), profile (identity record in a memory store).
- Grouping (`conversationGroupingType`): `GROUP_BY_PARTICIPANT_ADDRESSES_AND_CHANNEL_TYPE` (default, channels separate), `GROUP_BY_PARTICIPANT_ADDRESSES` (same conversation across channels when participants share an address), `GROUP_BY_PROFILE` (same customer on any device or channel in one conversation; recommended for production; cannot be changed after creation).
- Ingestion modes: passive (capture rules observe traffic and add matching communications), active via API, active via TwiML, and a classic bridge from Conversations (classic) (the only way to use the Chat channel). Capture rules are per channel with `from`/`to` matching and `*` wildcard, passive only.
- Lifecycle: `ACTIVE`, optional `INACTIVE` (reopens on new traffic from any participant), `CLOSED` (immutable; new traffic starts a new conversation). Timeouts in minutes, both measured from the last communication. Defaults and allowed ranges: UNVERIFIED (lifecycle page gives examples only). Three-year maximum lifespan. If a call has no speech, no communication exists, the timer never starts, and the conversation stays active until closed through the API.
- Webhooks (`statusCallbacks`): `CONVERSATION_CREATED`, `CONVERSATION_UPDATED`, `PARTICIPANT_ADDED`, `PARTICIPANT_UPDATED`, `PARTICIPANT_REMOVED`, `COMMUNICATION_CREATED`, `COMMUNICATION_UPDATED`. Payload: `eventType`, `timestamp`, `data`. URLs must be HTTPS with a public host. Retry, signing and timeout behavior: UNVERIFIED (page silent). There is no documented end event; use `CONVERSATION_UPDATED` with `CLOSED` status.
- Handoff to a human with transcript continuity: "Human handoff: Conversation Relay to Transcription" (ingestion page). End the ConversationRelay session and start `<Transcription conversationId="...">` before `<Dial>`, so AI and human portions live in one conversation. You pay for ConversationRelay STT during the AI part and Real-Time Transcription STT during the human part, never both. If a voice capture rule exists and you also pass `conversationConfiguration` to `<ConversationRelay>`, you pay for STT twice, so remove voice capture rules when using active TwiML.
- Requirements: the new Twilio Console only; the AI/ML addendum applies.

Measured live 2026-11-14:
- GROUP_BY_PROFILE put the booking call, the confirmation SMS and the patient's follow-up text into one conversation (conv_conversation_01m7dewp...).
- Configuration create and update return no resource body; read back by display name.
- A conversation stayed `INACTIVE` (not `CLOSED`) past its 2 minute closed timeout and had to be closed with `PUT {"status":"CLOSED"}`.
- Twilio-number-to-Twilio-number SMS creates two Message records; both matched the capture rule and the agent saw the inbound twice (guarded with a 15 s duplicate check). This is a test artifact.
- Orchestrator terms of service must be accepted in the Console (first call returned 20003).

## 3. Conversation Memory

Sources: https://www.twilio.com/docs/conversations/memory (2026-11-14).

- A profile is "the unified record Conversation Memory keeps for each customer, across every channel and conversation."
- Conversational Memory: observations (unstructured insights extracted automatically: preferences, mood, key points) and summaries. Factual Memory: traits (structured durable facts such as name, contact details, account tier) and identifiers (values that link a customer across channels).
- Identity Resolution matches conversations to the right profile using traits, identifiers and priority rules, and decides whether to create, update or merge.
- Recall: semantic and lexical search returning a ranked set of observations, summaries and recent communications. With TAC it runs per the channel's `memory_mode` (`once` here; `always` would run it every turn and cost $0.007 each time).
- When observations appear: the doc says only "updated after each interaction." Measured live: about 2 minutes after the conversation went quiet, the profile had 6 observations and 1 summary. A later text in a new conversation logged "memory recalled 6 observations, 1 summaries" and the agent greeted the patient with context, then verified identity before disclosing anything.
- Limitations: "not intended for use with sensitive information about individuals"; generative output "can make mistakes"; limited GDPR special-category guardrail.
- Measured: Memory is context, not the system of record. The agent flagged a mismatch between Memory and the records instead of guessing.
- Measured: `TWILIO_MEMORY_COMMUNICATIONS_LIMIT` must stay 0; TAC's SMS recall sends no `conversation_id`, and Memory returns 400 when `communicationsLimit` is above 0 without one. Memory store list returns bare IDs; fetch each.

## 4. Classic Conversations API versus Orchestrator

- Classic (https://www.twilio.com/docs/conversations/api): Conversation is "a unique thread"; sub-resources are Participants, Messages and conversation-scoped webhooks; channels include chat, WhatsApp, SMS; Basic auth with an API key. The statements that identity is decoupled from channel and that history is cross-channel are not on this page: UNVERIFIED as a quote, though participants and conversation threads do model that.
- Orchestrator is the newer product built for AI agents: profile-based grouping, passive capture of traffic you already run, voice transcripts as communications, memory. The classic bridge keeps a one-to-one mapping between classic and Orchestrator conversations, so classic traffic keyed on `ConversationSid` can feed Orchestrator.
- Pricing: Conversations API "starts at $0.05 per active user per month"; Orchestrator $0.0002 per 1K characters (pricing page).
- HIPAA: Twilio Conversations (classic) is on the eligible list (channels chat, SMS, MMS, group texting). Orchestrator is not.
- Guidance: classic when you need chat, group messaging or HIPAA coverage today; Orchestrator and Memory for AI continuity on non-regulated data.

## 5. Studio ConversationRelay widget versus TAC versus hand-written TwiML

| | Studio widget | TAC | Hand-written TwiML and WebSocket |
|---|---|---|---|
| You write | A flow plus a WebSocket server | An `on_message_ready` handler | `<ConversationRelay>` TwiML, the WebSocket loop, tools |
| Gains | Ops-editable flow, handoff data as `{{widgets.NAME.HandoffData}}`, Success or Failed transitions | Multi-channel sessions, memory recall, signature checks, handoff tool | Every attribute, any LLM, full control of barge-in and failure |
| Gives up | Not every `<ConversationRelay>` attribute is a widget field; no memory; flow pauses during the session | Control of the loop, HIPAA coverage (not eligible), portability | Plumbing you must build and defend |
| Voice only? | Voice | Voice, SMS and more | Voice |

Widget properties (https://www.twilio.com/docs/studio/widget-library/run-conversationrelay): WebSocket URL (`wss://`), Welcome Greeting (optional), Custom Parameters, Language Code, TTS Provider, Voice, Speech Model, Transcription Provider, AI Hints. Transitions: Success, Failed. Notes: Studio does not host the WebSocket, ConversationRelay does not connect to LLMs, not all TTS and STT providers are guaranteed PCI compliant, no numeric limits on the page.

Built and run live on 2026-11-14 (flow `lakeshore-ai-relay`, call CA08f836ef...): the flow JSON widget type is `run-conversation-relay` (confirmed from the Flow Validate API's list of allowed types; the docs page shows UI labels only). Its JSON keys mirror the `<ConversationRelay>` TwiML attributes (`url`, `welcomeGreeting`, `welcomeGreetingInterruptible`, `interruptible`, `dtmfDetection`, `language`). The validator accepted unknown keys, so a typo in a key fails silently: test with a real call. The widget opened its WebSocket to the hand-written relay, the agent ended the session with handoff data, Studio resumed on `success`, a Split on `{{widgets.ai_agent.HandoffData}}` (is not blank) routed to Connect Call To the staff client. Studio execution path: `ai_agent -> check_handoff -> say_connecting -> connect_staff`.

## 6. Human-in-the-loop handoff patterns

1. ConversationRelay `end` with `handoffData` plus `<Connect action>`: your server sends `{"type":"end","handoffData":"{...}"}`; Twilio requests the action URL with the data; you return `<Dial>` to a Client, Sip or Number with a whisper `url`. Measured live: call CA8724be9f..., staff leg CAe7090d80... answered in 17 s, summary SMS delivered. Without a staff answer the caller hears the fallback message.
2. Flex: TaskRouter creates a task; routing attributes become task attributes, carrying the conversation ID, memory store ID, profile ID and custom attributes; an AI summary can be shown through Flex's "Virtual agent summary" beta (blog). Right when queues, skills, supervisors and a desktop are needed. Caveats from the blog: for voice the Closed lifecycle timeout must be "On hangup"; messaging needs several lookups and widgets.
3. Third-party contact center: transfer by SIP (`<Dial><Sip>`), context in `x-` SIP headers or UUI (under 1024 characters), plus a CRM screen pop keyed on the same id. Headers are dropped on BYOC trunks.
4. ConversationRelay to Transcription (Orchestrator ingestion page, covered in section 2): keeps one conversation record across AI and human segments; one STT stream at a time.
5. Studio via TAC `create_studio_handoff_tool` for both voice and digital channels.

## 7. HIPAA eligibility, stated honestly

Source of truth: Twilio's HIPAA Eligible Services PDF, last updated June 30, 2026 (linked from https://www.twilio.com/en-us/hipaa, fetched and read 2026-11-14), plus each product page.

| Product | On the list? | Product page says |
|---|---|---|
| Conversation Relay | Yes, with an asterisk (follow Twilio's "Architecting for HIPAA on Twilio"). Added March 17, 2025 (changelog dated March 21, 2025); the list renamed it May 6, 2026 | Turn detection page: not HIPAA eligible, do not use `turnDetection` in HIPAA workflows |
| Studio, Functions | Yes (Studio has an asterisk) | n/a |
| Twilio Conversations (classic) | Yes (chat, SMS, MMS, group texting) | n/a |
| Conversation Orchestrator | Not on the list | "is not a HIPAA Eligible Service or PCI compliant"; do not enable in HIPAA or PCI workflows |
| Conversation Memory | Not on the list | Same statement |
| Twilio Agent Connect | Not on the list | "is not PCI compliant or a HIPAA Eligible Service" |
| Flex, TaskRouter | Yes | n/a |

A BAA requires Security Edition or Enterprise Edition (https://www.twilio.com/en-us/hipaa). The LLM provider is outside Twilio and needs its own BAA. For Lakeshore, the AI path's memory moment works with synthetic data only. For production PHI, use relay-only ConversationRelay (without turn detection) or the hand-written loop, keep memory in your own store, and put a BAA-covered LLM behind it.

## 8. Pricing (US, https://www.twilio.com/en-us/products/conversational-ai/pricing, checked 2026-11-14, "current as of October 2026")

| Item | Price |
|---|---|
| ConversationRelay | $0.07 per minute; voice billed separately |
| Orchestrator | $0.0002 per 1K characters ingested; channel costs separate |
| Memory daily utilized profile | $0.005 per profile per day (a profile counts once per 24 hours) |
| Memory profile operations | First 100K free per month, then $0.08 per 1K |
| Memory generation | $0.0028 per 1K characters, input plus output |
| Memory recall | $0.007 per recall |
| TAC | Not listed on the page |

Billing notes: Orchestrator counts every message and call transcript character including spaces, rounds partial 1K units up at the end of the cycle, and counts emoji and non-Latin characters as more than one. Usage can take up to four hours to show. Using a memory store with Orchestrator alone does not create profile-operation or daily-utilized-profile charges; those start when Observations and Summaries are enabled, you upload data, or call the Profiles API (search result of the Memory billing docs, UNVERIFIED on the page fetch). Free units after upgrading from trial (1,000 daily utilized profiles, 100 profile operations, 6,000 memory generation units, 3,000 recalls) expire six months after first use (same search result, UNVERIFIED).

## Likely follow-up questions at principal level

**Why build on TAC rather than hand-write ConversationRelay?**
When you need several channels, memory and session management without building them. You give up the loop, and for healthcare you give up HIPAA coverage because TAC, Orchestrator and Memory are outside the list. For a voice-only regulated flow I would hand-write or use relay-only.

**What would you tell a hospital CIO?**
The memory continuity is real and demonstrable with synthetic data, but Twilio's own pages say it must not carry PHI. Offer a path: ConversationRelay (eligible, no turn detection), your own patient store, your LLM under a BAA, and revisit Memory when it is listed.

**How do you control Memory cost?**
Memory recall is $0.007 per call and TAC recalls each turn, so a 20-turn call is $0.14 in recall. Cap turns that recall, or recall once per session. Generation scales with transcript size.

**Grouping by profile or by address?**
Profile when the same person uses several numbers or channels and you want one thread; address when identity is not reliable. GROUP_BY_PROFILE cannot be changed later, so decide up front.

**How do you hand off without losing context?**
Pass a summary and ids in `handoffData`, whisper the reason to the agent, use Flex task attributes or SIP headers for the desktop, and start Transcription on the same `conversationId` so the record is unbroken.

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/conversations/agent-connect, /core-concepts, /build-with-tac
- https://www.twilio.com/docs/conversations/orchestrator, /concepts/core, /concepts/lifecycle, /concepts/ingestion, /concepts/billing, /webhooks
- https://www.twilio.com/docs/conversations/memory
- https://www.twilio.com/docs/conversations/api
- https://www.twilio.com/docs/studio/widget-library/run-conversationrelay
- https://www.twilio.com/en-us/blog/developers/best-practices/ai-human-handoff-tac-orchestrator-studio-flex
- https://www.twilio.com/en-us/products/conversational-ai/pricing and https://www.twilio.com/en-us/pricing
- https://www.twilio.com/en-us/hipaa and the HIPAA Eligible Services PDF (June 30, 2026), https://www.twilio.com/en-us/changelog/conversationrelay-is-now-hipaa-eligible
- Lab ledger and live runs, 2026-11-14.
