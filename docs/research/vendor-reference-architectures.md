# Vendor reference architectures for the Lakeshore whiteboard

Research date: 2026-11-10. Sources are vendor docs, blogs and changelogs read with WebFetch on that date.
Tags used below:

- **[primary]** read on a Twilio or Bland page (or another vendor's own page) today.
- **[secondary]** from a third-party page or a search summary; not confirmed on a vendor page.
- **[unverified]** inference or memory with no source read today.
- **[built]** taken from this repo (backend code, `LIVE.md`, `DOCS.md`, diagram configs).

Headline findings first, because three of them change what the whiteboard should say:

1. **Twilio's HIPAA guide excludes two of our "production" boxes.** "Architecting for HIPAA on Twilio" (last updated June 30, 2026) says Conversation Orchestrator and the next-generation Conversation Intelligence are **not** HIPAA Eligible Services. Conversation Intelligence (classic) for Voice **is** eligible. Our Twilio diagram draws "Memory (per thread)" and "Intelligence (call analytics)" as production components for a PHI workload. Either relabel them "Intelligence (classic) for Voice" and drop Memory/Orchestrator from the PHI path, or mark them "pending HIPAA eligibility". Conversation Memory is not named in the guide at all. [primary]
2. **Twilio does not publish a single healthcare reference diagram for this use case.** The closest official artifacts are: the ConversationRelay on AWS reference architecture (voice), the ConversationRelay plus Flex escalation tutorial (handoff), and the HLS Appointment Management quick deploy (EHR events to SMS reminders). Our diagram is a composite of those three, which is a fair thing to say out loud. [primary]
3. **Bland's own pages disagree on latency and do not show an architecture diagram.** The product page says "Sub-200ms response" and "Sub-second response"; the docs index summary mentions sub-400 ms. The healthcare page claims "The full voice stack (speech-to-text, the language model, and text-to-speech) runs on Bland infrastructure" and "One BAA covers the entire call". None of this is independently audited. [primary, vendor claims]

---

## 1. Twilio

### 1.1 ConversationRelay (voice AI)

**Components Twilio names** [primary]

| Twilio label | What it is |
|---|---|
| Twilio Voice / Programmable Voice | PSTN ingress, phone number, voice webhook |
| TwiML `<Connect action=...>` + `<ConversationRelay url="wss://..." welcomeGreeting=...>` | Hands the call to ConversationRelay; `action` URL is called when the session ends |
| ConversationRelay ("Conversation Relay" since May 6, 2026 rename) | Twilio-side STT, TTS, turn-taking, interruption handling |
| WebSocket API | Text in (`setup`, `prompt`, `interrupt`, `dtmf`), text out (`text` tokens, `end`) |
| "Business Application" / "You Provide these services" | Customer app that owns prompts, tools and state |
| LLM ("bring your own LLM") | Any model; AWS sample uses Bedrock |
| Datasource | DynamoDB in the AWS sample (user profile keyed by caller number) |

**Hop sequence as Twilio describes it** (AWS reference architecture, July 23, 2025; Twilio numbers components, not arrows) [primary]

1. Caller reaches Twilio Voice Infrastructure.
2. Inbound voice handler (REST API) returns TwiML; "can use user context to personalize the session" (Datasource lookup).
3. ConversationRelay opens a WebSocket session to the app.
4. ConversationRelay converts caller speech to text and sends it over the WebSocket.
5. Business Application calls the LLM; LLM streams text back.
6. App streams text chunks to ConversationRelay, which speaks them with the configured TTS.

AWS boxes drawn: Application Load Balancer, ECS/Fargate, Bedrock, DynamoDB; KMS recommended for data at rest. Tool calls and human handoff are not drawn in that architecture.

**Providers and numbers** [primary]
- STT: Deepgram (Nova-2 named on docs; Deepgram Flux named on product page for turn detection), Google STT.
- TTS: Google, Amazon Polly, ElevenLabs (Flash 2 / 2.5).
- Latency on product page: median "<0.5 S", p95 "<0.725 S", footnote "internal benchmarks ... (p50 491 ms, p95 713 ms) using different models. Results may vary." It is unclear from the page what the start and end points of that measurement are. [primary; measurement boundary unverified]
- Product page says ConversationRelay supports "HIPAA-eligible architectures"; changelog of Mar 21, 2025 says ConversationRelay became HIPAA eligible.

**HIPAA rules for ConversationRelay** (Architecting for HIPAA, June 30, 2026) [primary]
- Customer app and "AI Provider" must be built in accordance with HIPAA; "Twilio's BAA does not cover any features other than the HIPAA Eligible Services", so the LLM vendor needs its own BAA.
- Conversation Relay "cannot be used for healthcare claims determinations, clinical or medical decision making or recommendation purposes". Scheduling is fine; triage advice is not. This supports our "no medical advice, urgent symptoms go to 911 plus a human" rule.
- Only US area code Voice traffic is eligible. Recording URLs must be fetched with HTTP basic auth; Voice Recording Encryption (public key) recommended.

**Notable details worth copying onto the board**
- Label the box "You provide" exactly the way Twilio does. It makes the ownership split obvious: Twilio carries audio and speech; Lakeshore owns logic, tools and the model.
- Show the `<Connect action>` callback as its own hop; it is how a handoff leaves the AI session.
- Show a datasource lookup before the TwiML response (personalized greeting by caller number). We do this with the SMS conversation lookup.

### 1.2 Programmable Messaging with a Messaging Service

**Components** [primary]
- Messaging Service: sender pool, "Sticky Sender", inbound handling ("Defer to sender's webhook" default, or a service-level webhook), "Delivery Status Callback" URL, Advanced Opt-Out ("not enabled by default"; sends `OptOutType` to your webhook), validity period.
- Message Scheduling: `ScheduleType=fixed`, `SendAt` 15 minutes to 35 days ahead, requires `MessagingServiceSid`; status `scheduled`; no status callback until send; cancel by updating `Status=canceled`. Opted-out recipients still fail at send time, so the app must cancel those itself.
- A2P 10DLC: Brand registration then Campaign registration (use case, opt-in, opt-out, help). Unregistered traffic gets "additional carrier fees" and heavier filtering (the page did not say "blocked"). The page does not describe healthcare use cases or how the campaign attaches to the Messaging Service. [primary for what is listed; healthcare use case naming unverified]
- Webhook security: `X-Twilio-Signature`, HMAC-SHA1. HTTPS and signed-webhook validation are **"Required for HIPAA"** in the HIPAA guide. [primary]

**HIPAA notes for SMS** [primary]
- Only US area codes. MMS media URLs need basic auth turned on. Message Body Redaction and Phone Number Redaction available. No PHI in Message Tagging attributes. Compliance Toolkit (quiet hours, litigator check, opt-out check, reassigned number check) is listed, but it "does not address or enforce state-specific healthcare telecommunication regulations".
- No PHI in support tickets; use SIDs instead of phone numbers.

**Hop sequence Twilio implies** (docs, no single diagram) [primary]
1. App `POST /Messages` with `MessagingServiceSid` and `StatusCallback`.
2. Twilio picks a sender, sends to carrier.
3. Status callbacks (queued, sent, delivered, undelivered, failed), no ordering guarantee.
4. Patient reply hits Twilio; STOP-family keywords handled by Twilio first.
5. Signed inbound webhook to the app.
6. App answers with TwiML `<Message>` or a REST send.

### 1.3 Healthcare appointment reminders (HLS Appointment Management quick deploy)

Source: `github.com/twilio/hls-patient-appointment-management` and Twilio blog "Automate and Optimize Healthcare Appointment Outreach Using Twilio" (2021). Labeled by Twilio as a prototype, not production. [primary]

- Components: EHR, integration interface (HL7 v2, FHIR, native EHR API or third-party API; no engine named), Twilio Functions, Twilio Studio Flow, Scheduled Messaging, Runtime Assets.
- Hops (inferred from the README; it has an architecture image at `assets/images/architecture.png` that I did not render): EHR appointment event, Functions convert to JSON, Studio sends the notification and Scheduled Messaging queues reminders, patient replies go to Studio, Studio calls the EHR endpoint to confirm or cancel.
- Event names worth borrowing: booked, rescheduled, modified, confirmed, canceled, noshowed, remind; inbound confirm and cancel. Up to 2 reminders per patient per day. No reschedule-by-text and no opt-out handling described.
- Gap this leaves, which our build fills: two-way reschedule and waitlist backfill. Neither appears in Twilio's healthcare sample.

### 1.4 Flex handoff from ConversationRelay

Source: Twilio blog "Integrate Twilio ConversationRelay with Twilio Flex for Contextual Escalations", Jan 8, 2025. [primary]

1. Call in to Twilio number; TwiML `<Connect action=<handoff function>>`.
2. ConversationRelay opens WebSocket to the app.
3. App passes text to the LLM, which has a `handOff` tool.
4. LLM calls `handOff` with `callSummary`, `sentiment`.
5. App sends WebSocket `{type: "end", handoffData: "<JSON string>"}` with `reasonCode`, `reason`, `callSummary`, `sentiment`.
6. ConversationRelay ends the session and posts to the `<Connect action>` URL with `HandoffData`.
7. Serverless Function returns `<Enqueue workflowSid=...>` with task attributes.
8. TaskRouter creates a task and routes it.
9. Flex agent receives it; a Flex plugin displays the attributes.

Flex has its own HIPAA section (Flex Insights redaction of names, phone, email, external id). [primary]

### 1.5 Conversation Orchestrator, Memory, Agent Connect (SIGNAL, May 2026)

- Conversation Orchestrator GA on May 5, 2026: one conversation model over Voice, SMS, WhatsApp, RCS and Chat; passive ingestion of existing traffic or active creation; grouping by Customer Profile (default), by address, or by address and channel; identity resolved through Conversation Memory. [primary]
- Agent Connect: open-source, self-hosted framework; one callback for all channels; built-in tools for knowledge search, escalation (`create_studio_handoff_tool`) and memory; "ConversationRelay-only mode (voice-only)" has no memory. [primary]
- **HIPAA**: Orchestrator and next-gen Conversation Intelligence are not HIPAA eligible as of June 30, 2026. [primary]

### 1.6 Other HIPAA-eligible pieces relevant to Lakeshore [primary]
- Verify: eligible for SMS and Voice channels only (US); Email and Fraud Guard not eligible.
- Studio: eligible with care (Console users may see PHI).
- Marketplace add-ons and Autopilot: not eligible.
- HIPAA Accounts require Security Edition or Enterprise Edition; BAA via account manager; "Signing a BAA alone does not make your application HIPAA-compliant."

---

## 2. Bland AI

### 2.1 Components and labels

| Bland label | Notes |
|---|---|
| Agent / Conversational Pathways | Pathways now labeled "legacy" in the docs index in favor of "Agents"; "Flex Mode" lets the agent choose the next node. [primary] |
| Webhook node (pathway) | Outbound HTTP request from a node. Our live build uses these, not v2 tools. [built, LIVE.md] |
| Tools (custom API) | GET/POST only; "Agent speech" plays while waiting; timeout 1,000 to 60,000 ms; output fields `ok`, `message`, `data`; JSONPath extraction. [primary] |
| Knowledge | Sources an agent answers from. [primary] |
| Transfer Call node / Warm Transfer | See 2.3. [primary] |
| Post Call Webhooks, Webhook Signing, Dispositions | See 2.4. [primary] |
| SIP trunk, SIP headers, number porting, BYOT (Twilio), Telnyx, Bandwidth, 3CX, Five9, NICE CXone | See 2.2. [primary] |
| Batch Calls (`/v2/batches`), Send Call (`/v1/calls`) | Outbound. [primary] |
| Messaging (SMS, RCS, iMessage) | Enterprise or Agent Phone Plan; numbers must be linked to a **Twilio Messaging Service SID**; $0.02 per message in and out. Opt-out handling is not documented on that page. [primary] |
| Enterprise infrastructure | "their own isolated infrastructure", "dedicated compute, dedicated containers", canary releases routed by percentage or by number/org/agent. No regions, latency or compliance on that page. [primary] |

**Stack claims** [primary, vendor claims, not audited]
- Healthcare page: "Speech, model, and voice run on Bland." "Your own instance, never a shared pool." "Nothing reaches a third party." "A Business Associate Agreement is included with healthcare deployments." "One BAA covers the entire call." SOC 2 Type II, configurable retention, audit logs. EHR via "REST API and HL7/FHIR" (no named EHRs). Price "$0.11 to $0.14 per minute", "HIPAA is included in standard pricing".
- Voice product page: "Bland owns its models and the agent runtime". Latency "Sub-200ms response" / "under 200ms on the standard model tier" and, in the hero, "Sub-second response". AES-256 at rest, TLS 1.3 in transit, US/EU/APAC residency.
- BAA blog (Jan 26, 2026, updated May 21, 2026): "deploy our voice agents on their own dedicated infrastructure, all provisioned and powered by Bland" (managed dedicated hosting, not customer hardware); webhook data to your EMR "never transits through our infrastructure"; "Flexible BAA terms including pay-as-you-go options". This conflicts with the healthcare page's "included" wording on tier. Ask Bland for the BAA's covered-component list.
- Interview angle: "one BAA" holds only if telephony is also Bland's. With BYO SIP or BYOT Twilio, the carrier is a separate business associate question. [secondary: ibl.ai blog makes this argument; logic is ours]

### 2.2 Telephony paths [primary]
- Bland numbers (purchased or ported).
- SIP trunk: carrier/PBX to Bland over TLS 5061 and SRTP only (no UDP, no 5060); allow-list Bland signaling and media IPs. `X-` headers arrive as `{{sip_header_<name>}}`.
- BYOT: Twilio Account SID and Auth Token turned into an `encrypted_key`; imported numbers; outbound uses `from` plus the key header. Inbound routing for BYOT is not described on that page.
- Transfers: SIP REFER hand-off (Bland leaves the call; PBX places the new leg) or a new INVITE (Bland stays in the path and bridges). Warm attended transfer can finish with `REFER` + `Replaces` when the call arrived over SIP. Up to 15 mapped headers per direction.

### 2.3 Warm transfer hop sequence [primary]
1. AI decides a human is needed (Transfer Call node, "Enable Warm Transfer").
2. Bland dials the "Proxy Agent Number" (must be same Twilio account as parent call when Bland numbers are used); optional DTMF sequence; "Optimize for IVR/Queue Systems".
3. Caller hears "Hold Music".
4. AI speaks the "Live Agent Briefing Prompt" (Dynamic or Static, can use `{{call_summary}}`).
5. Optional "Allow Live Agent Conversation" before merge.
6. Merge; "Merge Call Prompt" introduces the agent; AI drops.
7. Failure: "Hold Timeout" (30 to 3600 s) leads to "End with message" or "Continue in pathway".

### 2.4 Post-call data [primary]
- Fires after the call ends; inbound uses the number's webhook, outbound the `webhook` param (must be https). Fields include `call_id`, `transcripts`, `concatenated_transcript`, `summary`, `variables`, `disposition_tag`, `recording_url`, `pathway_logs`, `call_length`, `warm_transfer_call`. Retries "based on the response code" (count not given). Signing is on a separate "Webhook Signing" page (HMAC).
- `webhook_events` gives live in-call events (start, transfer, end).
- Our live call showed differences from the docs (no `end_at`, `pathway_logs` is a list, `call_length` in minutes). [built, LIVE.md]

### 2.5 Hop sequence as Bland would draw a call [unverified as a diagram; assembled from the pages above]
Caller, phone number or SIP trunk, Bland STT, agent/pathway node (LLM), tool or webhook node to customer backend, Bland TTS, caller; on end, post-call webhook; on escalation, warm transfer to a human. Bland publishes no drawn diagram of this on the pages read.

---

## 3. Competitors and market (brief)

| Vendor | How they describe the architecture | Source quality |
|---|---|---|
| Vapi | Orchestration layer over three modules: transcriber, model, voice. Latency page names five sequential stages: "Transport", "Transcription", "Endpointing", "Model response", "Speech synthesis". Displayed total adds only transcriber, model and voice medians; endpointing and transport are excluded. | [primary] docs.vapi.ai latency page; "how Vapi works" page returned 404 today |
| Retell | Blog "How Real-Time Voice AI Actually Works" (Nov 5, 2026): 7 hops (audio in, VAD, STT, turn-taking, LLM, TTS, barge-in). Budget: network 30 to 80 ms, VAD plus turn-taking 150 to 300 ms, STT final 50 to 100 ms, LLM TTFT 150 to 400 ms, TTS first audio 100 to 200 ms, function call 100 to 500 ms; target "under ~700ms", claims about 600 ms. Custom LLM over a per-call WebSocket; SIP trunk to `sip.retellai.com`. | [primary] blog; WebSocket and SIP details [secondary] |
| Assort Health | Specialty-specific inbound and outbound voice agents, "warm handoff dashboards", 84+ EHR/PM integrations claimed (Epic, Cerner named), waitlist management, voice plus SMS plus email campaigns, BAA offered. No technical diagram. | [primary] llms.txt summary |
| Syllable | Agents connected to Epic for availability, booking, identity verification and record updates; integrations through standard APIs and MCP; logs "what the agent heard, which systems it checked, and the action taken". | [secondary] mirror pages, not syllable.ai itself |
| Hyro | Hybrid LLM plus healthcare small language models and knowledge graphs; Epic integrations. | [secondary] |
| Notable | No architecture information found. | none |

**Common hops every vendor shows** (pattern across the above): phone ingress, speech to text, turn detection/endpointing, LLM with tools, backend/EHR read and write, text to speech, human handoff with context, post-call record. Healthcare vendors add identity verification before PHI and a staff-facing handoff view.

**Latency budget to put on the board** (no single authoritative source; ranges vary by vendor) [primary for each figure's own source]
- Twilio ConversationRelay: p50 491 ms, p95 713 ms (Twilio internal benchmark).
- Retell blog: about 600 ms target, under 700 ms threshold, per-stage table above.
- Search summaries of other vendor blogs (Deepgram, Soniox, smallest.ai): 500 to 800 ms is the usual "feels natural" range; endpointing 200 to 600 ms is often the largest hidden cost. [secondary]
- **Our measured number** (`backend/app/twilio/live_latency.json`, 2026-11-10): prompt to first text token sent to Twilio, server side only, p50 878 ms, p95 1792 ms over 36 turns, tool turns included. That excludes STT, endpointing and TTS, so it is above every vendor budget. The "One moment." filler token is how the build hides tool latency; say that on the board rather than letting an interviewer find it. [built]

---

## 4. Hops we must show

Node names in `code` are ids in `web/app/twilio/diagram-config.ts` or `web/app/bland/diagram-config.ts`. "Built" means present in the backend; "production" means design only.

### (a) Twilio text flow: reminder and two-way reschedule

1. **Reminder due** : `scheduling-api` (admin `/send-reminder`, idempotency key). Production: EHR event or Scheduled Messages `SendAt`.
2. **Consent check, audit** : `consent-audit`.
3. **Send via Messaging Service** : `messaging` (`messaging_service_sid`, `status_callback`). 10DLC campaign label on this box.
4. **Carrier delivers SMS** : `messaging` to `patient`.
5. **Status callback** : `messaging` to app `/twilio/sms/status` (status never moves backwards; undelivered or failed raises `fallback.voice`). Not drawn today; add it.
6. **Patient replies** : `patient` to `messaging`. STOP handled by Twilio Advanced Opt-Out first; app records consent revoked.
7. **Signed inbound webhook** : `messaging` to app `/twilio/sms/inbound` (`X-Twilio-Signature`, required for HIPAA).
8. **Classify intent** : `agent-llm` (intent.py, keyword fallback). The current diagram draws SMS straight to `scheduling-api`; add this hop.
9. **Find, hold, reschedule** : `scheduling-api`, audit row in `consent-audit`.
10. **Publish event** : `event-bus` (starts flow c when a slot frees).
11. **Sync to EHR** : `ehr` (production).
12. **TwiML reply** : app to `messaging` to `patient`.

### (b) Twilio voice flow: inbound scheduling call

1. **Patient dials number** : `patient` to `voice-relay`.
2. **Voice webhook, signed** : Twilio to `/twilio/voice/inbound`.
3. **TwiML Connect ConversationRelay** : `<Connect action=/after-relay>` with `<Parameter>` conversation id and caller.
4. **WebSocket opens, setup** : `voice-relay` to `/twilio/relay` (signed handshake; exact signed URL form unconfirmed per DOCS.md).
5. **Speech to text, prompt** : `voice-relay` (Twilio STT).
6. **Stream to model** : `agent-llm` (needs its own BAA; Twilio's BAA does not cover it).
7. **Tool calls** : `agent-llm` to `scheduling-api` (verify, find, hold, book).
8. **Audit and EHR sync** : `consent-audit`, `ehr` (production).
9. **Tokens back, TTS** : `agent-llm` to `voice-relay` (`last=true` closes the turn) to `patient`.
10. **Barge-in, interrupt** : `voice-relay` sends `interrupt`; history trimmed to `utteranceUntilInterrupt`.
11. **Record call** : REST Recordings, dual channel; media fetched with basic auth.
12. **End with handoffData** : WebSocket `end` to `<Connect action>` `/after-relay`.
13. **Transfer to staff** : built: `<Dial>` front desk (with 911 line if urgent). Production: `<Enqueue>` TaskRouter to `flex` with summary attributes.

### (c) Twilio waitlist flow: backfill by SMS

1. **Cancel or reschedule** : `scheduling-api` frees slot (from flow a or b).
2. **Match waitlist (max 5)** : `waitlist` emits `waitlist.offered`.
3. **Consent check each patient** : `consent-audit` (no consent undoes the pending offer).
4. **Text offers** : `messaging` to waitlisted `patient`s ("Reply YES to take it").
5. **Delivery status** : status callback (same as a5).
6. **First YES arrives** : signed inbound webhook.
7. **Claim at database** : `waitlist` (unique index; first yes wins).
8. **Book slot** : `scheduling-api`, `event-bus`, `ehr` (production).
9. **Confirm winner, notify others** : `messaging` replies ("filled" reply to later YES).

### (d) Bland inbound voice flow

1. **Patient dials** : `patient` to Bland number (built) or `lakeshore-phone` via SIP trunk, TLS 5061 and SRTP (production).
2. **Speech to text** : `stt`.
3. **Greeting, disclosure, intent** : `llm-pathways` (AI and recording disclosure; new vs existing visit).
4. **Verify name, DOB** : Webhook node to `scheduling-api` `verify_patient` (HTTPS, `X-Tool-Secret`, `{{call_id}}`). Note: diagram node `tools` says "custom tool calls"; the live pathway uses Webhook nodes, so relabel "Webhook nodes".
5. **Find and offer slots** : `find_slots` webhook, two options spoken.
6. **Hold, read back, book** : `hold_slot`, `book` (or `list_appointments`, `reschedule`, `cancel`) to `scheduling-api`; audit inside.
7. **Speak reply** : `tts` to caller.
8. **Global safety nodes** : urgent symptoms or human request; `handoff` webhook records reason and summary.
9. **Transfer to front desk** : `warm-transfer` (Transfer Call node when `FRONT_DESK_PHONE` set; never exercised live). Without it: End Call node with callback line.
10. **Post-call webhook** : `post-call` (`/bland/webhook/post-call?token=...`; classify booked, transferred, cancelled).
11. **Sync to EHR** : `ehr` (production).

### (e) Bland waitlist and outbound flow

1. **Slot freed by call** : `cancel` or `reschedule` webhook to `scheduling-api`.
2. **Match waitlist** : `events-waitlist` emits `waitlist.offered` (max 5).
3. **Consent and calling window** : `scheduling-api` (weekdays 8 to 5, not Monday 8 to 10).
4. **Send outbound call** : `POST /v1/calls` with `pathway_id`, `request_data.purpose=waitlist_offer`, `max_duration` 5, `webhook`; gated by `BLAND_OUTBOUND_ENABLED`. Diagram node `sms-batch`.
5. **Bland dials patient** : `stt`, `llm-pathways`, `tts`.
6. **Verify before details** : `verify_patient` webhook.
7. **Claim slot** : `claim_waitlist` webhook, first yes wins at the database. **Not yet in the live pathway** (pathway_spec.md); backend side built and tested.
8. **Post-call result** : `post-call`.
9. **Reminders and recall in bulk** : `POST /v2/batches/create` (built in code, never run live).

Diagram mismatch to fix before presenting: `sms-batch` is labeled "Outbound, sms-batch, calls", but the Bland backend sends no SMS. Bland SMS needs an Enterprise or Agent Phone plan and a Twilio Messaging Service SID. Either relabel it "Outbound calls, batches" or present SMS as a production option.

---

## Sources

Twilio
- ConversationRelay docs: https://www.twilio.com/docs/voice/conversationrelay
- ConversationRelay product page (latency footnote, HIPAA-eligible architectures): https://www.twilio.com/en-us/products/conversational-ai/conversationrelay
- ConversationRelay on AWS reference architecture (Jul 23, 2025): https://www.twilio.com/en-us/blog/developers/tutorials/product/reference-architecture-aws-conversationrelay-voice-ai-app
- ConversationRelay plus Flex escalations (Jan 8, 2025): https://www.twilio.com/en-us/blog/developers/tutorials/integrations/conversationrelay-flex-contextual-escalations
- ConversationRelay HIPAA eligible changelog (Mar 21, 2025): https://twilio.com/en-us/changelog/conversationrelay-is-now-hipaa-eligible
- HIPAA Accounts: https://www.twilio.com/docs/iam/twilio-editions/hippa
- Architecting for HIPAA on Twilio (PDF, updated June 30, 2026): https://twil.io/architecting-for-hipaa
- HIPAA eligible products list (linked, not read): https://twil.io/HIPAA-eligible-products-and-services
- Messaging Services: https://www.twilio.com/docs/messaging/services
- Message Scheduling: https://www.twilio.com/docs/messaging/features/message-scheduling
- A2P 10DLC: https://www.twilio.com/docs/messaging/compliance/a2p-10dlc
- HLS Appointment Management: https://github.com/twilio/hls-patient-appointment-management and https://www.twilio.com/en-us/blog/developers/tutorials/integrations/appointment-management-healthcare
- Conversation Orchestrator GA (May 5, 2026): https://static1.twilio.com/en-us/changelog/conversation-orchestrator-is-now-generally-available
- Agent Connect core concepts: https://www.twilio.com/docs/conversations/agent-connect/core-concepts
- Pages already relied on by the build: `backend/app/twilio/DOCS.md`

Bland
- Docs index: https://docs.bland.ai/llms.txt
- Warm transfer: https://docs.bland.ai/tutorials/warm-transfer.md
- SIP: https://docs.bland.ai/agents/sip.md ; transfers: https://docs.bland.ai/agents/sip-transfers.md
- BYOT Twilio: https://docs.bland.ai/tutorials/custom-twilio.md
- Custom API tools: https://docs.bland.ai/tutorials/tools/custom-api.md
- Post-call webhooks: https://docs.bland.ai/tutorials/post-call-webhooks.md
- SMS: https://docs.bland.ai/tutorials/messaging/sms.md
- Infrastructure and releases: https://docs.bland.ai/enterprise-features/infrastructure-and-releases.md
- Healthcare page: https://www.bland.ai/industries/healthcare
- Voice product page: https://www.bland.ai/product/voice
- BAA and HIPAA blog: https://www.bland.ai/blogs/does-blands-voice-ai-have-enterprise-compliances-like-baas-and-hipaa
- Live findings: `backend/app/bland/LIVE.md`, `backend/app/bland/pathway_spec.md`

Market
- Vapi latency: https://docs.vapi.ai/assistants/model-intelligence/understanding-latency
- Retell, How Real-Time Voice AI Actually Works: https://www.retellai.com/blog/how-real-time-voice-ai-actually-works
- Assort Health: https://www.assorthealth.com/llms.txt
- Syllable (mirror, secondary): https://syllable-ai.pages.dev/integrations/epic-ehr
- Latency budget articles (secondary): https://deepgram.com/blog/voice-agent-architecture-stt-llm-tts-pipeline-design , https://soniox.com/wiki/voice-agent-latency-budget , https://smallest.ai/blog/designing-voice-assistants-stt-llm-tts-tools-and-latency-budget
