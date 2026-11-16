# Lakeshore web app: design sweep

Date: 2026-11-10. Build: `npm run build` (exit 0, isolation check passed), served with `next start -p 3170`, driven by headless Chrome over CDP at 1440x900, 1280x720 and 390x844. Scripts: scratchpad `swlib.mjs`, `sw1.mjs` (page audits), `sw2.mjs` (interactions), `sw3.mjs` (whiteboards). Screenshots: `docs/screenshots/sweep-*.png` (99 files). Server and Chrome were stopped afterwards.

Judged against one goal: in a Solutions Architect interview, the app has to read as a real product that a clinic could run, with a technically correct whiteboard, and it has to hold up when an interviewer opens the URL later on a phone.

## Summary

- **Blockers (3):** the phone mockup shows three different patients' texts in one patient's phone (it reads as a PHI leak in a healthcare demo); the diagram and whiteboard contain technical errors an SA interviewer will spot (dangling arrow, a built call path routed through a not-built box, dead-end nodes, a nonsense edge, no outbound reminder path); replays light up boxes the same page labels "not built in this demo".
- **Major (7):** chart tooltips are 79 to 90% clipped on every dashboard chart; the Presenter panel puts speaker notes and raw JSON on the projector; arrow keys step through 67 events that sit on 20 timestamps, so most presses do nothing visible; scrubber markers overlap (51 of 67 pairs under 12 px apart); clicking a node mid-replay shrinks the diagram from 529 to 363 px; accent text fails WCAG AA on every page (3.32:1); the whiteboard is unusable at 390 px (9 to 10 px labels) and has no way out.
- **Density:** /bland is 1,201 words and /twilio is 772 words before the first replay. The replays themselves are about 250 words. The story pages are where the "too much writing" feedback lives.
- **Performance is not a problem:** first contentful paint 28 to 176 ms, LCP under 100 ms on every page, CLS 0 everywhere, no long tasks, no JS exceptions.

---

## 1. Broken or rough interactions

Severity scale: blocker = will undermine the interview if seen; major = visible and awkward during a live demo; minor = polish.

### Blockers

**B1. One phone shows three patients' conversations.**
- Page: /twilio/replay/waitlist-backfill (also sms-reschedule).
- Steps: play to the end. Maria's phone shows the reminder, her cancel, then two waitlist offers, "YES" from James C., his booking confirmation, "YES" from Danielle J. and the "opening was filled" reply (quoted from the replay data).
- Evidence: `messages.json` carries `from_label` Maria L., James C., Danielle J.; all render in one bubble stream. In sms-reschedule the waitlist offer for Maria's freed 2:40 PM slot also lands in Maria's own phone (`sweep-replay-presenter-1440.png`, last bubble).
- Why it matters: in a HIPAA conversation, one patient's handset displaying other patients' messages is the exact failure an interviewer is primed to catch. The backend is correct (LEDGER: cross-patient leak was fixed and proven live); the player misrepresents it.
- Likely cause: `web/components/replay/panels.tsx:23-47` (`PhoneMockup` ignores `from_label` and recipient), `web/components/replay/ReplayPlayer.tsx:329-331` (one phone for all messages). The replay contract (`LEDGER.md` "Replay contract") has no recipient field.

**B2. Architecture and whiteboard are not technically correct in several places.**
- Pages: /twilio#architecture, /bland#architecture, both whiteboards, every replay.
- Findings, each visible in `sweep-wb-twilio-s4-1280.png`, `sweep-wb-bland-s4-1440.png`, `sweep-wb-bland-s1-1440.png`, `c-bland-arch` crop of `sweep-bland-1440.png`:
  1. Bland step 1 draws a call arrow from the patient that points at nothing for three steps, because its target (Lakeshore phone) appears on step 4. `web/app/bland/whiteboard-config.ts:27-28`.
  2. Bland: the only path from the patient to Bland runs through "Lakeshore phone", which is marked production design / not built. The built demo path (patient dials the Bland number directly) is not drawn. `web/app/bland/diagram-config.ts:25-29`.
  3. Bland: Warm transfer is a dead end; nothing connects it to the front desk or the phone system it transfers to. `web/app/bland/diagram-config.ts:31` (no outgoing edge).
  4. Bland: EHR sits outside every zone, past the right edge of "Lakeshore cloud" (node x 870, zone ends at 840). `web/app/bland/diagram-config.ts:8,22`.
  5. Bland: sub-labels are internal ids (`stt`, `tts`, `llm-pathways`, `sms-batch, calls`, `events-waitlist`). `web/app/bland/diagram-config.ts:13-19`.
  6. Twilio: no edge from Lakeshore to Messaging, so the outbound reminder, the first event of two of the three replays, has no path on the diagram. Only `messaging -> scheduling-api "replies"` exists. `web/app/twilio/diagram-config.ts:38-40`.
  7. Twilio: "Intelligence -> Verify" (call analytics feeding an identity check) has no meaning, and its arrow is about 10 px long. `web/app/twilio/diagram-config.ts:49`.
  8. Twilio: "Event bus" is a sink; the note says it starts the waitlist and reminders but no edge leaves it. `web/app/twilio/diagram-config.ts:45,62`.
  9. Twilio whiteboard: Messaging -> Scheduling API and Voice relay <-> Agent LLM cross in an X between zones; edge labels shorter than 110 units are dropped (stream, tools, cancel, handoff), so the board loses the words that explain the arrows. `web/components/whiteboard/Whiteboard.tsx:184`.
  10. Neither diagram marks the BAA / PHI boundary or where the model actually runs (the Twilio "Agent LLM" box sits inside "Lakeshore cloud" while the model is a third-party API).
  11. Bland: Pathways <-> Tools arrowheads collide (20 px gap). `web/app/bland/diagram-config.ts:14,17,30`.

**B3. Replays light up boxes labelled "Production design (not built in this demo)".**
- Pages: all three Bland replays pulse "Lakeshore phone" (production) at call start; all six replays pulse "EHR" (production); Twilio call-me-continuity maps `handoff` to "Flex" (production).
- Evidence: event component counts from `events.json`: bland/inbound-booking `lakeshore-phone: 1, ehr: 2`; twilio/call-me-continuity `ehr: 4, handoff: 2`. Clicking EHR shows "Production design (not built in this demo)" (`sweep-twilio-nodepanel-1440.png`).
- Why it matters: the page says "not built", then the replay animates it as if it ran. An interviewer who notices concludes the replay is theatre.
- Likely cause: `web/app/bland/diagram-config.ts:56,62`, `web/app/twilio/diagram-config.ts:8,12` (component maps). Conversely, Agent LLM, Event bus, Patient, Speech to text, Text to speech and Outbound never pulse.

### Major

**M1. Chart tooltips are almost entirely clipped.**
- Pages: /twilio/dashboard, /bland/dashboard, every line and bar chart.
- Steps: hover any chart.
- Evidence: measured visible fraction of the tooltip box 0.10 to 0.21 on all 11 hoverable charts (e.g. "No-show rate, pilot vs control: tooltip 209..271, container 261..501, visibleFraction=0.15"). `sweep-twilio-dash-hover-1440.png`.
- Likely cause: tooltip is placed at `top: 4%` and translated `-100%` upward (`web/components/charts/ChartFrame.tsx:70-71`, `LineChart.tsx:70`, `BarChart.tsx:78`) inside a wrapper with `overflow-hidden` (`LineChart.tsx:37`, `BarChart.tsx:41`).

**M2. The Presenter panel shows speaker notes on the shared screen.**
- Page: every replay. Steps: press P.
- Evidence: `sweep-replay-presenter-1440.png`: a 360 px panel covers the schedule and the EHR node with "Talking points" and a raw JSON payload (`"message_sid": "SM0000..."`), and the JSON overflows its box. On a single projector, the interviewers read the script.
- Likely cause: `web/components/replay/ReplayPlayer.tsx:431-457`.

**M3. Arrow keys mostly do nothing visible.**
- Page: every replay. Steps: pause at 0:11 on call-me-continuity, press Right twice.
- Evidence: clock stayed at 0:11 after both presses; Left then jumped back 8 s to 0:03. 67 events sit on 22 distinct seconds (sms-reschedule: 41 events on 8 seconds; each tool call emits 3 to 4 events: "requested", tool name, "on Patient", audit).
- Likely cause: `ReplayPlayer.tsx:237-249` (Right advances to the next event even 1 ms later; Left skips anything within 700 ms), plus event granularity in `public/replays/*/*/events.json`.

**M4. Scrubber markers overlap and are 12x12 px.**
- Evidence: call-me-continuity has 67 markers on 20 distinct x positions; 51 adjacent pairs are under 12 px apart (`sweep-tw-r-call-1440.png` shows stacked "●●●"). Marker titles are raw ids ("0:00 consent_check", "list_appointments on Appointment").
- Likely cause: `ReplayPlayer.tsx:392-406`.

**M5. Clicking a node during a replay shrinks the diagram by a third.**
- Evidence: diagram height 529 px before, 363 px after clicking Scheduling API at 1440x900; the panel opens below inside the fixed-height column (`sweep-replay-nodepanel-1440.png`).
- Likely cause: `ReplayPlayer.tsx:340` (`panel="below"`), `ArchitectureDiagram.tsx:234-273`.

**M6. Accent-colored text fails WCAG AA everywhere.**
- Evidence: #2A9D8F on white = 3.32:1 (needs 4.5:1 at 12 to 14 px). Hits: every StatCard note ("About $9.45M a year in lost visits"), "Simulated run, 42 s" eyebrows, rollout "Phase 1 · Weeks 1 to 4", the home page eyebrow, the 404 eyebrow. White labels in the latency bar: 3.32 (teal), 3.17 (orange), 2.92 (gray). Whiteboard zone labels #8FA3B3 on the board = 2.41:1. Pulsed-node fill #E3F4F1 vs white = 1.14:1, so on a projector only the 1.5 s ring shows activity.
- Likely cause: `web/components/ui/index.tsx:49`, `web/app/twilio/page.tsx:99,119`, `web/app/bland/page.tsx:135,157`, `web/app/bland/LatencyBudget.tsx:22`, `web/components/whiteboard/Whiteboard.tsx:14`, `web/components/diagram/ArchitectureDiagram.tsx:185`.

**M7. Whiteboard at 390 px is unreadable and the board has no exit.**
- Evidence: at 390x844 the full sketch is 349x143 px with 9 to 10 px labels while the note fills half the screen (`sweep-wb-twilio-s4-390.png`); the hint says "click, space or →" on a touch device. Escape does nothing at any size; Tab moves focus to the hidden nav links behind the fixed overlay ("Tab on board focuses: A Problem").
- Likely cause: `Whiteboard.tsx:271-278` (fit math), `298-312` (keys), `439-451` (overlay), `499-504` (hint).

### Minor

| # | Page | Issue and evidence | Likely cause |
|---|---|---|---|
| m1 | all replays | Console shows red 404s on every load for optional files (audio.mp3 on all six; transcript.json on two Twilio, messages.json on three Bland). Anyone opening DevTools sees errors. | `ReplayPlayer.tsx:84-91` |
| m2 | all replays | Space after clicking 1x/2x re-clicks that button instead of pausing (label stayed "Pause"). Space with the scrubber focused is ignored. | `ReplayPlayer.tsx:256-258` |
| m3 | all replays | Status strip is a fixed funnel (Verifying, Finding times, Holding, Booking, Transferring, Done). sms-reschedule ends on "Booking", never "Done"; urgent-escalation shows "Verifying" at 75% and never "Transferring"; "Verifying" appears in a text-only run. At 390 the labels truncate ("Finding ti...", "Transfer..."). | `lib/replay.ts:42-50`, `panels.tsx:138-157` |
| m4 | Twilio replays | Schedule time column wraps to three lines ("Thu Nov / 12 2:00 / PM") at 1440; the row label repeats the status ("Open" under Dr. Patel next to an "Open" pill). At 1280x720 the Bland schedule cuts off mid-row. | `panels.tsx:122-129`, `schedule.json` labels |
| m5 | Twilio diagram | "cancel and book events" overflows the Event bus box edges. | `twilio/diagram-config.ts:33` |
| m6 | replays, dashboards, tests | Header content is max-w-5xl (starts at x=232) while replay content starts at x=16, so the title floats off-axis. Header title is not a link to the route home. | `components/ui/SectionNav.tsx:10-11` |
| m7 | Bland subpages | "Back to the story" goes to /bland at scrollY 0 from replay, dashboard and tests; Twilio goes to /twilio#demos. | `bland/replay/[scenario]/page.tsx:33`, `bland/dashboard/page.tsx:16`, `bland/tests/page.tsx:23` |
| m8 | whiteboards | Sketch round trip unmounts the player, so returning to the replay restarts at 0:00. | `Whiteboard.tsx:373-379,418` |
| m9 | dashboards | StatTile draws a green ▲ for a decrease ("▲ 4.5 pts below control") and on non-deltas ("▲ pilot clinics only", "▲ scheduling calls without a human"). 13% against a 12% target renders as "good". | `components/charts/StatTile.tsx:22-26`; `twilio/dashboard/page.tsx:34-36`; `bland/dashboard/page.tsx:29-31` |
| m10 | dashboards | Handoff reasons: "Billing question" and "Other" share the same gray. Dollars recovered y-axis runs to 50 for data that peaks near 22; SMS delivery ticks are 96.8%, 98.3%. | `charts/palette.ts:11,13-18`, `BreakdownChart.tsx:43`, `LineChart.tsx:27` |
| m11 | /bland/dashboard | "Answered in one ring" paired with "Target answer within 30 s": different units on one tile. | `bland/dashboard/page.tsx:28` |
| m12 | /bland | Latency legend wraps "Network + / STT ~200 / ms" across three lines. | `bland/LatencyBudget.tsx:27-33` |
| m13 | /bland/tests | Names render as lowercase ids ("wrong dob twice", "score 1.00" vs "Score 0.75"); internal notes leak ("Needs a harness step...", "misunderstood_twice global node", "transferred_request"). Cards stretch to row height, leaving large blank cards next to the two Fail cards. | `bland/tests/TestGrid.tsx:32,87,100`; `scenarios.json`; `test-results.json` |
| m14 | 404 inside a route | /twilio/replay/nope renders the neutral 404 without the route header, so there is no way back into the story. | `web/proxy.ts:16`, `app/not-found.tsx` |
| m15 | 390 nav | Section nav scrolls horizontally with no affordance; "Compliance" is clipped to "Complianc" (`sweep-tw-r-sms-390.png`). | `SectionNav.tsx:12` |
| m16 | 390 diagram | Diagram has `min-w-[620px]`, so on phones the right third (Lakeshore cloud, EHR) is off-screen with no scroll hint. | `ArchitectureDiagram.tsx:115` |
| m17 | 390 tap targets | Under 24 px: scrubber markers 12x12, "Back to the story" 17 px tall, "View as table" 16 px, "Must prove" 20 px. Every replay has 45 to 91 interactive elements under 44 px. | `ReplayPlayer.tsx:400`, `ChartFrame.tsx:48`, `TestGrid.tsx:107` |
| m18 | diagram keyboard | SVG nodes get no outline; focus only shifts the stroke from teal to accent (2.67:1 between the two), which is hard to see. | `ArchitectureDiagram.tsx:109-110` |

Checked and working: nav anchors land each section h2 at 160 px under the 61 px sticky header on both routes and from every subpage; node click and Enter open the what/why panel; Escape closes the presenter panel; 2x measured at 2.00x; marker click seeks; transcript tab works; schedule updates on seek (2:40 PM goes to "Offered", 8:40 AM to "Booked"); test filters return 15/5/9/1 cards; "View as table" opens with 8 rows; morph completes in 1.57 to 1.65 s at all sizes; no horizontal page scroll on any page at any size; no JS exceptions.

---

## 2. Page-by-page critique

Word counts are visible words in `<main>` at 1440.

| Page | Words | Height at 1440 | Verdict |
|---|---|---|---|
| / | 75 | 900 | Fine as a neutral page |
| /twilio | 772 | 4,225 px | Brochure |
| /bland | 1,201 | 5,962 px | Brochure, heaviest page |
| /twilio/dashboard | 250 | 1,956 px | Report, not a console |
| /bland/dashboard | 301 | 2,029 px | Report, not a console |
| /bland/tests | 669 | 2,503 px | Strong idea, raw presentation |
| replays | 235 to 312 | fits 900 and 720 | Closest to a product |
| whiteboards | 25 to 35 per step | full screen | Strong opener, wrong content in places |

### / (home)
Clean and neutral. It still says "Patient access demos" in the H1 and "This site walks through..." in the body: the word "demo" on the first screen is the opposite of the realism goal. It is a dead end by design (no links), which is correct for isolation.

### /twilio and /bland (story pages)
- **Hierarchy:** a dark teal marketing hero, then Problem, Architecture, Demos, Rollout, Compliance as stacked card grids. Every section has the same visual weight (h2, grey intro sentence, grid of white cards), so nothing tells the eye what matters. The replay, the strongest asset, is section 3 on /twilio and section 3 on /bland, 2,185 and 3,401 px down.
- **Density:** /bland has 26 cards and 1,201 words before the footer. Discovery questions are full-sentence Q&A paragraphs (5 cards, about 300 words), rollout has phases plus a separate 30-day plan that repeats them, and compliance repeats points already made in Discovery and Architecture. Text is the deliverable here, which is what Jon's feedback is pointing at.
- **Disclaimers:** "illustrative" or "simulated" appears 6 times on /bland (hero, problem intro, demos intro twice, results card, footer) and 4 times on /twilio. Saying it once, in one consistent badge, is more credible than repeating it.
- **Realism:** the page is a pitch deck rendered as a website. A product has a nav with the product name and app sections (Overview, Live, Runs, Tests, Settings), not "Problem / Rollout / Compliance".
- **Consistency:** /twilio has no footer, /bland has one; Twilio demo cards say "Play replay" with a duration eyebrow, Bland says "Watch replay" with a metric line; Twilio back links go to #demos, Bland to the top; dashboard badges use `amber-100` on Twilio and custom `#fff4e0` on Bland.
- **Projector:** the 1280x720 fold is the hero only (`sweep-twilio-1280-fold.png`). Body copy at 14 px and grey #5B6B6E reads poorly on a washed-out projector; the Bland architecture renders with 11.5 px sub-labels.

### Replays (/twilio/replay/*, /bland/replay/*)
- **Best page in the app.** Three-column layout (conversation, live architecture, schedule) with a scrubber fits both 1440x900 and 1280x720 with no scroll (footer bottom 869 and 685).
- **Hierarchy problems:** at rest (0:00) the phone says "No messages yet" and the transcript says "Transcript starts with the call", so the first frame looks empty. The diagram column has 100+ px of white above and below the SVG. A long story sentence and a keyboard hint sit above the work.
- **Realism problems:** the diagram pulse chips and scrubber titles speak in function names (`consent_check`, `list_appointments on Appointment`, "Bland requested verify_patient"). The schedule panel calls itself "Family medicine schedule, Dr. Patel" but every row is Dr. Patel, so the provider column carries no information. The status funnel does not match two of the three Twilio flows.
- **Projector:** at 1280x720 the Bland diagram shrinks to 696x329, putting sub-labels near 8 px; only the box names are readable from the back of a room.
- **Phone (390):** the order is title, metric pill, story paragraph, a clipped diagram, the status strip, then the phone below the fold. The conversation, which is the most legible thing on a phone, is the last thing you see.

### Dashboards
- Good chart craft (validated palette, direct labels on line ends, table fallback), but they read as a static quarterly report: page title "Pilot dashboard", a paragraph explaining that `generate.mjs` made the numbers, eight equal-weight charts, no time selector, no live state, no drill-down. Tooltips are broken (M1).
- The opening paragraph mentions a file name (`generate.mjs`) and a seeded generator twice. That is honest, and it is also the single strongest "this is a demo" signal on the page.
- KPI semantics are off (m9, m11).

### /bland/tests
- The strongest credibility asset in either route: real runs, honest failures, fix notes. Presentation undercuts it: lowercase ids as titles, 10 of 15 cards say "Not yet run", internal grader notes in body text, and the summary line competes with a 60-word intro paragraph. It reads as a QA backlog, not a product's test console.

### Whiteboards
- The best opening idea in the app: one sentence per step at 32 to 64 px, hand-drawn, morphing into the live diagram in 1.6 s. Labels are 29 to 37 px at 1280 and 1440, legible on a projector.
- Content is where it fails: the technical errors in B2 are drawn larger here than anywhere else. The footer hint "click, space or → to continue ← to go back" is audience-visible meta text. The zone labels are pale (2.41:1). There are no hop numbers, so the narration has to carry ordering the drawing should show.

### 404
Clean. Inside a route it loses the route header (m14).

---

## 3. Ten ranked suggestions

**1. Make the replay the home of each route, framed as a product console.**
- What: /twilio and /bland open on a product shell: left rail (Overview, Live, Runs, Tests), top bar with the product name and a single "Simulated runs" status pill, and the replay player as the main content. The story page moves to /twilio/brief (and /bland/brief) as a one-screen handout.
- Why: Jon's feedback is "looks like a demo page" and "too much writing". The replay is already the most product-like surface and it is 2,000+ px down the page. Interviewers who reopen the URL on their own should land in the product, not a brochure.
- Spec: 240 px rail with 4 items and icons; top bar 56 px with product name left, clinic picker "Lakeshore North" and status pill right; content area = current three-column player. Runs list as a table (scenario, outcome, duration, time, "Simulated" tag) feeding the player. Approved operations dashboard slots in as "Overview". No hero, no h2 marketing sections.
- Effort: L. Pages: /twilio, /bland, replays, layouts.

**2. Fix every technical error on the diagram and whiteboard, and draw the trust boundary.**
- What: correct B2 items 1 to 11 and B3, then add a dashed "BAA boundary" and a "PHI never leaves" annotation.
- Why: "whiteboard must be technically correct" is a hard requirement. An SA interviewer probes arrows first.
- Spec: Bland: add a built path Patient -> "Bland number (demo)" -> Speech to text, keep "Lakeshore phone (SIP)" as a dashed production alternative; edge Warm transfer -> Lakeshore phone "transfer"; move EHR into a "Clinic" zone; replace sub-labels with plain words ("Speech to text", "Agent pathway", "Calls and texts out", "Waitlist offers"). Twilio: add Scheduling service -> Messaging "reminder" as the first edge; delete Intelligence -> Verify; add Event bus -> Waitlist; move "Agent LLM" to a "Model provider (BAA)" box outside Lakeshore cloud with an adapter box inside. Stop pulsing production-only boxes: map `lakeshore-phone`, `ehr`, `handoff->flex` to built nodes or to nothing. Whiteboard: bland step 1 shows patient + phone icon with a short "calls" arrow that ends on its own node; keep all edge labels by allowing shorter labels on short edges.
- Effort: M. Pages: both diagram configs, both whiteboard configs, replays.

**3. Give each patient their own phone in the replays.**
- What: fix B1. The left column becomes a stack of conversation threads, one per patient, with the active thread on top.
- Why: prevents the apparent PHI leak and turns the waitlist race (first YES wins) into the visual highlight it should be.
- Spec: add `to_label` (or `patient`) to `messages.json` and the contract; left column shows thread tabs "Maria L. / James C. / Danielle J." with an unread dot when a message arrives in a background thread; on waitlist-backfill auto-switch to the thread that received the latest message. Drop the "Lakeshore Family Health:" prefix inside bubbles, the header already says who sent it.
- Effort: M. Pages: all Twilio replays, `panels.tsx`, replay generator.

**4. Cut the story pages to one screen of words, and ship them as the "brief".**
- What: /twilio/brief and /bland/brief at no more than 250 words each, from 772 and 1,201.
- Why: direct response to "too much writing"; it also makes the page a usable leave-behind on a phone.
- Spec: keep 4 problem numbers and 3 goal numbers as tiles with no notes; replace the 5 discovery cards with 5 one-line questions (no answers, Jon says the answers); collapse rollout to a 4-step horizontal timeline with the gate as a 6 to 8 word caption; delete the Bland "first 30 days" grid (it repeats the phases); compliance becomes 5 chips ("One BAA", "Minimum necessary", "Consent first", "Recording notice", "Audit per call"). One footer line for "illustrative and simulated". Remove discovery answers, compliance paragraphs and the Demos intro paragraph.
- Effort: S. Pages: /twilio, /bland.

**5. Turn events into hops, and make arrows step hop by hop.**
- What: group the 3 to 4 raw events per tool call into one human-readable hop ("Check consent", "Find open times", "Hold 8:40 AM", "Book"), number them, and drive arrows, markers and pulse chips from hops.
- Why: fixes M3 and M4, removes function names from the projector, and is the same data the approved hop-by-hop whiteboard needs.
- Spec: add `hop` and `hop_label` to events at export (or group in `lib/replay.ts`); scrubber shows one 16 px marker per hop with the number inside; Right and Left go to next and previous hop and also pause; pulse chip shows "3 · Hold 8:40 AM" and traces the edge from caller to callee instead of only ringing the box; event list (collapsible, right of the scrubber) shows "3 · 0:32 Hold 8:40 AM · 6 ms". Target 8 to 15 hops per replay instead of 24 to 67 events.
- Effort: M. Pages: all replays, whiteboard work to come.

**6. Replace the Presenter panel with a second-window presenter view.**
- What: P opens `/<route>/replay/<id>?presenter=1` in a new window that follows the main window's clock over `BroadcastChannel`; the on-screen panel is removed.
- Why: fixes M2. Jon gets notes on the laptop screen while the projector shows only the product.
- Spec: presenter window shows the current hop, next hop, the three talking points with the active one bold, elapsed time vs the PRESENTING timings, and raw payload in a collapsed block. Main window shows nothing new.
- Effort: S. Pages: replays.

**7. Make the dashboards look operated, not reported.**
- What: rebuild each dashboard as an operations view: KPI strip, one hero chart, an activity feed, and a "last 24 h / 7 d / pilot" range switch.
- Why: the approved direction; also the fastest way to make the app read as software someone runs every morning.
- Spec: KPI strip of 4 tiles with sparkline and target bar, deltas only where a real delta exists (fix m9); hero chart = pilot vs control no-show; right column = activity feed of the latest runs ("09:14 Maria L. rescheduled by text, 2 replies") that links into the replay; the other 6 charts move to a "Details" tab. Fix tooltip clipping (M1). Replace the generator paragraph with a single "Illustrative data" pill whose tooltip names the seed.
- Effort: M. Pages: both dashboards.

**8. Present the test suite as a test runner.**
- What: /bland/tests becomes a results table with a run header, not a card grid.
- Why: it is the most convincing evidence in the app; today it looks like a backlog.
- Spec: header row "Run 5 of 15 · 3 passed · 2 failed, fixed · 10 queued" with a segmented progress bar; table columns Scenario (Title Case), Category, Expected, Result pill, Duration, Score; failed rows expand to show the fix note; queued rows grey and collapsed by default; move grader notes into the expanded row; filter chips stay. Intro paragraph cut to one sentence.
- Effort: S. Pages: /bland/tests.

**9. Projector and phone pass on the shared components.**
- What: one sweep of type sizes, contrast and mobile order.
- Why: Jon presents at 1280x720 and interviewers reopen on phones; both currently lose information.
- Spec: accent text moves to primary #0F5257 or bold accent on accent/10 backgrounds (fixes M6); diagram sub-labels minimum 13 px at 1280 (drop sub-labels when the rendered scale is under 0.8); whiteboard zone labels to #5B6F80; pulsed node fill to #BFE6DF; at 390 the replay order becomes title, phone or transcript, status, schedule, and the diagram turns into a vertical hop list; whiteboard at under 600 px shows "Best on a laptop" plus a static rendered step 4; tap targets 44 px for back links, markers and table toggles.
- Effort: M. Pages: all.

**10. Remove the remaining demo tells from copy and chrome.**
- What: a copy and chrome pass whose only goal is "would this sentence exist in a real product?"
- Why: Jon's realism feedback is about many small signals adding up.
- Spec: home H1 "Patient access" not "Patient access demos"; one "Simulated" pill in the product top bar instead of per-card eyebrows and per-section paragraphs; delete the keyboard hint line from the replay header (move to the presenter window); delete the whiteboard footer hint (keep "1 of 4"); remove file names (`generate.mjs`, "app/bland/dashboard/generate.mjs") from UI copy; header title links to the route home; route-scoped 404 keeps the route header; silence the optional-file 404s by listing available files in `meta.json`; align Twilio and Bland back links, badges and footers.
- Effort: S. Pages: all.
