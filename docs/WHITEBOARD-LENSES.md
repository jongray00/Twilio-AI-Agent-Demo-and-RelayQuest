# Whiteboard lenses and discovery panel (agreed with Jon, 2026-11-11)

Goal: the Architecture whiteboard shows the considerations a solutions architect works through, without crowding the diagram. The base diagram (boxes, tool column, flows) stays as it is; lenses add a thin layer on the same boxes and arrows.

## Toggle bar

`Flow | Interfaces | Security` above the whiteboard. Flow is the default (current behavior). One lens at a time. Selecting a lens dims the flow animation/badges and draws the lens layer. Rule against crowding: at most one short tag per arrow and one small badge per box; everything else lives in a click-open side card.

## Interfaces lens (covers three meanings)

1. Integration contracts: each arrow gets one short tag (e.g. `SMS · 10DLC`, `webhook · signed · 15s`, `WebSocket`, `REST · idempotent`, `HTTPS · streaming`). Clicking an arrow opens a card: protocol, direction and sync/async, auth, payload summary, retries/timeouts, owner.
2. Tool interfaces: each tool box shows a small info marker; clicking opens a card with In (fields the AI sends) and Out (what it gets back), taken from the real tool definitions (backend/app/routers/tools.py, backend/app/services/visit_support.py, backend/app/twilio/agent.py, backend/app/bland/tools_spec.json).
3. User touchpoints: patient phone (SMS and voice), front desk (transfer with summary), and one faint box "Staff dashboard" (this app's Operations page). A faint future arrow Scheduling API to EHR tagged `FHIR R4 (future)`; it appears only in this lens.

## Security lens

- PHI boundary shading; each arrow tagged `PHI` or `no PHI`.
- BAA badge on the vendor zone (Twilio or Bland) and on the model vendor (Claude, Twilio only), noting the model needs its own BAA.
- Lock on signed webhooks (Twilio X-Twilio-Signature; Bland X-Tool-Secret shared secret).
- `audit` badge on the Scheduling API; note on the tool column: minimum necessary data, never returns DOB or phone.
- Click card per item: encryption in transit, retention, consent (STOP honored before every text), secrets handling.

## Discovery panel

Collapsible panel at the right of the whiteboard.
- Customer goals (from root CLAUDE.md): no-shows 18% to 12% (about $3.15M/yr), answer within 30 s, 60% of scheduling calls without a human.
- Discovery questions (5 or 6): which EHR and who owns the schedule; call volume and peak; compliance and BAAs; current call routing and staffing; how success is measured; channels patients prefer.
- Clicking a goal highlights the boxes that serve it.

## Constraints

- Route isolation: lens framework and panel components are vendor-neutral (web/components, web/lib); vendor-specific content (tags, cards, BAA text) lives in web/app/{twilio,bland}/.
- Every claim on a card must match the real build (no invented protocols); future items are labeled future.
- Copy: no em-dashes; never just, simply, easy, easily, straightforward. Little text.
- Must not overlap at 1440x900 and 1280x720; whiteboard layout test extended to lens tags.
