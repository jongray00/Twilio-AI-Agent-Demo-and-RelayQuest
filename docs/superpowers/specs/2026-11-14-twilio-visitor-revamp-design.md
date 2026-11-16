# Twilio route revamp: guided health app and the Lakeshore Town game

Date: 2026-11-14. Author: Jon Gray, with Claude. Status: draft for Jon's approval.

## Intent

A Twilio hiring manager will open the hosted `/twilio` route on their own, with Jon absent. In one sitting
they should experience a working AI receptionist on Jon's own Twilio account, see how it is built, and then
play a short game that teaches the conversational AI build (prep guide Path 2). Every screen must make the
next click obvious. The current route has too many pages and the current Quest teaches the wrong things and
is not fun; both are replaced.

Success: a hiring manager who has never seen the app finishes the tour and the game without help, and
leaves knowing Jon can build, explain and present a Twilio conversational AI solution.

## Goals

1. A landing page at `/twilio` with one choice: "Explore the health app" or "Play the game". The health
   app is the recommended first step; the game is reachable directly for people who choose it.
2. A guided health app: chat with Ava (text or voice, switchable) beside an architecture diagram that lights
   up as each component works, driven by a spotlight guide that tells the visitor what to click next.
3. A master architecture page that shows the whole build, Phase 1 and Phase 2 labelled, with Jon's
   recommendation of when to use which.
4. The end of the tour prompts the visitor to play the game.
5. A walkable pixel game, "Lakeshore Town", that covers the Path 2 build. Main path about 5 minutes,
   optional extras up to about 10 minutes. Finale is a real browser call to Ava.
6. Jon's presenter console survives at a hidden address for Jon's own interview.

## Non-goals

- No texting anywhere on `/twilio` (Jon's account cannot send SMS; avoid 10DLC confusion). Verify uses demo
  approval. Booking confirmations are shown on screen.
- No outage simulation for visitors. The fallback Function exists and is explained, not triggered.
- The keypad router (Path 1) is not a step in the tour; it appears on the master architecture page and is
  exercised inside the simulated front desk (below).
- No changes to `/bland`, to the neutral `/` page, or to shared components beyond vendor-neutral additions.
- Hosting is decided after the build is finished. Nothing in this design may tie it to one host.
- No TwilioQuest names, characters, art or text. Credit it as inspiration only.

## Anti-goals (would be a failure even if it works)

- A visitor stuck on a screen, not knowing what to click.
- A game that feels like a quiz form with a map on top.
- A visitor quitting the game halfway because the end is not in sight.
- Anything that looks like real patient data or a real clinic. All data stays synthetic and labelled.
- A live call left running (no ghost calls): every call has a time cap and is verified ended.

## Constraints

- Project rule change: `CLAUDE.md` says the public site never places live calls or sends messages. For
  `/twilio` this changes to: live chat with Ava and live browser calls on Jon's account are allowed; no
  texting. Update `CLAUDE.md` accordingly. `/bland` keeps the old rule.
- Route isolation rules in `CLAUDE.md` stay in force.
- Every Twilio API, SDK and widget detail is checked against current Twilio docs before it is coded.
- Jon's interview is Tue 2026-11-17. The hidden presenter console must keep working through that date.
  Visitor-page work must not break it.

## Approaches considered

1. **Rebuild inside the current Lakeshore app (chosen).** New visitor pages replace the old ones under
   `/twilio` on the existing Next.js and FastAPI app. Reuses the agent, tools, Verify, Studio flows,
   Functions, signature checks and diagram, all live-tested on 2026-11-14.
2. A new standalone app. Clean start, but duplicates and re-proves the Twilio pieces, and two copies drift.
3. Health app in place, game as its own site. Separates code but makes two things to host and breaks the
   one guided experience.

Jon chose 1.

## Decisions Jon made

| Topic | Decision |
|---|---|
| Landing | Choose health app or game; health app first, then prompted to the game |
| Health app layout | Chat with the agent beside a live architecture diagram |
| Guide style | Spotlight coach marks (page dims except the target, bubble says what to do and why, Skip tour) |
| Visual theme (health app) | Clinical light: white and teal, patient-portal feel |
| Tour scope | AI path only; keypad router lives on the master architecture page |
| Chat mode | Visitor can switch between text chat and voice (browser SDK) |
| Verify | Simulated on screen, no Verify API call per visitor. The panel says it is simulated because the demo account does not text, and that production uses Twilio Verify; the master architecture page links to the real verified test call (CA87ad2233) |
| Texting | None anywhere |
| Handoff | Simulated front desk, built from Phase 1 parts |
| Outage simulation | No |
| Presenter console | Kept at a hidden address |
| Access | Anyone with the link; no token gate. Site stays noindex |
| Game feel | Walkable world, characters, a clear objective, pull to continue |
| Game progression | Talk to characters, answer their questions to unlock zones |
| Game finale | One real browser call to Ava; zones light up as the call uses them |
| Game length | About 5 minutes on the main path, about 10 with extras |
| Encouragement | Progress always visible, end in sight, reactions and rewards along the way |
| Game look | Cozy clinic town, warm 16-bit pixel art |
| Build approach | Rebuild inside the current app |

## The visitor journey

### 1. Landing (`/twilio`)

Clinical light. One sentence on what this is (a fictional clinic group, synthetic data, Jon's build on
Twilio), two large choices: "Explore the health app (recommended first, about 5 minutes)" and "Play
Lakeshore Town (about 5 minutes)". A small line: built by Jon Gray. No other navigation.

### 2. Health app tour (`/twilio/app`)

Layout: chat panel on the left, architecture diagram on the right, Chat/Voice switch above the chat.
The spotlight guide runs on top. Steps (builder may refine wording and split or merge steps):

1. Welcome. "You are Maria Lopez, a synthetic patient. Ava is the clinic's AI receptionist."
2. Spotlight the chat box: "Ask Ava to move your Tuesday appointment." Diagram lights Agent Connect, the
   model and the calendar tool as the reply streams.
3. Ava asks to verify. Spotlight the Verify panel: "Changes need proof it is you. Simulated here because this
   demo account does not text; in production this is Twilio Verify." Verify lights.
4. Pick a time; the on-screen confirmation card appears.
5. Spotlight the chat: "Now ask Ava a medical question, for example about your medication." Handoff lights;
   a staff summary card slides in showing what the front desk receives.
6. Spotlight the Chat/Voice switch: "Try the same conversation by voice." Microphone permission is asked
   only here. In voice, ConversationRelay lights, and a handoff reaches the simulated front desk (below).
   Voice is optional; Skip continues the tour.
7. Memory: "Ask Ava what your appointment is now." She answers from memory of this conversation. Memory
   lights.
8. Spotlight the master architecture link: "See the whole build."
9. On the master architecture page, a final bubble: "Ready to learn how it works? Play Lakeshore Town."

Hints: each step has a Hint button showing an example message to type. If the visitor does something other
than the expected action, the guide waits and does not break.

The diagram lights from real backend events for this visitor's session only.

### 3. Simulated front desk (voice handoff, proves Phase 1)

When Ava hands off a voice call, the call continues into a Studio flow on the same call (no extra leg):

1. Studio receives the handoff (webhook and TwiML, signature checked).
2. Gather: "Please confirm your four digit account number." The visitor uses an on-screen keypad; the
   browser SDK sends the digits. Redirect repeats the prompt on no input.
3. Run Function: looks the patient up in the mock records system, returns tier and the handoff summary.
4. Split on tier: VIP or urgent hears "This is Sam at the front desk" reading back the handoff summary;
   standard is offered a callback slot shown on screen.
5. Call-status events stream to the diagram. The fallback Function sits under the TwiML App and number.

In chat mode, a handoff shows the staff summary card and suggests switching to voice to hear the front desk.

### 4. Master architecture page (`/twilio/architecture`)

One diagram of the whole build. Phase 2 (ConversationRelay, Agent Connect, model, tools, Verify,
Orchestrator, Memory, simulated front desk) and Phase 1 (Studio, Function, records lookup, TwiML verbs,
signatures, fallback, status callbacks) labelled. Click a component for a short card: what it does, why it
was chosen, the measured number where one exists (RESULTS.md), and the trade-off. A short "Which path when"
panel adapted from CIO-RECOMMENDATION.md. Ends with the call to play the game.

### 5. Lakeshore Town (`/twilio/game`)

A walkable top-down town in warm 16-bit pixel art beside a lake. The player picks a character and walks
with arrow keys or WASD (and tap-to-walk on touch). Objective shown at all times: "Get Maria's appointment
moved, then call Ava at the phone box." A progress strip "Zone N of 5" stays on screen, and the phone box
at the end of the path is visible from the start.

Zones, in order along one path. Each building has a character who explains their part in two or three lines,
then asks two or three questions; correct answers unlock the gate to the next zone. Wrong answers get a hint
and another try; there is no fail state.

| # | Building | Character's job | Covers (prep guide Path 2) |
|---|---|---|---|
| 1 | Relay Tower | The operator who turns speech to text and back | ConversationRelay: STT, TTS, barge-in; why not rebuild STT on raw Media Streams (8 kHz mu-law) |
| 2 | Agent House | The agent's desk | Agent Connect `on_message_ready`, the model behind an adapter, tools |
| 3 | Verify Gate | The gatekeeper | Verify vs custom OTP: fraud and SMS pumping, channel fallback, pricing |
| 4 | Front Desk | Sam, the human | Human handoff with context: handoffData, summary, Flex or third-party desk |
| 5 | Memory Library | The librarian | Conversations model, Orchestrator, Memory across sessions and channels |
| Finale | Phone box | | Real browser call to Ava |

Optional extras for the 10 minute path: a Studio Workshop side building (the ConversationRelay widget as the
low-code route), side characters with deeper questions, notes that explain a mechanism, and bonus badges.
Extras never block the main path and are not counted in the progress strip.

Encouragement: the character's reaction when a zone opens, a key or badge per zone, a "halfway there"
moment after zone 3, and a short recap of what the player learned before the call.

Finale: at the phone box, a recap screen, then a real browser call to Ava. As the player talks, the town
map lights the buildings the call uses (Relay Tower on speech, Agent House on replies, Verify Gate on the
code, Front Desk on handoff, Memory Library on recall). The call ends with a completion screen and a link
back to the master architecture page.

Look: original characters and recoloured town tiles. Building signs name the real component. The game has
its own warm palette; the health app stays Clinical light.

## Technical shape

- Web: Next.js app under `web/app/twilio/`. New routes: landing, `app`, `architecture`, `game`. Old visitor
  pages removed from `/twilio` (Operations dashboard, Conversations replays, Brief, Whiteboard, Interactive,
  Prep guide coverage, the current Quest, portal and dashboard).
- Presenter console: the current Live page moves to a hidden, unlinked address, disabled unless a presenter
  setting is on, noindex.
- Backend: FastAPI under `backend/app/twilio/`. Reuse the agent, tools, Verify gate (visitor path uses a simulated check, the presenter path keeps
  real Verify), Studio flows, Functions, signature validation, status and event feeds.
- Chat: a web chat channel to the same agent core as voice, through Twilio Agent Connect if it supports a
  web channel (to be confirmed against Twilio's docs); otherwise a direct WebSocket from the browser to the
  backend that calls the same agent loop. Same conversation and memory as voice.
- Voice: Twilio Voice JavaScript SDK in the browser, access token from the backend, a TwiML App pointing at
  the ConversationRelay entry. One call leg per visitor; the front desk runs on the same call.
- Game engine: Phaser 3 inside the Next.js page. Town tiles from a Kenney CC0 pixel pack (credited);
  characters drawn or recoloured for Lakeshore.
- Per-visitor isolation: each visitor gets their own synthetic Maria Lopez and appointments, so two
  visitors at once never see each other's changes; the diagram and game light only from that visitor's
  events.
- Safety caps: every call has a time limit and is verified ended; per-visitor limits on chat turns and calls
  to stop runaway use.

## Calls made after the builder check (Claude's, for Jon to check)

1. **Presenter console is protected.** Calls to the main number (Jon's Dev Phone demo) keep today's
   handoff to the staff softphone. Visitor browser calls carry an entry flag from the TwiML App and take the
   simulated Studio front desk. Before Tue 2026-11-17, every change is followed by preflight and the
   existing scripted presenter calls; if anything on the presenter path regresses, visitor work waits.
2. **Memory is real and per visitor.** Each visitor gets their own Memory profile keyed to a visitor id
   (stored in the browser), so chat, voice and the game finale are one conversation for that visitor.
   Switching chat to voice mid-tour continues the same conversation. A visitor who goes straight to the game
   has no history, so on the finale call the Memory Library lights when Ava saves the call summary, and
   lights again on recall if they return.
3. **The finale is a guided call.** On-screen prompts walk the player through: ask to move the
   appointment, verify, pick a time, ask a medical question, then the front desk with its on-screen keypad.
   Each building lights when its event arrives. If the player goes off script, prompts wait; buildings not
   reached stay unlit and the completion screen still shows.
4. **Each visitor gets their own synthetic Maria.** The demo patient and appointments are copied per
   visitor id and deleted after 24 hours. This is a vendor-neutral "demo session" concept in core, not
   Twilio-specific.
5. **Abuse limits, not cost limits.** Per-visitor caps (chat turns, calls per hour, 5 minute call limit)
   plus one configurable account-wide daily ceiling. When a limit trips, the visitor sees "The live demo is
   resting. Here is a recorded run" and a replay plays in the same place.

## Left to the builder

- Exact copy for each guide step, hint and character line, within the decisions above.
- The question bank (two or three per zone, plus extras), accurate to current Twilio docs.
- Component structure, state management, event plumbing, and how per-visitor sessions are keyed.
- Whether chat goes through Agent Connect or a direct WebSocket, after checking the docs.
- Map layout, sprite choices and animation, within the cozy town look.
- How the hidden presenter address is gated.
- Tests and live verification steps, following the project's existing scripts and call caps.
