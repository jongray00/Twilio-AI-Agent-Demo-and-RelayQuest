# Recommendation to the CIO, Lakeshore Family Health

From: Jon Gray, presales engineering. Interview exercise with a fictional customer and synthetic data.
Based on live measurements from 2026-11-14 (RESULTS.md).

## The decision

Start with Path 1 for every caller this quarter, and add Path 2 for rescheduling in a controlled pilot,
with a human one keypress or one sentence away at all times.

## Why

| Your goal | Path 1: classic router | Path 2: AI receptionist |
|---|---|---|
| Answer within 30 s at the Monday 8 to 10 peak | Yes: no queue for the IVR itself, staff only for urgent and VIP | Yes, and it can finish the change on the call |
| 60 percent of scheduling calls without a human | No: it routes and texts a link; the change still needs a web visit | Yes, this is what it is for: it found times, verified by code and moved the visit on a live test |
| No-shows from 18 to 12 percent | Indirectly, through the link | Directly: confirmation text and calendar link at the end of the call |
| Cost per call, before LLM tokens | About 2 cents | About 29 cents for 2.5 minutes, 60 percent of it ConversationRelay |
| Caller wait for the system | About 0.3 s from keypress to decision | Median 2.1 s to the first word on turns with tools (0.6 s without), measured through a laptop tunnel |
| Patient data (PHI) | Voice, Messaging, Studio and Functions are on Twilio's HIPAA eligible list | ConversationRelay is eligible; Agent Connect, Orchestrator and Memory are not today, and the LLM vendor needs its own BAA |

At 3,000 calls a day, Path 1 for all of them is about $66 a day in Twilio usage; Path 2 for reschedules (assumed 40
percent of calls, 1,200 a day) adds about $350 a day before model tokens. Against $9.45M a year lost to no-shows,
the AI path pays for itself if it recovers a small share of the 6 point no-show gap. That is the pilot's
one success metric.

## How I would run it

1. Weeks 1 to 2: Path 1 live. Studio owns the greeting and routing so your operations team can change it;
   one Function holds the records key and the tier rule; the fallback is Twilio-hosted.
2. Weeks 3 to 6: Path 2 pilot on one clinic's line for reschedules only, in ConversationRelay-only mode
   (no Orchestrator or Memory) so no PHI goes to services outside the BAA. Every change needs a Verify code.
   Clinical questions and anything unclear go to staff with a written summary.
3. Gate to scale: measured containment, no-show change versus the control clinics, and a clean audit.
   Add Orchestrator and Memory when they are on the eligible list, or keep memory in your own systems.

## What has to be true first

- A signed Twilio BAA and an LLM provider BAA.
- A2P 10DLC brand and campaign approved (texts to patients' phones are blocked without it: error 30034).
- An approved Trust Hub profile for concurrency (done on the demo account).
- Production hosting with health checks and at least two instances: a hung server keeps the caller in
  silence until a watchdog ends the AI session.

## What would change my mind

If the pilot shows callers prefer the keypad, or containment stays under 40 percent, keep Path 1 and put
the money into the SMS self-service page instead. If Orchestrator and Memory become HIPAA eligible, the
cross-channel memory moment (a patient who called yesterday is recognised by text today) becomes worth
turning on.
