# Diagram revamp (agreed with Jon, 2026-11-11)

Goal: both architecture diagrams (live diagram on Interactive/Conversations and the Architecture whiteboard) show the AI agent and the tools it calls, and nothing that is plumbing or not built.

## Shared tool group (both providers, same 8 backend tools)

Laid out as a column between the agent and the Scheduling API, grouped by stage. Each tool box lights on its own `tool.called` event.

| Stage | Box | Backend tool |
|---|---|---|
| Identify | Verify patient | verify_patient |
| Identify | Look up appointments | list_appointments |
| Find | Find open times | find_slots |
| Find | Hold a time | hold_slot |
| Act | Book appointment | book |
| Act | Reschedule | reschedule |
| Act | Cancel | cancel |
| Escalate | Transfer to front desk | handoff (also absorbs Bland "Warm transfer") |

## Twilio diagram (layout A, tools column)

Keep: Patient, Front desk, Voice (ConversationRelay), Messaging (SMS), AI agent, the tool column, Scheduling API (subtitle "consent + audit"), Claude model API (separate box outside the Lakeshore boundary).
Remove: Event bus, Waitlist, Consent + audit box, Flex, EHR.

## Bland diagram (same layout)

Keep: Patient, Front desk, Bland number, Agent pathway, Post-call, the tool column, Scheduling API.
Remove: Speech to text, Text to speech, Webhook nodes (replaced by the tool column), Warm transfer (merged into the Transfer tool), Outbound calls, Waitlist, Clinic phone SIP trunk, EHR.

## Also removed

- Waitlist backfill recorded run from Presentation mode (both providers).
- Waitlist flow tab from the Architecture whiteboard.
- All "production design" boxes; EHR and Flex are mentioned verbally only.

## Whiteboard

Rebuilt with exactly the same boxes so the whiteboard-to-app morph still lines up. Hops renumbered to the agent's real call order (call connects, agent and model, each tool call, reply, transfer branch). Text flow on Twilio keeps the reply, intent classification and find/hold/reschedule path through the tools.
