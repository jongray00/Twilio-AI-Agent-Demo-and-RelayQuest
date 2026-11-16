# Results: Path 1 (classic router) versus Path 2 (AI receptionist)

Interview prep for the Twilio Principal Presales Engineer technical assessment, Tue 2026-11-17.
Lakeshore Family Health is fictional and every patient record is synthetic. All numbers below were
measured on the live Twilio account on 2026-11-14 unless a line says otherwise. Every call was an
automated, capped test call (scripts/test_calls.py) from the Dev Phone number to the main line, and every
leg was checked for `end_time`.

## Summary

| | Path 1: classic router (Studio + Function, or raw webhooks) | Path 2: AI receptionist (ConversationRelay + TAC + Claude) |
|---|---|---|
| What the caller does | Types a 4 digit account number | Talks; says what they want; reads back a code before a change |
| Caller steps to reschedule | 1 input, then a link by SMS (the change itself happens on the web page) | About 5 spoken turns plus the code, change done on the call |
| Server-side decision time | CRM lookup 2 to 11 ms (6 lookups); webhook in to routing decision 4 ms | Tool calls median 2 ms (56 calls), max 16 ms |
| What the caller waits for | Studio keypress to routing decision 312 ms (Riverside lab, warm) | Prompt received to first spoken token: median 2.1 s, p90 5.2 s (22 streams); 0.59 s median when no tool is needed first (5 streams) |
| SMS sent to delivered | about 3.6 s (Twilio number to Twilio number) | same path for the confirmation text |
| Text channel | none | Reply to a text in about 9 s end to end, with Memory recalled (20 observations) |
| Estimated cost per call, list prices, before LLM tokens | about 2.2 cents (40 s call, 1 Studio execution, 1 Function, 1 SMS) | about 29 cents for 2.5 min as configured (Memory once per conversation); about 35 cents with Memory every turn |
| Biggest cost line | the SMS (8.3 cents per 10 calls) | ConversationRelay, $0.07 per minute, about 60 percent |
| Code we own | Raw version 338 lines (classic.py + crm.py); Studio version: 20-state flow + 67 lines of Functions | 718 lines (tac_agent.py + verify.py) on top of the shared 493-line tool agent and the scheduling core |
| HIPAA position (Twilio's eligible list, updated 2026-06-30) | Voice, Messaging, Studio, Functions are eligible | ConversationRelay eligible; TAC, Orchestrator and Memory are not: synthetic data only, or relay-only mode for PHI |
| Fails toward | A person (records down, no answer, unknown account after 3 tries) | A person (handoff tool, LLM failure apology, WebSocket loss to the fallback Function) |

How the latency was measured: `llm.first_token` is stamped from the moment the caller's transcribed prompt
reaches our server to the first text token the model streams back. It excludes Twilio's end-of-speech
detection, text-to-speech, and the phone network, so the caller's real mouth-to-ear wait is longer. Each
LLM stream is timed, including streams that follow a tool call, which is why the median (2.1 s) is far
above the no-tool turns (0.59 s): most slow turns are two or three model rounds with tools in between.
The server runs on a laptop behind a Cloudflare quick tunnel, so add that hop when comparing to production.
Model: `claude-haiku-5-5` through Lakeshore's LLM adapter.

The earlier lab measurement that "both early turns logged exactly 1.03 s" was checked: two separate timers
(1034 ms and 1025 ms, call CA12f4985d...), no reused value; the old label "after the caller finished" was
wrong for the reason above and is not used here.

## Every path, run live

| Scenario | Evidence | Result |
|---|---|---|
| Raw router, standard (1003) | call CAb50da5a6... | Gather, CRM 11 ms, self-service SMS in a background task, delivered |
| Raw router, VIP (1002) | call CA93fd3fc7... | Dial `client:front_desk` with whisper URL; no-answer, spoken fallback |
| Raw router, unknown | call CAe61742ca... | Re-asked, gave up after 3 tries |
| Studio router, standard | execution FNe63eaafb... | `ask_account -> lookup_account -> route_by_tier -> send_self_service_sms`, SMS delivered |
| Studio router, VIP | execution FN7b8e2bdd... | connect_staff, unanswered, `check_staff_answered` to the fallback line |
| Studio router, CRM down | execution FN74175ea7... | Function variable broken on purpose, `crm_down` tier, staff; variable restored |
| Studio, Make HTTP Request variant | execution FN61eb117e... | Works only with the key in the query string (see TOOL-SELECTION.md) |
| Studio ConversationRelay widget | call CA08f836ef..., execution FN2efa0bf9... | Agent ran in the widget, handoff data came back to Studio, Studio connected staff |
| TAC booking with Verify | call CAe39fae5e... | 16 tool calls, Verify by voice to a test line, reschedule committed |
| TAC Verify only | call CA87ad2233... | Code sent, heard, spoken back, `approved` |
| TAC barge-in | call CA1dc8a932... | Two interrupts handled; the agent stopped, listened, continued |
| TAC handoff | call CA858a972f... | handoff tool, ConversationRelay `end` with handoffData, action URL dialed the staff client with a whisper, spoken fallback on no answer |
| TAC text + Memory | message SM47e3aa70... | Same patient recognised by text, Memory recalled, reply delivered |
| Hand-written ConversationRelay loop | call CA04d9b9fa... | Answered and offered times |
| Media Streams echo | call CAcc855de9... | 1,009 mu-law frames received and echoed back |
| Forged and tampered webhooks | 2026-11-14 22:25 UTC | unsigned 403, forged 403, signed 200, one parameter changed 403; each rejection on the live feed |

## Failure behaviour (details in docs/prep/FAILURE-DEMO.md)

| Failure | What the caller got | Evidence |
|---|---|---|
| AI webhook hung before the call (lab) | 15 s of silence, then the Twilio-hosted fallback Function, staff rang | call CA6d577e..., "Configured tt is 15000ms" |
| Server killed mid AI conversation (lab, old code) | 64105, then 15 s waiting on the dead action URL, then fallback | call CA62040d... |
| Server killed mid AI conversation (Lakeshore) | 64105 and fallback in the same second: Cloudflare answered 502 at once | call CAd140a113... |
| Server frozen mid AI conversation (Lakeshore) | WebSocket stayed open, the caller heard silence until they hung up; the action URL then gave up after 5 s, not 15 | call CAe29f854a..., "Configured tt is 5000ms" |
| Server killed during the staff Dial | the Dial action URL failed and the fallback Function still answered | call CAc3f1944a... |

## Limits and quirks found on the wire

- Verify SMS to a Twilio number is filtered (error 30038) and its body is redacted in the Message log. The
  demo sends the code by Verify voice call instead (or to the presenter's handset with `VERIFY_TO_OVERRIDE`).
- Verify's voice channel first asks the listener to press a random digit, then reads the code three times.
- A 4th simultaneous leg hit error 10004 (Verify's voice call to the Dev Phone during a test call, which
  tried to ring the Dev Phone browser client).
- Studio Flow Validate accepts unknown widget property keys, so a misspelt key fails silently.
- The Make HTTP Request widget cannot send headers, and URL credentials were not sent.

## Build time (approximate, from session logs)

| Piece | When | Wall clock |
|---|---|---|
| Lab Path 1 (raw webhooks, signature, Studio, Functions, feed, fallback) | 2026-11-14 morning | about 2.5 h |
| Lab Path 2 (ConversationRelay, TAC, tools, barge-in, handoff, Orchestrator, Memory) | 2026-11-14 late morning | about 1.5 h |
| Lakeshore platform (scheduling core, 16-tool agent, console) | 2026-11-10 to 11-12 | 3 days, multi-agent |
| Prep-guide build into Lakeshore (both paths, Verify, Media Streams, Live page, Quest, docs) | 2026-11-14 afternoon | about 4 h, plus live testing |

Both builds were AI-assisted. The comparison that matters for a customer is the shape, not the hours:
Path 1 is a few hundred lines and an ops-editable flow; Path 2 is a larger surface (model, tools,
verification, handoff, memory) whose cost and latency are dominated by the AI pieces.

## Visitor revamp, 2026-11-15

End-to-end check of the rebuilt visitor side of `/twilio` (landing, health app, architecture page,
Lakeshore Town), run in headless system Chrome with playwright-core. All patient data is synthetic.

### Calls placed for this check (REST, account in `backend/.env`)

| Call SID | What it proved | Duration | end_time (UTC) |
|---|---|---|---|
| CA572b2b2d7b2f458ac461e4ac0275b481 | A visitor browser call left running past 300 s is ended by Twilio, not the browser. The harness would have held it for 340 s. `call.limited` was logged 0.6 s after answer; Twilio ended the call at exactly 300 s with alert 32015 (call time limit); the browser logged "remote side ended the call" at 301 s. | 300 s | 2026-11-15 14:21:17 |
| CA8c02c2dac4da5b501535d48b0d5dc22d | Game finale call from the fresh-visitor walkthrough: Ava answered, `find_slots` and `hold_slot` ran, then the medical question handed off into the Studio front desk, keypad 1001, `crm.lookup`, `frontdesk.answered`, summary spoken, call ended by the flow. | 83 s | 2026-11-15 14:25:50 |
| CA11d89e5c81c7c7ed7f541e959587331f (with CA678896bf87fca819deee0c2bcdd92cd4, CA12ecebe51f2d6e40616867d5b04bdbcc) | Presenter path did not regress: `scripts/test_calls.py ai-handoff` handed off and Dialed `client:front_desk` (no-answer, no softphone on duty). Main line pointed back to Studio afterwards. | 27 s | 2026-11-15 14:30:38 |

All 31 calls on the account dated 2026-11-15 have an `end_time`; 0 are in progress, ringing or queued.
No messages were sent by any visitor path.

### Journey (fresh visitor, recorded)

- Landing, then the health app tour in chat: all 8 steps advanced from the visitor's own events
  (reschedule, simulated Verify, on-screen confirmation, handoff with summary, memory question,
  "See the whole build") in 40 s of scripted typing.
- Architecture page: the Model card opened and closed.
- Lakeshore Town main path: all 5 zones answered and the phone box opened. At a reading pace of
  200 words per minute plus 3 s per question, the main path took 5 min 14 s (313.7 s: 243 s reading, 30 s thinking, 25 s walking), the same as Task 14. The four side characters (Ivy, Hazel, Bea, Pip) each opened their dialogue.
- Finale call: the town lit from that visitor's call events and ended on "You called Ava!". The
  scripted audio ran ahead of Ava, so she never asked to confirm the held slot; the Verify prompt
  waited and the later prompts (medical question, keypad) still advanced, as designed.
- Recorded runs: the resting view and the no-microphone finale both show "Front desk lines shown from
  the flow's script."

Video: `docs/screenshots/2026-11-15-visitor_walkthrough.webm` (5 min 17 s; no GIF, ffmpeg is not
installed). Screenshots: `docs/screenshots/2026-11-15-e2e-*.jpg`.

### Two visitors at the same time

Two browser contexts chatted at the same moment: A rescheduled, B asked the medical question first.
Distinct visitor ids, no shared conversation, neither chat shows the other's words, A has
`verify.simulated` and no handoff, B has `handoff.requested` and no Verify, B's appointment card
unchanged, both towns dark. Result: PASS (`2026-11-15-e2e-two-A.jpg`, `-two-B.jpg`).

### Tests

- Backend `pytest -q`: 458 passed. The earlier intermittent failure was found and fixed: two Bland ticket
  tests "tampered" a hex MAC by setting its last character to "0", which changes nothing 1 time in 16
  (the MAC changes each second). Reproduced on demand by freezing the clock, fixed in
  `tests/bland/test_web.py`.
- Web: build clean, lint 0 errors (3 old warnings), `test:visitor` 5 suites pass, `test:replay` passes,
  isolation check passes.
- Presenter: preflight 16/16 before and after the handoff test; `/twilio/live/status` target "studio".
