# Ava health app redesign (2026-11-15)

Decisions from Jon (in chat, 2026-11-15):

1. **Diagram:** bring back the older drawn architecture diagram from the earlier interactive page ("A": boxes with arrows, flow lighting hop by hop), not today's grouped tiles. Source of the old version: snapshot `.superpowers/sdd/twilio-visitor-revamp/snaps/base/web/app/twilio/web-client.ts` (twilioChatDiagram / twilioCallDiagram / flows), `web/app/twilio/(console)/interactive/*`, and `web/components/diagram/ArchitectureDiagram.tsx` (still in the repo). Reference screenshot: `docs/screenshots/diagram-revamp-twilio-interactive.jpg`.
2. **Under the hood:** every arrow is labelled with the real Twilio API or message it carries, and glows when that message happens:
   - Voice SDK access token, TwiML App webhook, `<Connect><ConversationRelay>`
   - ConversationRelay WebSocket messages: `setup`, `prompt`, `interrupt`, `end` with handoffData
   - Agent Connect `on_message_ready`, model call, tool calls
   - Conversations API (chat) webhook `onMessageAdded`; Orchestrator capture; Memory recall
   - Verify (simulated on the visitor path; label it so); `<Redirect>` into Studio; Studio Gather and Run Function; status callbacks; REST call update (time limit)
3. **Chat:** suggested reply bubbles (tap to send) so the visitor rarely types. Bubbles change with the conversation state (for example: "Move my next appointment", "Yes, please move it", "Can I take ibuprofen with my blood pressure medicine?", "What time is my appointment now?").
4. **Fewer clicks:** the spotlight guide is used only for critical steps (at most 2 or 3, e.g. first message, switching to voice). Everything else is discoverable from the bubbles and the lit diagram. No step should require clicking Next to proceed.
5. **See the code:** a code panel, like tryit.signalwire.com, showing the real code that runs (from this repo: the TwiML/ConversationRelay setup, `on_message`/agent turn, tool functions, the Verify gate, the handoff/after-relay, the Studio flow JSON, the Function). The relevant lines highlight as the conversation progresses, driven by the same visitor events as the diagram. Read-only, syntax highlighted, switchable files/tabs, auto-scroll to the active block.
6. **Latency per hop:** each turn, show measured latency for each hop subtly on the diagram (small muted numbers near the arrows, e.g. "STT→prompt", "first token 812 ms", "tool 4 ms", "TTS start"), not flashy; plus a quiet per-turn total. Use timings the backend already records (llm.first_token, tool latency, crm lookup) and add timestamps where missing (e.g. prompt received, first token sent, reply complete). Label estimates honestly; never invent numbers.
7. **Theme:** the health app keeps Clinical light. Landing and RelayQuest have their own themes.

Unchanged: per-visitor isolation, simulated Verify, no texting, voice via the browser SDK, Studio front desk with keypad, limits and resting mode, call safety (300 s cap, hang-up on leave).
