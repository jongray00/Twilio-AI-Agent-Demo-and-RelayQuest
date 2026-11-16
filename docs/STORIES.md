# STAR stories from the build

Short, specific, true. Each is from the ledgers or from live tests on 2026-11-14. Use a different story per
interviewer. Twilio values in brackets. Practise saying each in under 90 seconds.

## 1. The 403 on a correctly signed request [owner, write it down]
- Situation: my webhook rejected a request Twilio had signed correctly, right after a restart.
- Task: find why signature validation failed when the token and the code had not changed.
- Action: computed the HMAC by hand for both URLs. The server had started before the startup script wrote
  the new tunnel URL, so it validated against the old hostname. Reordered the script: tunnel first, write
  the URL, then start the server. Wrote a worked example (docs/SIGNATURE-EXAMPLE.md).
- Result: fixed in one change, and it is the most common real-world signature failure: a proxy or load
  balancer changes the URL the app sees. I now ask every customer "what URL does Twilio call, exactly?"

## 2. The records outage that texted a blank link [wear the customer's shoes]
- Situation: during a failure test, the records API was down and a patient got an SMS with no link.
- Task: make a records outage safe for the caller.
- Action: traced it. The Function returned an HTTP 502, Studio received an empty 200, the split took the
  default path. Changed the Function to return a business result (`crm_down`) and routed that and any
  unknown result to a person.
- Result: the live retest went to staff. Lesson for customers: design the failure path toward a human,
  and do not rely on transport errors reaching a low-code tool intact.

## 3. Fifteen seconds of silence [draw the owl, curious]
- Situation: I killed the AI server mid-call to prove the fallback. It worked, but the caller heard about
  15 s of silence first.
- Task: understand where those seconds came from and shorten them.
- Action: read the Call Events: WebSocket error 64105, then Twilio waited the full 15 s on the dead action
  URL before the fallback. Added connection overrides to the action URL (`tt=5000`). Retested with a dead
  server (fallback in under a second) and a frozen one (Twilio logged "Configured tt is 5000ms").
- Result: measured, not assumed. The frozen test also showed a gap: a hung app keeps the WebSocket open,
  so production needs an app-side watchdog. I wrote that into the CIO recommendation.

## 4. The Verify code a robot could not read [builder, positron]
- Situation: I wanted every AI test fully automated, but a scripted caller cannot read an SMS, and Verify
  SMS to a Twilio number was filtered (30038).
- Task: prove the real Verify path end to end with no human.
- Action: sent the code by Verify voice call to a test line that listens. First tries heard one digit:
  Verify first asks you to press a random digit. Taught the test line to hear "press N", press it, then
  capture the code, and had the scripted caller speak it to the agent.
- Result: `verify.checked approved` on a live call, and the booking call after it committed the change.
  Two facts learned that no doc page put side by side: 30038 for OTP to Twilio numbers, and the
  press-to-hear guard on voice.

## 5. The Studio widget that could not send a header [wear the customer's shoes]
- Situation: a common question is "why not call our API straight from Studio?"
- Task: show the trade-off with evidence, not opinion.
- Action: built the same lookup with Make HTTP Request. It cannot send headers; URL credentials were not
  sent; the only working option put the API key in the query string, and it showed up in the server's
  access log.
- Result: a concrete reason to put a Function in the middle (secret in an environment variable, header,
  shaped response, own timeout). Customers remember the log line.

## 6. The AI that said "texted" when it had not [owner]
- Situation: on a live booking call the agent told the caller "I've texted you the confirmation". No SMS
  had been sent: the confirmation tool on a call only recorded it.
- Task: make what the agent says match what the system does.
- Action: on a call, the confirmation now goes out as a real SMS through the consent check, with a status
  callback.
- Result: lesson for AI agents: tool results must reflect real side effects, or the model will promise
  things that did not happen. I check every "done" phrase against an event.

## 7. Two replies to one text [curious]
- Situation: the agent answered one patient text twice.
- Action: a text between two Twilio numbers exists as two Message records (outbound and inbound), and the
  Orchestrator capture rule ingested both. Added a 15 s duplicate guard, kept in the database.
- Result: a test-rig artifact, explained rather than hidden. A real handset sends one message.

## 8. The concurrency cap [owner]
- Situation: a transfer to staff failed with 10004 on the newly upgraded account.
- Action: an upgraded account without an approved Trust Hub profile keeps a low concurrent-call cap; my
  transfer used three legs. Cut it to two legs (dial the browser client directly); the account's
  profile is now approved. A later test still hit 10004 when a 4th leg appeared.
- Result: I count legs in every design now and ask customers about their concurrency at peak.
