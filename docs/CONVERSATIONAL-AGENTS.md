# Conversational agents and expanded tools (agreed with Jon, 2026-11-11)

Goal: the demos feel like a natural AI conversation, not a script, and visibly show how many tools the agent uses to get a visit handled.

## Conversation

- Twilio Text: no reply codes. The reminder reads like a person ("Hi Maria, see you Thursday at 2:40. Need to move it?") and Claude handles every reply with tools, the same agent as voice.
- Twilio Voice: same tools and tone; prompt rewritten to be conversational.
- Bland: the ~30-node pathway collapses to four loose conversational stages (Greet, Identify, Help, Wrap-up), each with tools attached, plus End call and Transfer nodes. A pathway stays because the live chat demo uses the Pathway Chat API.
- Personality: warm front-desk pro. Friendly, uses the first name, short sentences, a little small talk, narrates what it is doing ("Let me check your insurance real quick"). Concise on voice.

## Tools (16, all real backend calls on mock clinic data)

| Stage | Tool | Status |
|---|---|---|
| Identify | Verify patient | existing |
| Identify | Look up appointments | existing |
| Understand | Check insurance | new (mock eligibility, plan, copay) |
| Understand | Patient preferences | new (preferred provider, time of day, clinic) |
| Understand | Visit-type rules | new (length, eligible providers) |
| Understand | Clinic info | new (hours, address, parking) |
| Find | Find open times | existing |
| Find | Hold a time | existing |
| Act | Book appointment | existing |
| Act | Reschedule | existing |
| Act | Cancel | existing |
| Follow up | Send confirmation | new (captured in demo, never really sent) |
| Follow up | Add to calendar | new (calendar invite link) |
| Follow up | Notify care team | new (note to the provider's team) |
| Follow up | Update EHR | new (mock EHR record write) |
| Escalate | Transfer to front desk | existing |

Firing rule: always the full checklist. Around any booking change the agent runs the Understand tools before searching and the Follow up tools after the change, so a reschedule fires about 12 to 14 calls.

All new tools follow the existing rules: Idempotency-Key on writes, minimum necessary data, audit row, consent check before any outbound touch, Bland tools behind the shared secret.

## Diagram

Same layout (tools column between agent and Scheduling API), compact boxes, six stages: Identify, Understand, Find, Act, Follow up, Escalate. Each box lights when its tool is called, with its arrow into the Scheduling API.

## Recordings

Re-record the Presentation runs (Twilio sms-reschedule and call-me-continuity; Bland inbound-booking and urgent-escalation) through the new agents in capture mode (no real texts or calls), replacing the old recordings.
