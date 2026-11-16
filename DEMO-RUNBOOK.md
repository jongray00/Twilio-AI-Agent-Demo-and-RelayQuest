# Demo runbook: Twilio technical assessment, Tue 2026-11-17, 9:00 to 10:00 Central

Interviewer: a peer Solutions Engineer. Format unknown (whiteboard, live build, or your own demo), so this
covers all three. AI tools are fine for preparation only: on the day, nothing here depends on an assistant.
All patient data is synthetic. This is interview prep and says so on every screen.

## What the interviewer sees versus what you run

The visitor side of `/twilio` is the path a hiring manager takes: a landing page, the guided health app
(chat or voice with Ava, spotlight tour, live diagram, simulated Verify, on-screen confirmation, handoff
to a Studio front desk), the architecture page, and the game Lakeshore Town (about 5 minutes, five
zones, ending in a real browser call). Send them there first if they want to try it themselves. No
texting on any of it. Limits: 3 calls per visitor per hour, 300 seconds per call, a daily call
ceiling for all visitors together (`VISITOR_DAILY_CALL_CEILING`, default 150; chat keeps working), and a
daily ceiling on chat turns plus calls (`VISITOR_DAILY_CEILING`, default 1000) after which the app rests
and plays a recorded run. The shared hourly chat budget is 600 messages.

Your presenter console is still `/twilio/live`. It is not linked from any page, only works with
`LIVE_CONTROLS_ENABLED=1` in `backend/.env`, and asks once per browser tab for the admin token: paste the
value of `ADMIN_TOKEN` from `backend/.env` (it stays in that tab's session storage only). Every console
read and control, the softphone token, the handoff summary and "Reset demo data" send it. Calls to the
main line and the staff softphone behave as before. Website visitors' conversations never appear on the
console.

Things to know before the interview:
- The "Lakeshore visitor" TwiML App (voice URL `/twilio/tac/twiml`, status callback set on the app) is
  created by `scripts/sync_all.py` (which `scripts/dev.sh` runs). Do not run
  `backend/app/twilio/setup_web.py --sync-url`.
- Visitor activity (chat, calls, `call.status`) is filtered out of the `/twilio/live` feed and transcript.
- `scripts/test_calls.py ai-handoff` repoints the main line to "tac". After running it, point the main
  line back to Studio with `backend/.venv/bin/python scripts/point_line.py studio` (or the switcher on
  `/twilio/live`) before the demo.
- Functions deploys need `--service-sid`, an API key as username and password, and `ACCOUNT_SID`. The exact
  command is in `twilio/functions/README.md`. The plain `npm run deploy:dev` fails in a fresh shell.
- The handoff on the web goes into the Studio flow `lakeshore-front-desk` (its SID is
  `STUDIO_FLOW_FRONTDESK_SID`, written by `twilio/studio/build_flows.py --apply`). If that variable is
  unset the visitor hears that the front desk is not available and the call ends.

## The night before (Mon)

1. `scripts/dev.sh` (about 40 s plus a one-minute web build). Then `backend/.venv/bin/python scripts/preflight.py`: must be all green.
2. In Chrome, open `http://localhost:3200/twilio/live`, enter the admin token (`ADMIN_TOKEN` in
   `backend/.env`), press "Go on duty" once and allow the microphone for
   localhost (one-time browser prompt; the staff softphone cannot answer without it).
3. Set `VERIFY_TO_OVERRIDE=<your cell>` and `VERIFY_CHANNEL=sms` in `backend/.env`, then
   `WEB=0 scripts/dev.sh --no-tunnel`. Without it, Verify texts the Dev Phone number, which is filtered (30038).
   Remove `VERIFY_CHANNEL=call` (that is for the automated tests).
4. `twilio dev-phone` in its own terminal; open `http://localhost:1337`. It must use +1 949-541-6116, never the main line.
5. One rehearsal of each demo below, then "Reset demo data" on the Live page.
   Watch the handoff closely: a call from the Dev Phone browser to the main line may already count as
   3 call legs, and the staff transfer adds a 4th. On 2026-11-14 a 4th simultaneous leg failed with 10004
   (concurrency cap). The automated tests placed calls by REST (2 legs plus staff = 3) and never hit it.
   If the rehearsal shows 10004 on the staff leg: call the main line from your cell instead (2 legs) and set
   `DEMO_PATIENT_PHONE=<your cell>` so you sign in as Maria (then reseed with
   `cd backend && .venv/bin/python -m app.seed --reset` and restart with `WEB=0 scripts/dev.sh --no-tunnel`). Texts to your cell will then fail with 30034
   (unregistered 10DLC), which is itself the compliance talking point; show the confirmation in the timeline.
6. Rotate the Auth Token (it was pasted into a chat during the build): see `scripts/rotate_auth_token.md`.

## Hosting the visitor side on a public link

The hiring manager may open `/twilio` on a public URL before or after the interview. The backend
assumes all of this:

- One backend worker. Chat sessions, the hourly message budget and the Conversation-to-visitor map live
  in process memory, so run uvicorn without `--workers` (the Procfile, Dockerfile and `scripts/dev.sh`
  already do). A second worker would miss half the webhooks.
- Re-run `backend/.venv/bin/python scripts/sync_all.py` after the public backend URL changes. It repoints
  the TwiML Apps (including "Lakeshore visitor"), the Function's `CRM_API_URL`, the Event Streams sink and
  the Agent Connect callbacks. `scripts/dev.sh` does this for a new tunnel.
- Set `ALLOWED_ORIGINS` in `backend/.env` to the public web origin (comma-separated if more than one).
- Set a long random `ADMIN_TOKEN` (never the example value). It guards `/admin/*`, every `/twilio/live/*`
  route except `/status`, `/twilio/interactive/session`, `/message` and `/reset`, the core `/tools/*`
  routes, and `GET /events` and `/events/stream`. `LIVE_CONTROLS_ENABLED=1` only matters with the token:
  without the token the controls answer 401.
- No proxy block is needed: nothing public calls the core `/tools/*` or `/events` routes (the agents call
  the services in-process, and `/bland` uses its own secret-checked `/bland/tools/*`), so they are behind
  the admin token. `/calendar/<id>.ics` stays open because patients open that link from a confirmation.

## The morning of (Tue)

Start once at about 8:15, do not reload anything after preflight is green.

```
cd "Lakeshore Health" && scripts/dev.sh && backend/.venv/bin/python scripts/preflight.py
```

Windows to have open: the Live page, the Dev Phone, `/twilio/app` and `/twilio/game` in a second browser window for the interviewer's turn, and a terminal at the repo root.
Close everything else. Phone on silent except for the Verify text.

## Opening (2 minutes)

"I built something for this, using a fictional clinic group with synthetic data. Can I take 15 minutes to
show it, then go wherever you want? If you would rather whiteboard, I have the architecture ready too."

## Demo (15 minutes)

1. Path 1, Studio router (4 min). Live page, switch to "Studio + Function". Call from the Dev Phone, press 1003.
   Point at: Studio steps arriving out of order and sorted by event time, the Function's CRM lookup, the SMS
   sent and delivered. Then call again with 1002 (VIP): the staff softphone rings with a whisper; answer it.
   Talking points: who owns what (ops owns the flow, engineering owns the Function), why Run Function and not
   Make HTTP Request (the key in the query string, RESULTS.md), the fallback is on Twilio.
2. Path 2, AI receptionist (6 min). Switch to "AI: TAC". Call: "I need to reschedule, Tuesday morning",
   pick a time, read back the code from your phone, "yes, text me". Point at: first-token latency per turn,
   tools, Verify approved, the confirmation text. Then interrupt Ava mid-sentence (barge-in). Then ask a
   medication question: handoff, the staff phone rings, the summary is on the softphone card.
3. The memory moment (2 min). Text the main line from the Dev Phone: "what time is my appointment now?".
   The reply knows you, from the same conversation and Memory.
4. Failure (2 min, docs/prep/FAILURE-DEMO.md). Call, then `scripts/dev.sh --stop` mid-sentence: the
   Twilio-hosted fallback answers and staff rings. Restart with `scripts/dev.sh` (new tunnel) or
   `scripts/dev.sh --no-tunnel` if only the backend was stopped.
5. Architecture boards (1 min): toggle Architecture on the Live page; each path lights up as events arrive. The visitor-facing version is `/twilio/architecture`.

If anything fails live: say what you see, open "Replay last captured session" on the Live page (real
recorded runs), and carry on. A failure explained calmly is a better answer than a perfect demo.

## Visitor experience (10 minutes)

Frame: "This is what a prospect's own patients or a customer's developers would see: the health app with
Ava beside a live diagram, and a short game that teaches the same pieces." Open `/twilio/app`, chat or
speak to Ava, and point at the diagram lighting from that visitor's own events (the confirmation appears
on screen and the Verify step is simulated, so nothing is texted). Hand off to the front desk and press a
digit on the keypad. Then open `/twilio/game` and show one zone of Lakeshore Town. Offer the interviewer
the keyboard: they can play the game on their own, including the final browser call. Mention
the limits (3 calls per visitor per hour, 300 seconds, a daily call ceiling, a daily ceiling with
resting mode and a recorded run).

## Whiteboard fallback

Draw both paths from the Live page boards: Path 1 caller, number, Studio, Function, CRM, staff or SMS,
fallback Function. Path 2 caller, number, ConversationRelay, TAC, model, tools, Verify, Orchestrator,
Memory, staff with context. Then the trade-off table from CIO-RECOMMENDATION.md.

## Mock interview plan (Mon, 60 minutes)

| Minutes | Block |
|---|---|
| 0 to 10 | Intro and discovery questions you would ask Lakeshore (docs/prep/TOOL-SELECTION.md) |
| 10 to 40 | Demo above, or whiteboard if asked |
| 40 to 50 | Visitor experience (health app, Lakeshore Town) |
| 50 to 60 | Your questions for the interviewer |

Then drill docs/prep/QUIZ.md out loud, unaided, and the top 25 in docs/prep/INDEX.md.

## Numbers to know cold (RESULTS.md)

- Path 1 call about 2 cents; Path 2 about 29 cents for 2.5 minutes before LLM tokens, 60 percent ConversationRelay.
- AI first token median 2.1 s with tools, 0.6 s without; tools 2 ms; CRM lookup 2 to 11 ms.
- 15 s webhook ceiling; our AI action URL override 5 s, proven ("Configured tt is 5000ms").
- Errors: 11200 (webhook failed), 64105 (relay WebSocket ended), 10004 (concurrency), 30034 (unregistered
  10DLC), 30038 (OTP to a Twilio number filtered), 21211 (invalid To number), 32015 (call time limit).
