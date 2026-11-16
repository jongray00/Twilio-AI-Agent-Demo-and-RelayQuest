# Webhooks, TwiML and status callbacks

Checked against Twilio pages on 2026-11-14. "Measured live" means seen on the Lakeshore/Riverside lab account on 2026-11-14.

## Say it in 30 seconds

Twilio does not run your logic. When a call or text arrives, Twilio makes an HTTP request to a URL you configured and asks "what now?". You answer with TwiML (XML instructions) and Twilio executes it. Each time a verb needs a decision (a Gather, a Dial ending), Twilio asks again. The REST API is the opposite direction: you call Twilio to start or change something. They combine: REST to start or modify a live call, TwiML to say what happens next. Twilio waits at most 15 seconds, then uses your fallback URL if you set one.

## 1. The request/response loop

- Twilio needs an internet-reachable URL (self-signed HTTPS certificates are refused). Source: https://www.twilio.com/docs/usage/webhooks/getting-started-twilio-webhooks (checked 2026-11-14).
- Some webhooks need a markup reply (TwiML for voice and messaging). Informational webhooks only need a plain `200 OK` (same page).
- Twilio sends parameters such as `CallSid`, `AccountSid`, `From`, `To`, `CallStatus`, `Direction`, `ParentCallSid`. Source: https://www.twilio.com/docs/voice/twiml (2026-11-14).
- TwiML runs top to bottom, one document at a time. A verb with an `action` URL hands control to the next document. `<Redirect>` transfers control and every verb after it is ignored (https://www.twilio.com/docs/voice/twiml/redirect, 2026-11-14).
- Content types `text/xml`, `application/xml`, `text/html` are read as TwiML. `text/plain` runs as TwiML if valid, otherwise it is read aloud. Audio types are played and the call then hangs up (https://www.twilio.com/docs/voice/twiml).
- Twilio cannot cache POST requests; use GET if you want static TwiML cached (same page).

Measured live (raw-code router, 2026-11-14): Twilio hit `/voice`, then the Gather `action` URL, each a separate HTTP round trip. Standard-tier call CAb50da5a6...: CRM lookup took 11 ms, the self-service SMS went from sent to delivered in about 3.6 s (Twilio number to Twilio number).

## 2. REST API versus TwiML

| | REST API | TwiML webhook |
|---|---|---|
| Who starts it | You call Twilio | Twilio calls you |
| Typical use | Place an outbound call, send an SMS, modify or end a live call, fetch logs | Decide what an inbound or answered call does next |
| Auth | API key + secret (or Account SID + Auth Token) over HTTPS | Twilio signs the request (X-Twilio-Signature), you verify |
| Shape | JSON resources | XML verbs |

How they combine:
- Outbound call: `calls.create(to, from, url)`. When the callee answers, Twilio requests `url` and runs the TwiML it returns. The `Twiml` parameter can carry inline TwiML (max 4000 characters, ignored if `Url` is also given). Source: https://www.twilio.com/docs/voice/api/call-resource (2026-11-14).
- Modify a live call: POST to `/Calls/{Sid}`. `Url` or `Twiml` (mutually exclusive) replaces what the call is doing. `Status=completed` ends it, `Status=canceled` cancels a ringing call (same page).
- The "background work" pattern: answer the webhook quickly with a holding message or a `<Redirect>`, do the slow work elsewhere, then call the REST API to push the call to new TwiML.

## 3. 200 OK, errors, and what Twilio does

- Voice: "Your application should respond to Twilio by returning Twilio Markup Language" (https://www.twilio.com/docs/usage/webhooks/voice-webhooks, 2026-11-14).
- Status callbacks: respond with `204 No Content` or `200 OK` with `Content-Type: text/xml` (https://www.twilio.com/docs/voice/twiml).
- If Twilio cannot retrieve or execute TwiML, it immediately requests the number's fallback URL and passes `ErrorCode` and `ErrorUrl` (https://www.twilio.com/docs/usage/security/availability-reliability, 2026-11-14). Error 11200 "HTTP retrieval failure" is the usual code; it can come from 4xx or 5xx responses (https://www.twilio.com/docs/api/errors/11200).
- Fatal-error behavior on timeouts: the availability page does not say in words that a slow server counts. Measured live, it does (see section 5).
- The Debugger lists errors Twilio finds sending a webhook. Voice request inspector logs are kept 30 days (https://www.twilio.com/docs/usage/webhooks/webhooks-faq).

## 4. Primary and fallback URLs

- Every number has a voice URL (primary) and a "Primary handler fails" field (fallback). SMS has the same pair. TwiML Apps and the Calls API accept `FallbackUrl`.
- Use a fallback on separate infrastructure: "Set a fallback URL on a separate server" is Twilio's own first use case.
- Measured live 2026-11-14: the number's fallback also covered a failed mid-call `<Gather action>` (call CA255cdfd5..., `ErrorUrl .../patient-id` in the fallback Function log). The docs did not say this; the wire did.
- Rule: do not host the fallback on the thing that failed. Ours is a Twilio Function, so it survives our server and tunnel dying.

## 5. The 15 second ceiling and connection overrides

Source: https://www.twilio.com/docs/usage/webhooks/webhooks-connection-overrides (2026-11-14).

- "Twilio imposes a hard upper timeout of 15 seconds on all call-related HTTP requests."
- Defaults: connect timeout 5000 ms, read timeout 15000 ms, total 15000 ms, retry count 1, retry policy `ct`.
- Overrides go in the URL fragment: `https://example.com/foo#ct=500&rt=1000&tt=15000&rc=2&rp=4xx,5xx,ct,rt`.

| Param | Meaning | Allowed |
|---|---|---|
| `ct` | connect timeout (ms) | 100 to 10000 |
| `rt` | read timeout (ms) | 100 to 15000 |
| `tt` | total time (ms) | 100 to 15000 |
| `rc` | retry count | 0 to 5 |
| `rp` | retry policy | `4xx`, `5xx`, `ct`, `rt`, `all` or a comma list |

- Applies to all product webhooks except Twilio Conversations and Twilio Frontline. Works in API resource properties and TwiML attributes.
- Overrides can only shorten the voice ceiling, which speeds up failover.
- Retried voice webhooks do not show as separate requests in the call's Request Inspector.
- Twilio does not retry partial responses.

Measured live 2026-11-14:
- AI webhook frozen (server stopped), call CA6d577e...: Twilio waited the full 15 s ("Configured tt is 15000ms and we attempted 1 time(s)"), logged 11200, then the number's fallback URL (a Twilio Function) answered and dialed staff.
- Server killed mid-conversation, call CA62040d... (inbound leg CAd2b4d2b6...): Twilio logged 64105 for the ConversationRelay WebSocket at the kill, then requested the `<Connect action>` URL, which timed out after 15 s (11200), then the fallback answered. The caller heard about 15 s of silence first. Planned fix: connection overrides on the action URL.
- Behind a Cloudflare tunnel a hung origin came back as a fast 502 from the proxy, so failover took about 7 s, not 15 s (call CA16f71ec8...). Do not assume a proxy preserves the 15 s behavior.

## 6. Retries differ by webhook type

| Type | What the docs say | Status |
|---|---|---|
| Voice webhooks | Default `rc=1`, `rp=ct`: one retry on connect failure; configurable with overrides; 15 s hard ceiling | Documented (overrides page) |
| Messaging webhooks (incoming message) | Overrides apply to "all product webhooks"; the fetched pages give no separate messaging default | UNVERIFIED: looked for a messaging-specific retry default on the overrides page, webhooks FAQ and availability page; none stated |
| Status callbacks (call and message) | Same override page; no separate retry statement found | UNVERIFIED: same search; one third-party guide claims status callbacks retry on timeout and cannot be configured, which contradicts the override docs |
| Event Streams webhook sink | At-least-once. Retries for up to four hours, exponential backoff with jitter. 429 and 5xx retry; other 4xx discard the event. Duplicates share the same event `id`. Out of order is possible | Documented (https://www.twilio.com/docs/events/event-delivery-and-duplication) |
| Event Streams sink timeout | A search snippet said 5 seconds | UNVERIFIED: the delivery page does not state a timeout |
| Orchestrator webhooks | Page does not cover retries or signing | UNVERIFIED: https://www.twilio.com/docs/conversations/orchestrator/webhooks is silent |

Practical rule: assume any webhook can arrive more than once and out of order.

## 7. Idempotency

- Twilio's webhook security guide: "Twilio sends each webhook at least once. Due to retries on failures, Twilio might send duplicates." Track processed IDs (https://www.twilio.com/docs/usage/api-security-reference-guide/webhook).
- Header: use `I-Twilio-Idempotency-Token` "to distinguish retry attempts" (overrides page). That page documents the header name only; it does not describe how the token is generated. Treat it as "same token = same attempt chain".
- Practical keys: `CallSid` plus `CallStatus` for status callbacks, `MessageSid` plus `MessageStatus` for message callbacks, Event Streams `id`.
- Idempotent writes in your own handlers (our `book_slot` tool is idempotent for this reason).

## 8. Async work: why you must not block the response

- Twilio's guide: return `200` immediately after validating, queue long work (email, DB writes, external API calls) to background workers (webhook security reference above).
- Voice is worse than messaging: the caller hears silence while you think, and past 15 s the call fails over.
- Studio's Run Function and Make HTTP Request widgets time out at 10 s and take the Fail branch (https://www.twilio.com/docs/studio/widget-library/run-function).
- Pattern: answer fast with TwiML, start the slow work in a background task, then either send an SMS by REST or push the live call to new TwiML with a REST update or a `<Redirect>`.
- In the Lakeshore classic router the confirmation SMS is sent in a FastAPI BackgroundTask so the TwiML returns immediately.

## 9. Status callbacks and call state events

Events you can subscribe to: `initiated`, `ringing`, `answered`, `completed` via `StatusCallbackEvent` on the Call resource or `statusCallbackEvent` in TwiML. Default is `completed` only. `answered` also causes an `in-progress` status. (https://www.twilio.com/docs/voice/api/call-resource, https://www.twilio.com/docs/voice/twiml/number, 2026-11-14.)

Call status values: `queued`, `ringing`, `in-progress`, `completed`, `busy`, `failed`, `no-answer`, `canceled`. Cancel while still `queued` fires no callbacks.

Which events fire where:
- Inbound call to your number: measured live, only `completed` arrived (number StatusCallback and Event Streams alike). The initiated, ringing and answered events are for outbound calls and Dial legs.
- Outbound call created by REST: all four if requested.
- Dial legs: `<Number>`, `<Client>` and `<Sip>` nouns accept `statusCallback` plus `statusCallbackEvent` with the same four values. `<Dial action>` gets `DialCallStatus` (`completed`, `answered` for conferences, `busy`, `no-answer`, `failed`, `canceled`), `DialCallSid`, `DialCallDuration` when the dialed call ends.
- The child leg is its own Call with its own SID and `ParentCallSid` pointing at the inbound leg.
- Per-verb detail beyond this: UNVERIFIED for `<Conference>` and `<Queue>` callbacks (not fetched).

## 10. Event Streams versus status callbacks

- Status callbacks: per-resource URL you set (number, call, TwiML attribute). Form-encoded. Limited to that object's lifecycle.
- Event Streams: one subscription across the account. Sinks are Kinesis, webhook, or Segment (the sink page contradicts itself on whether Segment is available: UNVERIFIED which sink types are live). Payload is a JSON array of CloudEvents. Covers Studio, voice call progress, messaging, TaskRouter, Verify, errors and more. Webhook deliveries are signed with a `bodySHA256` query parameter.
- Measured live: Event Streams arrives seconds late and out of order, so sort by CloudEvent `time` and poll by arrival sequence. Event Streams voice events wrap the original status callback request under `data.request.parameters`.
- Cost: a search result states no separate per-event charge, only the underlying products. UNVERIFIED on the primary page: look for an Event Streams pricing page, none fetched. The ledger and PRICING-SNAPSHOT list it as "no listed charge".
- Rule of thumb: status callbacks for per-call control logic, Event Streams for analytics and a cross-product live feed.

## Likely follow-up questions at principal level

**A customer's webhook handler takes 20 s. What do you tell them?**
It will fail. Voice is capped at 15 s, and past that Twilio uses the fallback. Return fast, do the work in a background worker, and push the result by REST update or SMS. For Studio, the 10 s limit on widgets applies too.

**How do you design for the customer's server being down?**
Fallback URL on separate infrastructure (a Twilio Function), shortened timeouts via `#ct`/`#tt`, a human route in the fallback, and an alert on `ErrorCode`/`ErrorUrl`. We proved the fallback on four failure modes.

**Why shorten timeouts if 15 s is already a ceiling?**
Because 15 s of silence is a long time on a phone. Shorter `tt` plus `rc=0` fails over sooner. Trade-off: a transient blip now causes a failover where a retry would have saved the call.

**What happens if the handler returns a 4xx?**
Treated as an error (11200 is documented for 4xx or 5xx); the fallback is requested. Retry on 4xx only happens if you add it to `rp`.

**How do you stop duplicate bookings from retries?**
Idempotency keys on writes (CallSid plus step, MessageSid, Event Streams `id`), and 200 on duplicates for Event Streams or it keeps retrying.

**Status callbacks or Event Streams for a contact center dashboard?**
Event Streams for a cross-product feed and fewer per-resource URLs, accepting at-least-once and out-of-order delivery. Status callbacks where the handler needs to act on one call right now.

**Scale?**
Twilio signs from a pool of IPs with no fixed range, so allowlisting is weak; validate signatures and, if needed, put a load balancer in a DMZ (https://www.twilio.com/docs/usage/webhooks/webhooks-faq). Voice CPS and concurrency limits are in VOICE-ARCHITECTURE.md.

## Sources (all checked 2026-11-14)

- https://www.twilio.com/docs/usage/webhooks/webhooks-connection-overrides
- https://www.twilio.com/docs/usage/webhooks/webhooks-faq
- https://www.twilio.com/docs/usage/webhooks/getting-started-twilio-webhooks
- https://www.twilio.com/docs/usage/webhooks/voice-webhooks
- https://www.twilio.com/docs/usage/security/availability-reliability
- https://www.twilio.com/docs/usage/api-security-reference-guide/webhook
- https://www.twilio.com/docs/voice/twiml
- https://www.twilio.com/docs/voice/twiml/redirect
- https://www.twilio.com/docs/voice/twiml/dial and /number
- https://www.twilio.com/docs/voice/api/call-resource
- https://www.twilio.com/docs/api/errors/11200
- https://www.twilio.com/docs/events/event-delivery-and-duplication
- https://www.twilio.com/docs/events/event-streams/sink-resource
- https://www.twilio.com/docs/studio/widget-library/run-function
- Lab: LEDGER.md and docs/FAILURE-DEMO.md in the Riverside lab, plus the two live results from 2026-11-14 named above.
