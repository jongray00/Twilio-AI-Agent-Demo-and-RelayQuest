# Twilio docs relied on

Read on 2026-11-10 with WebFetch. Docs win over the kit prompt. Nothing here was verified
against live Twilio traffic; see "Unconfirmed" at the end.

## Pages

- Message resource (create a message, params, statuses, Python example):
  https://www.twilio.com/docs/messaging/api/message-resource
- Webhook security, X-Twilio-Signature, RequestValidator, port handling:
  https://www.twilio.com/docs/usage/security
- Incoming message webhook fields:
  https://www.twilio.com/docs/messaging/guides/webhook-request
- Outbound status callbacks (MessageSid, MessageStatus, ErrorCode, no ordering guarantee):
  https://www.twilio.com/docs/messaging/guides/track-outbound-message-status
- TwiML MessagingResponse / Message:
  https://www.twilio.com/docs/messaging/twiml
- Advanced Opt-Out (default STOP keywords, OptOutType, Twilio replies itself):
  https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
- ConversationRelay TwiML (attributes, Parameter, Connect action, action callback params):
  https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
- ConversationRelay WebSocket messages (setup, prompt, interrupt, dtmf, error, text, end):
  https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
- ConversationRelay onboarding (handshake signature validation, wss URL):
  https://www.twilio.com/docs/voice/conversationrelay/onboarding
- ConversationRelay best practices (stream tokens, last=true on the final token, normalize text):
  https://www.twilio.com/docs/voice/conversationrelay/best-practices
- Call recordings over REST (create on a live call, media URL, auth):
  https://www.twilio.com/docs/voice/api/recording
- Call resource (create an outbound call):
  https://www.twilio.com/docs/voice/api/call-resource

The official Python/FastAPI tutorial could not be read: the blog URL and the
`twilio-samples/cr-demo-python` repo both returned 404 from this machine. The onboarding page
links to that repo but contains no FastAPI code. The WebSocket handler here follows the message
tables in the docs instead.

## Decisions taken from the docs

- Signature: HMAC-SHA1 over the full URL plus sorted POST params. The URL is rebuilt from
  `PUBLIC_BASE_URL` + request path + query. Form bodies are parsed by hand (python-multipart is
  not installed). Fails closed (503) when `TWILIO_AUTH_TOKEN` is unset.
- STOP: Twilio answers opt-out keywords itself and says not to send another message, so the TwiML
  reply is empty. We still write a `Consent(granted=False, source="sms_stop")` row. Twilio's default
  opt-out list includes CANCEL, so a patient texting the word "cancel" is opted out by Twilio before
  our webhook sees it; the reminder tells patients to reply X to cancel.
- Status callbacks arrive out of order, so a status never moves backwards (queued < sending <
  sent < delivered; failed and undelivered are terminal). `undelivered` and `failed` emit
  `fallback.voice`.
- Messaging Service send: `messaging_service_sid=` plus `status_callback=`; initial status is
  `accepted` or `queued`.
- Conversation Relay TwiML: `<Connect action=".../after-relay"><ConversationRelay url="wss://..."
  welcomeGreeting=... interruptible="any" dtmfDetection="true">` with `<Parameter>` children, which
  arrive in `setup.customParameters`.
- Outbound text messages: `{"type":"text","token":...,"last":false}` while streaming, then
  `{"type":"text","token":"","last":true}`. `end` carries `handoffData` as a STRING (JSON-encoded);
  it comes back on the `<Connect action>` request as `HandoffData`.
- Interrupts: `utteranceUntilInterrupt` is what the caller heard; history is trimmed to it.
- Recording: `POST Calls/{sid}/Recordings` with dual channels; media downloaded as `.mp3` with
  basic auth (API key pair per the docs; account SID + auth token also works as basic auth).
- Outbound call: `calls.create(to, from_, url, time_limit=600)`; `time_limit` is a hard cap so a
  test call cannot run unattended.

## Unconfirmed (needs a real payload)

- Which URL form signs the ConversationRelay WebSocket handshake. `signature.ws_candidate_urls`
  accepts the wss form and the https form, each with and without a trailing slash.
- Whether `StatusCallback` bodies include `To` (we do not depend on it) and `ErrorCode` name casing.
- The exact `setup` keys when a call is outbound (`direction` values, `from`/`to` swap). The app
  passes the patient number and conversation id as `<Parameter>`s instead of relying on them.
- Whether Twilio finishes speaking queued tokens before honoring `end`. The handoff `<Say>` in
  `/twilio/voice/after-relay` therefore repeats the 911 advisory for urgent handoffs.
- `OptOutType` casing on the inbound webhook (we upper-case it).
- Fixtures in `backend/tests/twilio/fixtures/` are built from doc field names, not captured live.
