# Visitor spike results (Task 1 gate), 2026-11-14

Three live checks before building the visitor path. All three are CONFIRMED on the upgraded
account. Three real calls in total, all browser clients (no phone numbers dialed, no SMS), all
ended and verified over REST.

Setup used by the spikes (kept, not throwaway):

- TwiML App "Lakeshore visitor" `AP8909c43a78716f116dd0f8480ed8dfe8`: voice URL
  `<PUBLIC_BASE_URL>/twilio/tac/twiml` (POST), voice fallback
  `https://lakeshore-router-6595-dev.twil.io/fallback` (POST). Created or updated by name in
  `scripts/sync_all.py` step `twiml-app`, which writes `TWILIO_TWIML_APP_SID`.
- Conversations service "Lakeshore visitor chat" `IS25f5572fb09345488fdccc1c7a824071`, created or
  found by name in the same step, which writes `TWILIO_CONVERSATIONS_SERVICE_SID` (it was unset
  on this account before today).
- Automated browser caller `web/scripts/visitor-call.mjs` (headless system Chrome, fake
  microphone playing a `say`-made WAV). Reuse it in Tasks 6, 11, 15 and 18.

## S1: browser identity through TAC: CONFIRMED

Calls: `CAa4791323787d881a9b84cbebb87bf2c4` (46 s) and `CA2b5ecd9bcc07dcaf2d621c8843de8922` (40 s),
both from identity `visitor_spike01`.

- TAC answers a Voice SDK call routed by the TwiML App. Backend log, call 1:
  `SPIKE inbound_twiml call=CAa479... from='client:visitor_spike01' to='' direction='inbound'`,
  then `POST /twilio/tac/twiml 200` and `WebSocket /twilio/tac/ws [accepted]`.
- `from_number` reaching `inbound_twiml` is `client:visitor_spike01`; `To` is the empty string.
  `start_call` finds no patient for that address and uses the generic greeting.
- Orchestrator creates a conversation and a Memory profile for the client address:
  `on_message ... conv=conv_conversation_01m7efg5g9ebxbkt2mg2r2zp40 author='client:visitor_spike01'
  profile_id='mem_profile_01m7efg5axfz084ph0p3f7tssm' memory=obs=0 sum=0 comm=0`.
  The profile read back over the Memory API has traits `{"Contact":{"phone":"client:visitor_spike01"}}`.
- Memory extraction ran about 90 s after call 1 ended (observations created 02:11:52Z), including
  "Prefers morning appointments" and "Asked for clinic hours".
- Second call from the same identity matched the same profile and Memory arrived non-null with
  content: `on_message call=CA2b5e... profile_id='mem_profile_01m7efg5axfz084ph0p3f7tssm'
  memory=obs=4 sum=0 comm=0`, and the console event `memory.recalled {"count": 4, "kind": "summaries:0"}`
  was emitted for `call-CA2b5ecd9bcc07dcaf2d621c8843de8922`. The second call also landed in the
  same Orchestrator conversation id as the first (GROUP_BY_PROFILE, conversation not yet closed).
- Speech recognition of the fake-microphone WAV works: call 1 transcribed "My name is Sam Rivera.",
  "And I prefer morning appointments.", "What are your clinic hours?".

Consequence: Task 4 can promise real Twilio Memory per visitor, keyed on `client:visitor_<id>`.
Notes for Tasks 4 and 5:
- Ava's current unsigned-caller prompt refused to use what Memory recalled ("I can't share any
  details until I verify who you are"), so the visitor prompt must say how recalled Memory may be
  used for a visitor.
- Extraction needs roughly 1.5 to 2 minutes after a call ends; a visitor redialing at once may get
  `obs=0`.
- The caller's sentence arrives as several prompts when it has pauses; the earlier partial turns
  are cancelled (empty agent text in `voiceturn`). Expected ConversationRelay behavior, not a bug.

## S2: redirect a live call into a Studio flow: CONFIRMED

Call: `CA5ff650c0aa35d4ccc5c48703c7e6bfe9` (25 s), identity `visitor_spike02`. Throwaway flow
`FWb724c5a4f9d7d3ebcc88507c8ef519fd` (Trigger incomingCall, then one say-play), deleted afterward.

- The visitor asked for the front desk; Ava called the handoff tool and said "I'm connecting you
  with our front desk now."; ConversationRelay ended and Twilio requested the `<Connect action>`:
  `SPIKE after_relay call=CA5ff... spike='studio' from='client:visitor_spike02' status='in-progress'
  handoff='{"reason": "Caller requested a person at the front desk", ...}'`, then
  `POST /twilio/tac/after-relay?spike=studio 200`.
- That response was `<Redirect method="POST">https://webhooks.twilio.com/v1/Accounts/<AC>/Flows/<FW></Redirect>`.
  Studio ran on the in-progress call: execution `FNf9b11078a51fab0d4ca8933a95c45307`, status
  `ended`, steps `incomingCall Trigger -> say_line`, `audioComplete say_line -> Ended`. The flow
  ending hung up the call (the browser saw a remote disconnect at 26 s).
- `trigger.call` from the execution context:
  `{"CallSid": "CA5ff650c0aa35d4ccc5c48703c7e6bfe9", "From": "client:visitor_spike02", "To": "",
  "Caller": "client:visitor_spike02", "Called": "", "Direction": "inbound",
  "CallStatus": "in-progress", "ApiVersion": "2010-04-01"}`.

Consequence: Task 6 builds the real front desk Studio flow and Task 5 redirects into it with
`<Redirect>` to the flow webhook URL. The flow can identify the visitor from
`{{trigger.call.From}}` (`client:visitor_<id>`) and the call from `{{trigger.call.CallSid}}`;
`To` is empty, so nothing in the flow may depend on it. `HandoffData` is not passed into the
flow; if the flow needs the handoff reason it fetches it from the backend by CallSid or visitor id.
Note: the per-call `action_url` override in the TAC `on_inbound_call_twiml` customizer works
(that is how the spike flag reached `after_relay`), which is a clean way to give visitor calls
their own action URL.

## S3: Conversations chat for a `visitor_` identity: CONFIRMED

No call. Conversation `CH964853939c0743c081b2b8a68f17a221` (deleted afterward) opened with
`gateway.open_conversation("visitor_spike01", web.webhook_url(), ...)`; token from
`web.mint_token("visitor_spike01")` (ChatGrant + VoiceGrant).

- `TWILIO_CONVERSATIONS_SERVICE_SID` was not set on the upgraded account. It is now set
  (`IS25f5572fb09345488fdccc1c7a824071`) by `scripts/sync_all.py`.
- Headless Chrome with `@twilio/conversations` 3.0.1 initialized as identity `visitor_spike01`
  and sent a message (index 0, author `visitor_spike01`).
- The conversation-scoped onMessageAdded webhook fired for that author:
  `POST /twilio/web/conversations-webhook?t=<key> 200`. Today's handler answers
  `{"ignored": true}` because it only maps `patient_<id>` authors; Task 3/4 add the visitor
  mapping.

Consequence: Task 3 can reuse `open_conversation` and `mint_token` unchanged for visitors.

## Call ledger

| CallSid | From | Duration | Status | end_time (UTC) |
|---|---|---|---|---|
| CAa4791323787d881a9b84cbebb87bf2c4 | client:visitor_spike01 | 46 s | completed | 2026-11-15 02:10:46 |
| CA2b5ecd9bcc07dcaf2d621c8843de8922 | client:visitor_spike01 | 40 s | completed | 2026-11-15 02:13:22 |
| CA5ff650c0aa35d4ccc5c48703c7e6bfe9 | client:visitor_spike02 | 25 s | completed | 2026-11-15 02:14:04 |

No Monitor alerts on the account since 02:00 UTC. Memory profiles for `client:visitor_spike01`
and `client:visitor_spike02` remain in the synthetic demo store.

## Docs relied on

- Application (TwiML App) resource fields: https://www.twilio.com/docs/usage/api/applications
- Studio Trigger widget, flow webhook URL, `trigger.call` fields:
  https://www.twilio.com/docs/studio/widget-library/trigger-start
- ConversationRelay `<Connect action>` callback (HandoffData, CallStatus):
  https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
- Redirecting an in-progress call to the flow webhook URL is not described on those pages; it is
  the pattern TAC 2.5.0 itself uses (`tac/tools/handoff.py: studio_voice_handoff_url`), and S2
  shows it working live.
