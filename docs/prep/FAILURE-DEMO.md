# Failure demo: the caller stays covered when our server dies

## Say it in 30 seconds

The main line's fallback URL is a Twilio-hosted Function, so it keeps answering when our server, our tunnel
or our laptop is gone. It covers the first webhook, every later webhook in the call, the AI WebSocket
dropping, and the Dial action after a transfer. What decides how long the caller waits is whether the
server is dead (Cloudflare answers 502 at once, fallback in under a second) or hung (Twilio waits for its
timeout). We put a 5 second total timeout on the AI action URL, and proved Twilio honoured it.

## What protects the caller

| Layer | Hosted by | Covers |
|---|---|---|
| Number's voice fallback URL = `lakeshore-router-<n>-dev.twil.io/fallback` | Twilio (Function) | Any failed webhook on the call: first request, Gather action, ConversationRelay action, Dial action |
| `#rc=1&rp=all&tt=5000` on the ConversationRelay action URL | Twilio connection overrides | A hung server costs the caller 5 s, not the 15 s default |
| `crm_down` tier from the lookup Function | Twilio | Records system down while Studio runs: the caller goes to staff |
| Studio `noMatch` and Function `fail` route to staff | Twilio | Any unexpected lookup result |
| Handoff tool and LLM failure apology | Our server | Model error or timeout mid-turn: apology, then staff |
| `time_limit` on every test call | Twilio | No ghost calls (error 32015 when the cap ends a call) |

Rule: the fallback must not live on the thing that failed.

## Results (live, with evidence)

| Test | How | What happened | Evidence |
|---|---|---|---|
| AI webhook hung before the call (lab) | `kill -STOP` the server, then call the AI line | 15 s, then fallback, staff rang | CA6d577e...: "Total timeout is triggered. Configured tt is 15000ms" |
| Server killed mid AI conversation (lab, before the fix) | `kill -9` 27 s in | 64105 at once, then 15 s on the dead action URL, then fallback | CA62040d...: 64105 18:45:47, 11200 18:46:02 UTC |
| Server killed mid AI conversation (Lakeshore) | `kill -9` 15 s in | 64105, 11200 and the fallback all in the same second | CAd140a113...: alerts 64105 and 11200 at 22:22:27 UTC |
| Server frozen mid AI conversation (Lakeshore) | `kill -STOP` 16 s in | The WebSocket stayed open: the caller heard silence until they hung up. After hang up, the action URL gave up in 5 s | CAe29f854a...: "Configured tt is 5000ms" |
| Server killed during a staff transfer | `kill -9` after the handoff | The Dial action URL failed (11200) and the fallback still answered | CAc3f1944a... |
| Records system down, Studio | Function variable pointed at a dead host | `crm_down`, apology, staff | execution FN74175ea7... |

What the frozen-server test teaches: ConversationRelay does not time out a silent agent by itself. In
production you add an app-side watchdog (if no reply token within N seconds, send `end` with handoffData),
health checks behind a load balancer so a hung instance stops taking new calls, and more than one instance.

## Live demo script (under two minutes)

1. Open the Live page (`/twilio/live`), switch the main line to "AI: TAC".
2. Call the main line from the Dev Phone. Say "I need to reschedule."
3. While Ava is answering, in a terminal: `kill -9 $(cat .run/backend-8200.pid)` (or Ctrl-C the dev.sh window).
4. The caller hears "Our scheduling system is unavailable, connecting you with our staff" and the front
   desk rings. Point at the Function log in the Console (ErrorCode 64105 or 11200, ErrorUrl).
5. Restart with `scripts/dev.sh --no-tunnel` (keeps the tunnel URL, so nothing on Twilio needs re-pointing).

Talking point: "The fallback is not on my server. If my laptop dies mid-call, Twilio still has a plan."

## Facts to quote

- 15 s is the hard ceiling for call webhooks; connection overrides (`#ct`, `#rt`, `#tt`, `#rc`, `#rp`)
  can only shorten it. Defaults: connect 5 s, read 15 s, total 15 s, 1 retry on connect failure.
- Twilio passes `ErrorCode` and `ErrorUrl` to the fallback URL.
- Studio Run Function and Make HTTP Request time out at 10 s.
- The URL fragment that carries the overrides is not part of the signed URL.
