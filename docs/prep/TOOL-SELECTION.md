# Choosing the right Twilio tool

Checked 2026-11-14.

## Say it in 30 seconds

Pick by who owns the logic and how often it changes. Studio is the visual flow builder for ops-owned, frequently changing call and message flows. Functions are small Twilio-hosted JavaScript handlers that glue Studio or webhooks to your systems. Your own server with the SDK gives full control when logic is complex, stateful or already exists in code. Raw primitives (TwiML, Media Streams) are for custom audio pipelines. ConversationRelay, TAC and Studio's ConversationRelay widget are the quickest route to an AI voice agent. Flex is the answer when the real need is a human contact center.

## 1. The options in one table

| Option | You write | Twilio hosts | Best for | Watch out for |
|---|---|---|---|---|
| Studio | Flow in the visual builder (or JSON) | Flow, execution state | Ops-owned IVR and routing that changes often | Limits below; logic gets hard to read past a few dozen widgets; 10 s per outbound request |
| Functions (Serverless) | Node.js handlers | Runtime | Thin glue: lookups, webhooks, fallback, signature-checked endpoints | 10 s execution, 30 concurrent per account |
| Your server + SDK | Any language | Nothing (you host) | Complex or stateful logic, existing services, own CI/CD and observability | You own uptime, TLS, signature checks, scaling |
| Raw TwiML and Media Streams | Webhook returning XML, or a WebSocket audio server | The call, the media edge | Custom audio: your own STT, TTS or speech-to-speech model | You own latency and audio handling |
| ConversationRelay | A WebSocket server that exchanges text | STT, TTS, interruption, PSTN | Voice agents on your LLM and tools | Per-minute fee on top of voice; provider choices set by Twilio |
| Twilio Agent Connect (TAC) | An `on_message_ready` handler | Channels, session, memory retrieval, handoff plumbing | Multi-channel agents with memory | Orchestrator and Memory are not HIPAA eligible (see HIPAA-AND-DATA.md) |
| Flex | Config plus plugins | Agent desktop, TaskRouter | Human agents, queues, supervisors | A contact-center project, not a quick add-on |

## 2. Studio

- Widget limits (https://www.twilio.com/docs/studio/user-guide/studio-faq, 2026-11-14): 2,000 widgets per flow including subflows; an execution ends after 1,000 steps; an execution ends after 30 days; the same widget running 10 times in a row stops the execution; Liquid loops 15 iterations; each outbound request from Make HTTP Request and Run Function is limited to 10 seconds.
- Rate limits per account: 100 new inbound executions per second (voice, message, classic conversation), 20 new outbound executions per second (REST API). Over the limit returns 429; inbound overages invoke the number's fallback URL. Increases through Support.
- Price: "starts at $0.0025 per flow execution" (https://www.twilio.com/en-us/pricing, 2026-11-14, "current as of October 2026"). Free tier of 1,000 executions per month appeared in a search result for a Support article; UNVERIFIED because the Support page returned 403 to the fetch tool and the pricing page lists no free Studio tier.
- Studio drops control when a widget returns custom TwiML; the TwiML Redirect widget returns control (Run Function page).
- Measured live: a split `match` transition with no `next` fell through to `noMatch`. Always give match a next. Studio also received an empty HTTP 200 when a Function returned a 502, so return explicit business results (`{"tier":"records_down"}`) rather than error codes.

### Make HTTP Request versus Run Function

Measured live 2026-11-14 with flow `lakeshore-router-http`: the Make HTTP Request widget cannot send headers (docs: "does not support headers to be passed along with a request"). Credentials in the URL (`https://user:key@host/...`) were not sent: the CRM logged a request with no Authorization header and answered 401. The only working option was the widget's HTTP Parameters, which put the key in the query string, where it appeared in the backend's access log (`GET /twilio/crm/accounts/1003?records_key=... 200`) and sits in plain text in the flow definition. That is the concrete reason the contact router uses Run Function: the Function holds the key as an environment variable, sends it as a header, shapes the response to a tier, and has its own 4 s abort under Studio's 10 s limit.

Sources: https://www.twilio.com/docs/studio/widget-library/http-request and /run-function (2026-11-14).

| | Make HTTP Request | Run Function |
|---|---|---|
| Calls | Any URL | A Public or Protected Function (Service and Environment selectable) |
| Auth | Basic auth in the URL (`https://user:password@host`), or "Authenticate With Twilio" only for Twilio API URLs. Custom headers are not supported | Twilio signs the request; a Protected Function rejects anything else |
| Parameters | Request body (Liquid) and HTTP parameters | Key/value parameters landing on the Function's `event` |
| Response shaping | Only `application/json` objects parse into `widgets.NAME.parsed`; arrays must be wrapped; 64 KB max | Same, plus `x-twilio-function-concurrency` header |
| Timeout | 10 s, then Fail | 10 s, then Fail |
| Errors | 2xx success; 3xx redirects followed; 4xx or 5xx go to Fail | `2xx` or `3xx` success; otherwise Fail |
| Custom TwiML | Not supported | Studio gives up call control |

Rule: use Make HTTP Request for a simple, public-or-basic-auth JSON call. Use Run Function when you need headers, secrets, response shaping, retries or to keep a key out of the flow. Our design does the lookup in a Function so the CRM key stays in Function environment variables, and every failure maps to a business tier that routes to a human.

## 3. Functions and the Serverless Toolkit

Limits (https://www.twilio.com/docs/serverless/api and /functions-assets/faq, 2026-11-14):
- Execution time 10 seconds; beyond that the Function is terminated and the client gets HTTP 504 (request-flow page).
- 30 concurrent executions per account; more get 429. Raise through Support. The `x-twilio-function-concurrency` response header shows current load.
- 50 Services per account; 100 Function versions per Build; 512 MB build size (dependencies only); logs retained 30 days.
- Request 1 MB and response 4 MB cap; only GET, POST, OPTIONS.
- Memory limit: UNVERIFIED (looked for it on the API limits, FAQ and request-flow pages; none states it).
- Cold starts: UNVERIFIED in the docs (none of those pages cover them). Measured live: signed curl cold 1.8 s, warm 0.4 to 0.6 s, including a hop to our tunnel.
- Price: $0.0001 per invocation, first 10,000 per month free (https://www.twilio.com/en-us/serverless/pricing, "current as of October 2026").

Environments and variables (https://www.twilio.com/docs/serverless/functions-assets/functions/variables):
- Same variable names per Environment (dev, stage, prod) with different values. Variables are encrypted and the preferred place for keys.
- Updating a variable takes effect on the next execution without a redeploy. Limits: 255 characters per variable in the V2 console, 450 bytes via the Toolkit or API; about 3 KB combined JSON. Oversize makes deploys fail.
- Measured live: `twilio serverless:deploy` re-applies the project's `.env` file, so any script that changes variables must also rewrite that file.
- Toolkit: a CLI plugin or the standalone `twilio-run`; Twilio says it does not support the Toolkit "through our official support channels" and points to GitHub (https://www.twilio.com/docs/labs/serverless-toolkit). That matters when you recommend it to a regulated customer.
- CI/CD guidance: UNVERIFIED (the CI/CD guide URL I tried returned 404). The shape is: deploy with an API key held as a pipeline secret, one Environment per stage, variables from the pipeline.
- Visibility: public, protected, private (SIGNATURE-AND-SECURITY.md section 7).

## 4. When Studio, Functions, or your own server?

| Question | Studio | Functions | Own server |
|---|---|---|---|
| Who owns the logic | Ops or contact-center admins | Developers, small scope | Engineering team |
| Change frequency | Several times a week | Occasionally | Release train |
| Latency | Each widget adds execution overhead; measured 312 ms keypress to routed tier including a Function | 0.4 to 0.6 s warm measured | Whatever you build; keep first TwiML under a second |
| Compliance | Studio and Functions are on the HIPAA eligible list (June 30, 2026 edition; Studio carries an asterisk meaning follow Twilio's architecture guide) | Same | Your own controls and BAA coverage |
| Scale | 100 inbound executions per second default | 30 concurrent | Your autoscaling |
| Testing | Console debugger, limited unit tests | Unit-testable JS | Full test suite and CI |
| Portability | Twilio-specific | Twilio-specific | Portable |

Decision shortcuts:
- Menu tree that business staff will edit: Studio, with Functions for lookups.
- One webhook with a database behind it: your own server.
- Needs a guaranteed fallback when your server is down: a Twilio-hosted Function or TwiML Bin as the number's fallback URL.
- Real-time AI conversation: ConversationRelay (or TAC) on your own server; Studio can start the session (next section).

## 5. Turnkey AI choices

- ConversationRelay: Twilio does STT, TTS, barge-in and turn handling; you receive text over a WebSocket and send text back. Details in MEDIA-STREAMS-VS-CONVERSATIONRELAY.md.
- Studio ConversationRelay widget (https://www.twilio.com/docs/studio/widget-library/run-conversationrelay): properties are WebSocket URL (`wss://`, you host it), optional Welcome Greeting, Custom Parameters, Language Code, TTS Provider, Voice, Speech Model, Transcription Provider, and AI Hints. Outputs: Success (session ended normally) and Failed (connection or protocol problem). Handoff data from the End message is available as `{{widgets.NAME.HandoffData}}`. The flow pauses while the session runs. Studio does not provide the WebSocket server and ConversationRelay does not integrate directly with LLM providers. The page notes not every TTS or transcription provider is guaranteed PCI compliant.
- TAC: the abstraction above that, covered in TAC-ORCHESTRATOR-MEMORY.md.
- Trade: the widget gives you the fastest start and an ops-editable handoff, but fewer attributes than hand-written TwiML (for example `interruptible`, `partialPrompts`, `dtmfDetection` are not listed as widget fields) and no memory layer.

## 6. Flex

- Flex is a "digital engagement center" for sales and support teams (https://www.twilio.com/docs/flex). Related product: TaskRouter for routing.
- Pricing (https://www.twilio.com/en-us/pricing, 2026-11-14): "Start with 5,000 hours free", then $1 per active user hour or $150 per named user per month. TaskRouter: first 100 tasks per month free, then $0.06 per task.
- On the HIPAA list: Flex channels, Flex UI, Proxy, TaskRouter, Flex Insights (June 30, 2026 edition).
- Choose it when humans handle a meaningful share of volume and you need queues, skills, supervisors and a desktop. Do not choose it only to transfer to one person; that is a `<Dial>` or a Studio Connect Call To.

## 7. Discovery questions before recommending

1. Who edits call flows after launch: engineers or operations?
2. How many calls and messages per month, and what is the peak minute?
3. What are the uptime and failover expectations, and what must the caller hear when your system is down?
4. Is PHI or card data in scope? Which products have a BAA or PCI mode in play?
5. Do you already have an LLM provider and a contract that covers PHI?
6. What systems must the flow call (CRM, EHR), and what are their latency and rate limits?
7. Which channels: voice only, or voice plus SMS and WhatsApp?
8. Is there an existing contact center or SIP infrastructure to keep?
9. What does a good handoff to a human look like, and what context must arrive with it?
10. Who is on call, and how will you observe and alert on this?
11. Current numbers: are they local, toll-free or short code, and are they registered for A2P?
12. What is the budget per call or per interaction?

## Likely follow-up questions at principal level

**Studio always, or code?**
Studio wins on speed to change and ownership by non-developers. It loses when logic is branching, stateful or needs real tests. A hybrid is common: Studio for the call skeleton, Functions or your API for decisions.

**What breaks first at scale in Functions?**
Concurrency: 30 per account by default, 429 beyond. For a high-volume voice entry point put the decision logic on your autoscaled service and keep Functions for fallback and glue, or ask Support for a higher limit.

**Cost of a Studio-based router versus code?**
Studio adds $0.0025 per execution plus Function invocations at $0.0001 after the free tier; your own server adds hosting. At low volume Studio is cheaper to run than to staff. At millions of executions compare against hosting plus engineering time.

**How do you give an ops team safe self-service?**
Studio flow with versioned publish, Run Function for anything sensitive, a fallback Function outside Studio, and the Debugger plus Event Streams for visibility.

**Where does the 10 s limit hurt?**
Slow CRM or EHR calls. Use a short timeout inside the Function (ours uses 4 s), return a business result such as `records_down`, and route to a human.

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/studio/user-guide/studio-faq
- https://www.twilio.com/docs/studio/widget-library/http-request
- https://www.twilio.com/docs/studio/widget-library/run-function
- https://www.twilio.com/docs/studio/widget-library/run-conversationrelay
- https://www.twilio.com/docs/serverless/api
- https://www.twilio.com/docs/serverless/functions-assets/faq
- https://www.twilio.com/docs/serverless/functions-assets/functions/request-flow
- https://www.twilio.com/docs/serverless/functions-assets/functions/variables
- https://www.twilio.com/docs/labs/serverless-toolkit
- https://www.twilio.com/docs/flex
- https://www.twilio.com/en-us/pricing and https://www.twilio.com/en-us/serverless/pricing
- HIPAA Eligible Services PDF (last updated June 30, 2026), https://www.twilio.com/content/dam/twilio-com/global/en/other/hipaa/pdf/HIPAA-Eligible-Services.pdf
- Lab ledger measurements, 2026-11-14.
