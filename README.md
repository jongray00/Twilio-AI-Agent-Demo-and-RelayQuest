# Lakeshore demo platform

Interview demos for a fictional multi-clinic group, Lakeshore Family Health. One app tells the same
customer story twice, through two communications platforms, on separate routes: `/twilio` and
`/bland`. `/bland` is a story plus recorded replays and sends nothing live. `/twilio` lets a visitor
chat live with Ava and place live browser calls on the account owner's Twilio account. No texting
anywhere on `/twilio`. All patient data is synthetic.

## The visitor flow on /twilio

1. `/twilio` is a landing page with two choices: the health app or the game.
2. `/twilio/app` is the guided health app. The visitor chats or talks with Ava beside a live diagram,
   follows a spotlight tour, passes a simulated Verify step, sees an on-screen confirmation, and is
   handed to a Studio front desk (keypad on voice).
3. `/twilio/architecture` is the master page: every piece, what it does, and the evidence behind it.
4. `/twilio/game` is Lakeshore Town: five zones, about five minutes, ending with a real browser call.
5. `/twilio/live` is the presenter console. It is not linked from anywhere, only works when
   `LIVE_CONTROLS_ENABLED=1`, and asks once per tab for the admin token (`ADMIN_TOKEN` in
   `backend/.env`). Visitor conversations never appear on it.

Limits: 3 calls per visitor per hour, a daily call ceiling across all visitors
(`VISITOR_DAILY_CALL_CEILING`, default 150), and a daily ceiling on chat turns plus calls
(`VISITOR_DAILY_CEILING`, default 1000) after which the app shows a resting mode with a recorded run.
The shared hourly chat budget is 600 messages. Each call ends at 300 seconds.

### Hosting on a public link

- Run one backend worker (no `--workers`): chat sessions and the hourly budget are in process memory.
- Re-run `scripts/sync_all.py` whenever the public backend URL changes (TwiML Apps, Function
  `CRM_API_URL`, Event Streams sink, Agent Connect callbacks).
- Set `ALLOWED_ORIGINS` to the public web origin.
- Set a long random `ADMIN_TOKEN`. It guards `/admin/*`, `/twilio/live/*` (except `/status`),
  `/twilio/interactive/session|message|reset`, the core `/tools/*` and `GET /events` routes.
  `LIVE_CONTROLS_ENABLED=1` additionally switches on the console controls.
- No proxy rule is required: no public page or webhook uses the core `/tools/*` or `/events` routes.

Functions deploy (the working command) is in `twilio/functions/README.md`. The visitor TwiML App
("Lakeshore visitor") is created by `scripts/sync_all.py`.

## Twilio interview build (2026-11-14)

Interview prep for the Twilio Principal Presales Engineer technical assessment (Tue 2026-11-17). The
`/twilio` route now covers every item of Twilio's SE Candidate Preparation Guide (Path 1 and Path 2) on the
upgraded Twilio account, all exercised live with automated, capped test calls. Synthetic data only.

| Piece | Where |
|---|---|
| Path 1, raw webhooks (Gather, CRM tier, staff or SMS link) | `backend/app/twilio/classic.py`, `crm.py` |
| Path 1, Studio router + Functions (Run Function and Make HTTP Request variants) | `twilio/studio/build_flows.py`, `twilio/functions/` |
| Path 2, AI receptionist on Twilio Agent Connect + ConversationRelay, Verify gate, handoff, Orchestrator + Memory | `backend/app/twilio/tac_agent.py`, `verify.py` |
| Path 2, Studio ConversationRelay widget and the hand-written relay | `twilio/studio/build_flows.py` (`lakeshore-ai-relay`), `backend/app/twilio/voice.py` |
| Media Streams sample (mu-law echo) | `backend/app/twilio/media_stream.py` |
| Event feed (status callbacks, Event Streams) and line switching | `backend/app/twilio/feed.py`, `line.py`, `live.py` |
| Visitor pages: landing, guided health app, architecture, game | `web/app/twilio/(visitor)` |
| Presenter console: Live (off unless LIVE_CONTROLS_ENABLED; admin token) | `web/app/twilio/(console)/live` |
| Visitor backend (clone, events, calls, limits) | `backend/app/twilio/visitor*.py` |
| Studio front desk flow `lakeshore-front-desk` and its Function | `twilio/studio/build_flows.py`, `twilio/functions/functions/front-desk.protected.js` |
| Scripts: start, sync, preflight, automated test calls, capture | `scripts/` |
| Results, recommendation, runbook | `RESULTS.md`, `CIO-RECOMMENDATION.md`, `DEMO-RUNBOOK.md` |
| Study docs, quiz, stories, coverage | `docs/prep/`, `docs/STORIES.md`, `docs/COVERAGE.md` |

Bring it up: `scripts/dev.sh` (tunnel, backend, Twilio sync, Studio flows, web console on :3200), then
`backend/.venv/bin/python scripts/preflight.py`. Stop: `scripts/dev.sh --stop`. Test calls:
`backend/.venv/bin/python scripts/test_calls.py --list`. The build contract is `docs/PREP-GUIDE-BUILD.md`.

## Layout

- `backend/` FastAPI mock clinic scheduling backend (SQLite). Core services under `app/services`
  and `app/routers` are vendor-neutral. Vendor code lives only in `app/twilio/` (mounted at
  `/twilio` and `/admin/twilio`) and `app/bland/` (mounted at `/bland` and `/admin/bland`).
  `app/llm/adapter.py` is the LLM interface used by the voice agent and the SMS classifier.
- `web/` Next.js (App Router, TypeScript, Tailwind) site. `/` is a neutral page, `/twilio/**` and
  `/bland/**` are the two stories. Shared components live in `web/components` and `web/lib`.
- `CLAUDE.md` project rules. `backend/CLAUDE.md` and `backend/README.md` cover the backend in depth.

## Quick start

Requires Python 3.12, [uv](https://docs.astral.sh/uv/), Node 20 or newer, and optionally
`cloudflared` for webhooks.

```bash
uv venv backend/.venv
uv pip install -p backend/.venv/bin/python -e "backend[dev]"
cp backend/.env.example backend/.env     # set ADMIN_TOKEN and the demo phones
make seed
make backend                             # API on http://localhost:8000 (docs at /docs)
make web                                 # site on http://localhost:3000
make test
make tunnel                              # Cloudflare quick tunnel to the backend for webhooks
```

Set `PUBLIC_BASE_URL` in `backend/.env` to the tunnel URL so vendor webhook URLs resolve.

## Web app

`/` is a neutral Lakeshore page that links to neither route. `/twilio` is the visitor experience
described above. `/bland` is unchanged: a console of recorded runs with Operations, `/bland/conversations`,
`/bland/replay/<scenario>` (`?t=<ms>` opens at a time), `/bland/whiteboard`, `/bland/brief` and
`/bland/tests`. Replays are served only for `/bland`.

Run it with the backend for Live mode:

```bash
make seed && make backend                 # API on http://localhost:8000
cd web && npm install
npm run dev                               # http://localhost:3000, live data from http://localhost:8000
npm run build && npm start                # production build; build runs the isolation check first
npm run check:isolation                   # fails if the routes or shared code reference each other
```

`NEXT_PUBLIC_API_BASE` is read in the browser and baked in at build time. `next dev` defaults to
`http://localhost:8000`. The backend must allow the web origin: `ALLOWED_ORIGINS` defaults to
`http://localhost:3000`; add another origin (for example `http://localhost:3220`) as a comma-separated value.
The public Twilio visitor endpoints (`/twilio/visitor/*`) are rate limited and per visitor. Everything
else that triggers a send or a call needs `X-Admin-Token` and is not called from the web app.

Replays live in `web/public/replays/<route>/<scenario>/` (`meta.json`, `events.json`, optional
`messages.json`, `transcript.json`, `schedule.json`, `audio.mp3`). Until real captures replace them,
the replays are scripted simulations that drive the real backend handlers with vendor I/O mocked.
`meta.json` carries `"simulated": true` and the player shows a "Simulated run" label.

Unknown replay slugs return a real HTTP 404. With `cacheComponents` on, `notFound()` inside the dynamic
page keeps HTTP 200 for a never-seen slug (the prerendered shell is sent first; see "Status codes" in
the Next `loading.js` docs), and `dynamicParams = false` is unavailable. `web/proxy.ts` therefore
checks that `public/replays/<route>/<slug>/meta.json` exists before the page renders and rewrites to
`/<route>/not-found-replay`, which renders the route's own 404 inside the console. It names no vendor.

Test the replay state logic with `cd web && npm run test:replay` (compiles `lib/replay.ts` with `tsc`
and runs it over every shipped replay).

Presenting notes are in `PRESENTING-twilio.md` and `PRESENTING-bland.md`. The isolation audit of
the built site is in `docs/ISOLATION-AUDIT.md`; screenshots are in `docs/screenshots/`.

## Environment variables

The full list, with a one-line comment for each, is in `backend/.env.example`. The backend
README documents the core variables and the deploy steps.

## Route isolation

- `/twilio/**` never imports from, links to, or mentions anything in `/bland/**`, and the reverse.
- Shared web code must be vendor-neutral: no vendor names in `web/components`, `web/lib`, props or copy.
- Each route has its own layout, title and description, and its own console config. There is no global nav.
- Backend vendor code stays in `backend/app/twilio` and `backend/app/bland`. Core services never
  import from them.
- `make test` also runs the web isolation check (`npm run check:isolation`) and runs before every `npm run build`.

## Reset demo state

Rebuild the database to the known starting state before each recording:

```bash
make seed
# or, against a running or deployed backend:
curl -X POST -H "X-Admin-Token: $ADMIN_TOKEN" http://localhost:8000/admin/reset-demo
```

Live-trigger endpoints require `X-Admin-Token` and are never called from the web app.

## Credits

Inspired by TwilioQuest. Town tiles by Kenney (kenney.nl), CC0.
