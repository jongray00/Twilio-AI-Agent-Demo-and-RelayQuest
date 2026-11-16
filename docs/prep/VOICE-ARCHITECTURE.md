# Voice architecture: TwiML, legs, SIP, recording, limits

Checked 2026-11-14.

## Say it in 30 seconds

A call is a set of legs. Twilio runs TwiML verbs in order on each leg you control. Some verbs finish and move on (Say, Play, Pause), some wait for the caller (Gather), some bridge to another leg and only continue when it ends (Dial), and some take over for good (Redirect, Connect Stream or ConversationRelay, Hangup). To reach a human you Dial a Number (PSTN), a Client (browser or mobile app), or a Sip endpoint. Voice has concurrency and calls-per-second limits that Twilio raises through account verification and Support. Recording needs consent and has PCI and retention implications.

## 1. TwiML verbs

Sources: https://www.twilio.com/docs/voice/twiml and the pages named below (2026-11-14).

| Verb | What it does | Notes |
|---|---|---|
| `<Say>` | Text to speech | `voice` default depends on account TTS settings, `language` default `en-US`, `loop` default 1 (0 repeats up to 1,000). Put pauses in `<Pause>`, not inside Say. Character limit depends on the TTS option and is not on the page (UNVERIFIED value). |
| `<Play>` | Play an audio file | Audio content types are played, then the call hangs up if nothing follows. |
| `<Gather>` | Collect keypad or speech | Defaults: `timeout` 5 s, `numDigits` unlimited, `input` DTMF only, `finishOnKey` `#`, `action` defaults to the current document URL, `actionOnEmptyResult` false. Nest `<Say>`, `<Play>`, `<Pause>` so keypresses interrupt the prompt. On no input, control falls to the next verb in the document. Speech models include Google v2 models and `deepgram_nova-2` and `deepgram_nova-3`. |
| `<Dial>` | Bridge to another party | Nouns below. `timeout` default 30 s (range 5 to 600, Twilio adds a 5 s buffer). `answerOnBridge` default false. `timeLimit` default 14400 s. `action` fires when the dialed call ends with `DialCallStatus`. Without `action`, Twilio moves to the next verb. With `action`, the response to that request takes over. |
| `<Connect>` | Hand the call to a long-running service | Nouns: `<ConversationRelay>`, `<Room>` (Video), `<Stream>` (bidirectional Media Streams), `<VirtualAgent>`. `action` is requested when Connect ends. Without it Twilio continues to the next verb, and ends the call if none. |
| `<Record>` | Record the caller | `maxLength` default 3600 s (120 s if transcribed), `timeout` default 5 s of silence, `playBeep` true, `trim` `trim-silence`. After `action`, "Twilio will continue the current call using the TwiML received in your response". Verbs after Record are unreachable. |
| `<Redirect>` | Move control to another TwiML URL | "All verbs after `<Redirect>` are unreachable and ignored." POST by default. |
| `<Pause>` | Silence | Use between Says. |
| `<Hangup>` | End the call | Page not fetched; behavior is the obvious one. |
| `<Enqueue>` | Park the call in a queue | Queue created on demand, default max length 1000, name up to 64 characters. `waitUrl` supplies hold audio or TwiML and loops. `action` fires when the call leaves (`QueueResult` values include `bridged`, `hangup`, `leave`, `redirected`, `queue-full`). `workflowSid` makes a TaskRouter task instead. |

### Sequential execution and what blocks or ends the document (the pitfall)

1. Verbs run top to bottom, one document at a time.
2. Anything after a `<Redirect>`, after a `<Record>` with an action, or after a `<Dial>` or `<Connect>` that has an `action` URL is unreachable, because the action response now controls the call.
3. After a `<Gather>`, later verbs run only when the caller gives no input. That is how "no input" handling is written. If the Gather has an `action` and input arrives, the next verb is skipped.
4. `<Dial>` without `action`: the call continues with the next verb after the bridged leg ends. A spoken fallback after Dial works only because of that; if you add `action`, put the fallback in the action response.
5. `<Connect><Stream>`: Twilio does not run later instructions while the WebSocket is open. It ends when your server closes the socket or the call ends; then Twilio requests `action` or continues.
6. A Studio Run Function that returns TwiML makes Studio give up call control (use the TwiML Redirect widget to get it back).
7. Measured live: with ConversationRelay, if the WebSocket dies, Twilio requests the `<Connect action>` URL; if that is slow the caller hears silence for up to 15 s before the fallback.

## 2. Dial nouns

Source: https://www.twilio.com/docs/voice/twiml/dial (2026-11-14).

| Noun | Reaches | Notes |
|---|---|---|
| `<Number>` | A PSTN number | Simultaneous dialing supported. Attributes: `url`, `statusCallback`, `statusCallbackEvent`, `sendDigits`, `amdStatusCallback`. |
| `<Client>` | A Twilio Voice SDK endpoint (browser or mobile) | Identity up to 256 characters; mobile SDKs only alphanumeric plus underscore. `<Parameter>` passes custom parameters to the SDK. |
| `<Sip>` | A SIP URI | `region` parameter picks SIP-out edge; default North America Virginia. URI under 255 characters. Custom headers appended as query parameters (see 5). Transport UDP default, TCP or TLS (5061) selectable. |
| `<Conference>` | A conference room | `DialCallStatus` can be `answered` for conferences. |
| `<Queue>` | Front of a queue | Dequeues a caller waiting from `<Enqueue>`. |
| `<Application>` | Another Twilio application, including another account, keeping call context | |
| `<WhatsApp>` | A WhatsApp client | Listed on the Dial page. |

You can mix up to ten `<Sip>`, `<Number>` or `<Client>` nouns in one `<Dial>` (https://www.twilio.com/docs/voice/twiml/sip).

### Whisper: the `url` attribute

`url` on `<Number>`, `<Client>` and `<Sip>` names a TwiML document that runs on the called party's end after they answer, before the parties connect. It can `<Say>` or `<Play>` privately and can offer a decline with `<Gather>` and `<Hangup>`; the number page says other verbs are not supported, and the Client and Sip pages say it may not contain `<Dial>`. With `answerOnBridge`, the caller keeps hearing ringing while the whisper plays.

Measured live: the handoff to staff plays a summary whisper ("who is calling and why") before the bridge. VIP call CA93fd3fc7... dialed `client:front_desk` with a whisper URL; result was no-answer because no softphone was registered at that moment.

## 3. Legs, parent and child calls, states

- Each leg is a Call with its own SID. The inbound caller leg is the parent. A `<Dial>` creates a child call with `ParentCallSid` set to the parent.
- Status values: `queued`, `ringing`, `in-progress`, `completed`, `busy`, `failed`, `no-answer`, `canceled` (https://www.twilio.com/docs/voice/api/call-resource).
- Callback events: `initiated`, `ringing`, `answered`, `completed`; default `completed` only. Inbound calls produced only `completed` (measured). Details in WEBHOOKS.md section 9.
- Modify a live call: REST update with `Url` or `Twiml` (mutually exclusive) or `Status=completed`. How an update on a parent affects children: UNVERIFIED (not on the pages read).
- Measured live: the handoff transfer originally used three legs (caller to main line, to the Dev Phone number, to the browser client) and hit error 10004. Dialing `client:` directly used two legs and worked.

## 4. How a VIP reaches a live agent SIP phone

| Option | Use when | Cost shape (US, https://www.twilio.com/en-us/voice/pricing/us, 2026-11-14) | Trade-off |
|---|---|---|---|
| Dial `<Client>` | Staff use a browser or app softphone built on the Voice SDK | $0.0040 per minute for the SDK leg | Needs an Access Token and a registered client; no registration means no-answer (measured) |
| Dial `<Sip>` | The agent has a SIP phone or PBX | SIP interface $0.0040 per minute | Auth by credentials or IP ACL; pass context as `x-` headers; check the PBX accepts them |
| Dial `<Number>` | Staff have a mobile or desk phone on the PSTN | Outbound local $0.0140 per minute | Extra PSTN leg cost, no screen pop, caller ID rules |

Context to the agent:
- Whisper via `url` (audio only).
- SIP: headers beginning `x-` can be appended to the SIP URI as query parameters; `UUI`, `Remote-Party-ID`, `P-Preferred-Identity`, `P-Called-Party-ID` work without the prefix; headers must stay under 1024 characters. Custom headers apply to Programmable Voice SIP, and are discarded on BYOC trunks (https://www.twilio.com/docs/voice/api/sending-sip).
- Screen pop: carry the ticket or CRM id in a `<Parameter>` (Client) or header (SIP), or deliver it in an SMS or CRM event, because audio alone cannot show data.
- Whichever you choose, put a spoken fallback and a voicemail or SMS path after the Dial for no-answer.

## 5. SIP products

Sources: https://www.twilio.com/docs/sip-trunking, https://www.twilio.com/docs/voice/api/sending-sip, search result of https://www.twilio.com/docs/voice/api/sip-interface and a Twilio migration blog (2026-11-14).

| | Elastic SIP Trunking | Programmable Voice SIP Interface (SIP Domains) | BYOC Trunking |
|---|---|---|---|
| What it is | Direct SIP connection from your PBX or SBC to the PSTN | SIP endpoints and registration against a Twilio SIP domain, with TwiML or webhook call control | Your carrier connects to Twilio; calls get Programmable Voice features |
| Call logic | Stays in your PBX | In Twilio (webhook, Function, TwiML Bin, Studio flow) | In Twilio |
| REGISTER | Not accepted (blog snippet: "Registration is a SIP Domain feature") | Supported (SIP registration) | n/a |
| Auth | IP ACL and or credential list, at least one; both enforced if both set | Same two | IP ACL or credentials on the termination domain |
| Over CPS | Excess calls get a 503 (blog snippet, UNVERIFIED on a primary page) | Twilio queues and sends at the CPS rate | UNVERIFIED |
| Pricing (US) | Not in the voice price list I fetched: UNVERIFIED | $0.0040 per minute, call refer $0.10 per refer | $0.0040 per minute |

SIP domains: limits quoted in a search result are 100 SIP domains per account or subaccount (UNVERIFIED on a primary page). Elastic SIP origination: up to ten origination URIs with priority and weight; bandwidth rule of thumb 100 kbps per simultaneous call.

When to choose: keep the PBX and need only PSTN connectivity, use Elastic SIP Trunking. Want Twilio to run call logic or register phones, use SIP Domains. Existing carrier contract you want to keep but with Programmable Voice features, use BYOC.

## 6. Recording and compliance

Sources: https://www.twilio.com/docs/voice/api/recording and https://www.twilio.com/docs/voice/twiml/record (2026-11-14).

- You need to comply with laws on consent to record; Twilio recommends legal counsel. Announce recording and, in two-party consent states, get consent.
- Pause and resume through REST (`Status=paused`, `PauseBehavior` `skip` or `silence`), so card digits or sensitive answers can be left out. "Call recordings aren't Payment Card Industry (PCI) compliant by default"; enable PCI Mode in the Console, after which native and marketplace transcriptions are unavailable (use `<Transcription>`).
- For HIPAA workflows Twilio requires at least HTTP authentication on media access; media URLs always require HTTP Basic auth with an API key.
- Retention: metadata is kept 40 days after deletion. Default retention of the recording itself: UNVERIFIED (not stated on the pages read).
- Encryption: Call Recording Encryption exists (the Recording page describes `encryption_details`).
- Dual-channel is the default for call and conference recordings. Price: recording $0.0025 per minute, storage $0.0005 per minute per month, transcription $0.0500 per minute (voice pricing page).
- Recording eligibility: Call Recordings and Storage, Dual-channel Recording and Call Transcription are on the HIPAA eligible list with an asterisk (follow Twilio's HIPAA architecture guide).

## 7. Concurrency and CPS

- CPS: "Calls are rate limited at the account level by Calls Per Second (CPS)." Calls over the limit are queued and run at the CPS rate. "Inbound calls and `<Dial>` calls are not limited by CPS." (https://www.twilio.com/docs/voice/api/call-resource.)
- Concurrency counts inbound and outbound calls together. Error 10004 "Call concurrency limit exceeded" has three causes: a trial account at its cap, an upgraded account without an approved Primary Customer Profile (Trust Hub) which keeps capacity limited, or another Twilio-defined limit. Fixes: upgrade, get an approved Business profile (removes the limited concurrency for eligible Voice accounts), or contact your account team or Support for more capacity (https://www.twilio.com/docs/api/errors/10004).
- Specific numbers and the February 3, 2026 rule (accounts upgraded after that date need an approved Business profile for unlimited concurrency; an approved Individual profile caps at 3 concurrent Programmable Voice calls; without a profile the cap is 2; trial 5 for Programmable Voice and 4 for Elastic SIP Trunking) came from search result summaries of two Help Center articles. UNVERIFIED on the primary page: the Help Center article returned 403 and the 10004 page does not list the numbers. Check your own account.
- Measured live 2026-11-14: a three-leg transfer hit 10004 on an upgraded account with no approved profile; a two-leg design worked. The Trust Hub Primary Customer Profile on the lab account is now twilio-approved (reported 2026-11-14), so the cap no longer applies on this account.
- Studio rate limits: 100 new inbound executions per second. Functions: 30 concurrent executions.
- Voice geo permissions block calls to unlisted countries (warnings 21215 for API, 13227 for Dial, 32205 for SIP trunking). Low-risk ranges are on by default and high-risk ranges are off, per a search summary of the Voice Dialing Geographic Permissions docs (https://www.twilio.com/docs/sip-trunking/voice-dialing-geographic-permissions; UNVERIFIED as a direct read).

## Likely follow-up questions at principal level

**Why did the transfer fail on the lab account and how would you avoid it for a customer?**
Concurrency cap (10004) on an upgraded account without an approved customer profile, made worse by a three-leg design. Advise submitting the Primary Customer Profile early, sizing peak concurrent legs including transfers, and asking for a limit increase before launch.

**How do you size concurrency for a contact center?**
Peak simultaneous calls times legs per call (caller plus agent plus any AI or recording legs). Agree the number with Twilio before launch; do not discover it from error 10004.

**Dial Client or Dial Sip for agents?**
Client if you can adopt the Voice SDK softphone (cheapest, tokens, screen-pop parameters). Sip if agents already have SIP phones or a PBX, with headers for context. Number only as a fallback.

**A caller hangs up while the agent whisper is playing?**
The child leg ends; the `<Dial action>` gets a non-completed status and your fallback TwiML runs. Always plan the no-answer branch.

**Recording in a healthcare contact center?**
Announce and get consent, use dual-channel, pause around sensitive capture, set retention and deletion, protect media URLs, and confirm the recording product is on the HIPAA list under your BAA.

**Elastic SIP Trunking or SIP Interface for a customer with a PBX?**
Trunking if the PBX keeps the logic and only needs a PSTN pipe. SIP Domains if you want Twilio to control the call or accept REGISTER from phones.

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/voice/twiml, /dial, /number, /client, /sip, /gather, /connect, /record, /redirect, /say, /enqueue
- https://www.twilio.com/docs/voice/api/call-resource
- https://www.twilio.com/docs/voice/api/recording
- https://www.twilio.com/docs/voice/api/sending-sip
- https://www.twilio.com/docs/sip-trunking
- https://www.twilio.com/docs/api/errors/10004
- https://www.twilio.com/en-us/voice/pricing/us
- https://www.twilio.com/content/dam/twilio-com/global/en/other/hipaa/pdf/HIPAA-Eligible-Services.pdf (June 30, 2026)
- Lab ledger and live measurements, 2026-11-14.
