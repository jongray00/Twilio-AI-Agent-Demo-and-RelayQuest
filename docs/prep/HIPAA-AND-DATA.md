# HIPAA, PHI and data handling

Checked 2026-11-14. All Lakeshore patient data is synthetic. This is a presales explainer, not legal advice.

## Say it in 30 seconds

Twilio will sign a BAA, but only on Security or Enterprise Edition and only for products on its HIPAA Eligible Services list, which was last updated June 30, 2026. A BAA alone does not make an application compliant: you still own the architecture, your own data stores, your LLM vendor, access control and retention. In this demo, voice, SMS, Studio, Functions, Event Streams, Verify SMS and voice, and ConversationRelay are on the list. Twilio Agent Connect, Conversation Orchestrator and Conversation Memory are not, and ConversationRelay's turn detection option is not either, so real PHI must stay out of them.

## 1. Which demo products are HIPAA eligible today

Source of truth: HIPAA Eligible Services PDF, "Last Updated: June 30, 2026", https://www.twilio.com/content/dam/twilio-com/global/en/other/hipaa/pdf/HIPAA-Eligible-Services.pdf (linked from https://www.twilio.com/en-us/hipaa; read in full 2026-11-14). An asterisk means follow "Architecting for HIPAA on Twilio" for how to use the feature in an eligible manner.

| Used in the demo | On the list? | Note |
|---|---|---|
| Programmable Voice basics, Twilio Phone Numbers | Yes | Includes Speech Recognition, basic and Amazon Polly text to speech, answering machine detection, Voice Insights |
| Call recordings and storage, call transcription, dual-channel recording | Yes, asterisk | |
| Media Streams | Yes, asterisk | |
| Conversation Relay | Yes, asterisk | Added March 17, 2025 per the change log; renamed from ConversationRelay on May 6, 2026. Its turn detection option is excluded by the Turn Detection page |
| `<Transcription>` | Yes | Added June 30, 2025 |
| Twilio Client (Voice SDK, mobile and web) | Yes | |
| SIP Interface, Secure Trunking, SIP Registration | Yes (asterisk on SIP Interface and Secure Trunking) | |
| Programmable SMS, MMS, long codes, toll-free, short codes, Advanced Opt-out, Compliance Toolkit | Yes | |
| Studio | Yes, asterisk | Added May 13, 2020 |
| Functions (API and UI), Debugger, Sync, TwiML Bin (asterisk), Assets | Yes | |
| Event Streams | Yes | Added July 19, 2021 |
| Verify | Yes for SMS, Voice and Push only | Not listed: WhatsApp, email, Silent Network Auth, TOTP, passkeys |
| Lookup | Yes | |
| Twilio Conversations (classic) | Yes | Channels chat, SMS, MMS, group texting |
| Flex, TaskRouter, Flex Insights | Yes | Flex channels voice, SMS, chat, conversations, webchat |
| Conversation Intelligence (classic) | Yes, voice only, asterisk | |
| Twilio Agent Connect | Not on the list | Product page: "not PCI compliant or a HIPAA Eligible Service"; "should not be used in workflows that are subject to HIPAA or PCI" |
| Conversation Orchestrator | Not on the list | "is not a HIPAA Eligible Service or PCI compliant" |
| Conversation Memory | Not on the list | Same statement, and "not intended for use with sensitive information about individuals" |
| Dev Phone | Not on the list | A Twilio Labs tool; synthetic data only |

The ledger said Orchestrator and Memory pages state they are not HIPAA eligible; re-verified today on https://www.twilio.com/docs/conversations/orchestrator and /memory. ConversationRelay eligibility, unverified in the ledger, is now confirmed (list plus https://www.twilio.com/en-us/changelog/conversationrelay-is-now-hipaa-eligible, dated March 21, 2025, effective March 17, 2025). The marketing page says "HIPAA-eligible architectures", which is weaker than "HIPAA compliant."

## 2. What a BAA covers and requires

- Customers subject to HIPAA who build workflows containing PHI "must execute a Business Associate Addendum (BAA) to Twilio's Terms of Service" and "should only use HIPAA Eligible Products and Services." Other products are acceptable only if there is no potential for PHI to be exchanged in violation of HIPAA (https://www.twilio.com/en-us/hipaa).
- A BAA needs Security Edition or Enterprise Edition (same page; also https://www.twilio.com/docs/iam/twilio-editions/hippa via search, "HIPAA Accounts are available with Security and Enterprise Editions").
- The list's note: if you are a covered entity or business associate you agree not to use the eligible services with PHI without first entering a Twilio BAA.
- "Signing a BAA alone does not make your application HIPAA-compliant" (HIPAA accounts page via fetch).
- What the BAA text itself covers and any fee beyond the edition: UNVERIFIED (not published on the pages read).

## 3. What the customer must still do (shared responsibility)

- Use only eligible products for PHI flows, and follow each asterisk.
- Keep PHI out of places Twilio treats as configuration or logs. From the Architecting for HIPAA guide (version 1.1, November 2022, found by search, so check the current version): no PHI in properties of configuration objects, none in TwiML Bin bodies, and take care that Studio's verbose logs do not record sensitive values. Twilio has a tutorial on hiding PII and PHI from Studio (https://www.twilio.com/en-us/blog/developers/tutorials/product/hiding-pii-phi-from-studio).
- Whether URL query strings or SMS bodies are retained in Twilio logs: UNVERIFIED (the guide excerpts did not say). Design as if they could be.
- Secure access to recordings. The 2022 guide excerpt says recording URLs are public by default; the current Recordings page says "Twilio enforces HTTP Basic Authentication for all media URLs" and that HIPAA workflows need at least HTTP authentication. Follow the current doc, and keep the API key secret out of browsers.
- Authenticate and encrypt your own webhooks (HTTPS, signature validation; see SIGNATURE-AND-SECURITY.md).
- Your own database, logs, backups, access control, audit trails and workforce training.
- Your LLM provider: Twilio's BAA does not cover it. It needs its own BAA, and prompts should contain minimum necessary data.
- Text messaging: send minimum necessary content (guidance, not a Twilio statement).

## 4. What must not carry PHI in this architecture

| Component | Rule |
|---|---|
| Conversation Orchestrator, Conversation Memory, Twilio Agent Connect | No real PHI. They work in the demo because the data is synthetic. In the Lakeshore design the memory moment is therefore a demonstration, not a production pattern |
| ConversationRelay `turnDetection` | Do not enable in HIPAA workflows |
| LLM (for example Claude) | Needs its own BAA before real PHI; ledger note: Anthropic key came from the Lakeshore project |
| Verify channels other than SMS, voice, push | Not listed |
| Dev Phone | Synthetic data only |
| Event feed and live console | Masked numbers; no clinical text; dashboard needs auth before real use |
| Cloudflare quick tunnel and other third-party proxies | Not Twilio, so outside the Twilio BAA; any PHI passing through needs its own agreement. UNVERIFIED for any specific vendor |

Eligible alternative for a regulated voice AI path: ConversationRelay (relay-only, no turn detection) plus your own session store plus an LLM under a BAA, with handoff via `<Dial>`.

## 5. Data residency and regions

Source: Twilio Global Infrastructure pages (search result summaries 2026-11-14, pages not read in full, so treat as UNVERIFIED in detail):
- Regions: US1 (default), Ireland (IE1), Australia (AU1). Region is selected by API hostname (for example `api.dublin.ie1.twilio.com`), and regional processing needs region-specific API credentials. Omitting the edge defaults to US1.
- The docs caution that in the initial phase Twilio "does not guarantee that all data will remain within your selected Region."
- SMS (EU): processed and stored in IE1 up to the carrier connection; carriers may handle data outside the EU.
- Media Streams supports IE1 and AU1 (https://www.twilio.com/docs/voice/media-streams, read in full).
- Relevance: Lakeshore is US only, so US1 is fine. Mention regions only if the customer has EU or AU patients.

## 6. Recordings and transcripts

Source: https://www.twilio.com/docs/voice/api/recording and /twiml/record (read 2026-11-14).
- Consent: comply with recording-consent laws; consult counsel.
- Not recording at all is the cleanest option; the demo does not record.
- If recording: dual-channel, protect media with API-key Basic auth, store only what you need, and define deletion. Recording metadata is kept 40 days after deletion. Retention default for the recording itself: UNVERIFIED. The 2022 guide excerpt said Editions extend log retention from 30 to 400 days (search result, UNVERIFIED on a current page).
- Transcription: `<Record transcribe>` is limited to American English and to recordings between 2 and 120 seconds; a paid feature ($0.0500 per minute on the voice pricing page).
- Call Recording Encryption exists (`encryption_details` on the recording resource).
- Transcripts held by Conversation Intelligence or Orchestrator inherit those products' eligibility: Conversation Intelligence (classic) voice is listed with an asterisk; Orchestrator is not.
- Debugging logs: Functions logs are kept 30 days (Serverless limits); the Voice call Request Inspector is kept 30 days.

## 7. Redaction options

- PCI Mode (Console): when on, recordings can be used in PCI workflows, but "native and Marketplace transcriptions aren't available"; use `<Transcription>` instead. "Call recordings aren't Payment Card Industry (PCI) compliant by default."
- Pause recording through REST (`Status=paused`, `PauseBehavior` `skip` drops the audio, `silence` replaces it).
- `<Pay>` appears in the HIPAA list under contact center building blocks for taking card details without exposing them to your own application (listed; details not read).
- Studio: the Studio PII/PHI blog above for hiding values from execution logs.
- Your own prompt redaction before text reaches an LLM, and redaction of phone numbers and dates of birth in dashboards (the Lakeshore metrics feed scrubs both).

## Likely follow-up questions at principal level

**Customer: "Twilio is HIPAA compliant, so we are fine?"**
No. Twilio offers eligible services under a BAA. Compliance is shared: product selection, configuration, logs, storage, your LLM vendor, access control and retention are on the customer.

**Can we use TAC with Memory for patient recognition?**
Not with real PHI today; Twilio's own pages say not to. Use synthetic data to prove value, then a design with your own patient store and a BAA-covered LLM until Memory is listed.

**Is voice AI possible under HIPAA on Twilio?**
Yes in principle: Conversation Relay is on the list, without turn detection, with the LLM provider under its own BAA and the rest of the architecture controlled. Confirm the exact configuration with Twilio's guide and their compliance team.

**What do you do about Verify for patient login?**
SMS, voice and push are eligible; WhatsApp, email, SNA and TOTP are not on the list, so restrict the Verify service channels accordingly.

**How do you keep a demo honest about this?**
Label data as synthetic everywhere, mention the three non-eligible products explicitly, and say what replaces them in production.

## Sources (checked 2026-11-14)

- HIPAA Eligible Services PDF (last updated June 30, 2026): https://www.twilio.com/content/dam/twilio-com/global/en/other/hipaa/pdf/HIPAA-Eligible-Services.pdf
- https://www.twilio.com/en-us/hipaa
- https://www.twilio.com/en-us/changelog/conversationrelay-is-now-hipaa-eligible
- https://www.twilio.com/docs/conversations/orchestrator, /conversations/memory, /conversations/agent-connect
- https://www.twilio.com/docs/voice/conversationrelay/turn-detection
- https://www.twilio.com/docs/voice/api/recording and /twiml/record
- https://www.twilio.com/docs/iam/twilio-editions/hippa
- https://docs-resources.prod.twilio.com/documents/architecting-for-HIPAA.pdf (search excerpt only, version 1.1, November 2022)
- https://www.twilio.com/docs/global-infrastructure (search summary)
