# Lakeshore demo platform

## Purpose
Interview demos for Solutions Architect roles. One app tells the same customer story through two
platforms on separate routes: /twilio and /bland. /bland is a story + recorded replays of real runs
and sends no live messages and places no live calls. /twilio is different: visitors can chat live with
Ava and place live browser calls, both on the account owner's Twilio account (capped: 3 calls per
visitor per hour, a daily ceiling, 300 s per call). No texting anywhere on /twilio: no SMS is sent
from any visitor path, and Verify is simulated for visitors.

## Twilio visitor routes
- /twilio landing: choose the health app or the game.
- /twilio/app guided health app: chat or voice with Ava, spotlight tour, live diagram, simulated Verify,
  on-screen confirmation, handoff to a Studio front desk (keypad on voice).
- /twilio/architecture master page. /twilio/game Lakeshore Town (5 zones, about 5 minutes, ends with a
  real browser call).
- /twilio/live presenter console: unlinked, gated by LIVE_CONTROLS_ENABLED and the admin token
  (X-Admin-Token; the console asks once per tab). Visitor conversations are not shown on it.
- The old Quest, guide, conversations, brief, whiteboard, interactive and portal pages are removed.

## The customer (fictional, all numbers illustrative)
Lakeshore Family Health: 12 clinics, 85 providers, 1,400 appointments/day, 18% no-shows, $150 average
visit revenue (about $9.45M/yr lost), 3,000 inbound calls/day peaking Monday 8-10am, 4.5 min average hold,
16% abandoned. Goals: no-shows to 12% (about $3.15M/yr recovered), answer within 30 s, 60% of
scheduling calls handled without a human.

## Route isolation (important)
- / is a neutral Lakeshore page that links to neither route.
- /twilio/** never imports from, links to, or mentions anything in /bland/**, and vice versa.
  Shared code lives in web/components/{diagram,replay,charts,ui} and web/lib, and must be vendor-neutral
  (no vendor names in shared code, props, or copy).
- Each route has its own layout.tsx with its own <title>, description and header; no global nav.
- Replay data: web/public/replays/twilio/<scenario>/ and web/public/replays/bland/<scenario>/.
- Backend: vendor-specific code only in backend/app/twilio/ and backend/app/bland/, mounted at
  /twilio/* and /bland/* (webhooks and tools). Core services stay vendor-neutral.
- Site-wide noindex, robots.txt disallow all, no sitemap.

## Repo layout
- backend/  FastAPI mock clinic backend (see backend/CLAUDE.md) + backend/app/twilio + backend/app/bland
- backend/app/llm/adapter.py  LLM interface (Anthropic Claude implementation) used by the Twilio voice agent
- web/  Next.js (App Router, TypeScript, Tailwind)
  - app/page.tsx (neutral), app/twilio/**, app/bland/**
  - components/diagram (config-driven interactive architecture diagram)
  - components/replay (replay player: clock, phone/transcript, diagram pulses, schedule, scrubber, presenter)
  - components/charts, components/ui

## Hard rules
- Synthetic patients only; the only real numbers are the owner's demo phones from env, scrubbed from
  every exported replay file.
- Read the vendor's current docs before writing vendor API code (Twilio docs; docs.bland.ai/llms.txt).
  Never guess request/response fields; inspect a real response and save a fixture.
- Validate every inbound webhook (X-Twilio-Signature for Twilio; shared secret for Bland tools/webhooks).
- All booking actions go through core tool services with an Idempotency-Key.
- Minimum necessary info in every message and tool response. Consent check before every outbound touch.
- Live-trigger endpoints require X-Admin-Token and are never called from the web app. The visitor
  endpoints under /twilio/visitor/* are the exception: they are public, rate-limited and per-visitor.

## Visual style
Neutral Lakeshore brand: white, deep teal primary #0F5257, accent #2A9D8F, soft gray panels, Inter,
generous spacing. No vendor logos; vendor names appear as text only.

## Commands
make backend | make web | make seed | make test   (ngrok http 8000 for local webhooks)
