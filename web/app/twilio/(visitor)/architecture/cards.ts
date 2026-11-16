// Card copy for the master architecture page. Every number or claim cites its source in a comment.
// Sources (all in the repo root): RESULTS.md, CIO-RECOMMENDATION.md, docs/prep/*.md.
// Nothing marked UNVERIFIED in those docs is used here as a fact. Written copy rule: no em dashes.

import type { ArchId } from "./diagram";

export type Card = {
  what: string;
  why: string;
  number?: string;
  tradeoff: string;
  evidence?: { text: string; sid?: string };
  hipaa?: string;
};

export const CARDS: Record<ArchId, Card> = {
  relay: {
    // what/why: MEDIA-STREAMS-VS-CONVERSATIONRELAY.md "Say it in 30 seconds" (raw audio is 8 kHz mu-law; ConversationRelay does STT, TTS, turn handling, interruption; "Choose ConversationRelay by default").
    what: "Twilio turns the caller's speech into text, speaks our reply, and handles interruptions. Our server only exchanges plain text over a WebSocket.",
    why: "The alternative, Media Streams, hands you raw 8 kHz mu-law audio and you build speech to text, text to speech and turn handling yourself. ConversationRelay is the default unless you need the audio itself.",
    // number: RESULTS.md summary table, "Biggest cost line": ConversationRelay $0.07 per minute, about 60 percent.
    number: "$0.07 per minute, about 60 percent of the AI call's cost.",
    // tradeoff: TOOL-SELECTION.md options table: "Per-minute fee on top of voice; provider choices set by Twilio".
    tradeoff: "A per-minute fee on top of voice, and Twilio chooses the speech providers.",
    // evidence: RESULTS.md "Every path, run live", TAC barge-in, call CA1dc8a932.
    evidence: { text: "Real test call: two interruptions handled, the agent stopped, listened and continued.", sid: "CA1dc8a932" },
    // hipaa: HIPAA-AND-DATA.md section 1 table, Conversation Relay "Yes, asterisk"; turn detection option excluded.
    hipaa: "On Twilio's HIPAA eligible list (follow the asterisk guidance). Its turn detection option is not.",
  },
  agent: {
    // what: TAC-ORCHESTRATOR-MEMORY.md section 1: middleware between LLM code and Twilio; calls on_message_ready; does not run AI logic.
    what: "An SDK between our model code and Twilio. It handles channels, sessions, signature checks, memory retrieval and the handoff plumbing, then calls our on_message_ready function with the message.",
    why: "We write the model and tools; Twilio carries the plumbing. It also gives voice and text one shared session.",
    // number: RESULTS.md summary table, "Code we own" for Path 2: 718 lines (tac_agent.py + verify.py) on top of the shared 493-line tool agent.
    number: "718 lines of our code (agent plus verification) on top of a shared 493-line tool agent.",
    // tradeoff: TAC doc section 1: "does not run your AI logic"; TAC 2.5.0 has no Anthropic adapter (measured); TOOL-SELECTION/TAC table: gives up control of the loop and HIPAA coverage.
    tradeoff: "It does not decide when to escalate or run the AI logic. Version 2.5.0 has no Anthropic adapter, so we format the tools and call Claude ourselves. We give up some control of the loop.",
    hipaa: "Not on Twilio's HIPAA eligible list today (HIPAA-AND-DATA.md). Keep real patient data out of it, or use ConversationRelay-only mode.",
  },
  model: {
    // number: RESULTS.md summary table and "How the latency was measured": median 2.1 s, p90 5.2 s (22 streams), 0.59 s median with no tool first (5 streams); model claude-haiku-5-5; excludes end-of-speech detection, TTS and network; laptop behind a Cloudflare tunnel.
    what: "Claude reads the transcript, decides what to say, and calls tools. It sits behind our own adapter, so the model can be swapped.",
    why: "Twilio does not connect to a model for you. Keeping the model behind an adapter keeps the build portable.",
    number: "Median 2.1 s to the first spoken word on turns that use tools (p90 5.2 s over 22 streams). 0.6 s when no tool is needed first.",
    tradeoff: "Slow turns are two or three model rounds with tools between them. The timer excludes end-of-speech detection, speech synthesis and the phone network, and ran from a laptop behind a tunnel.",
    // hipaa: CIO-RECOMMENDATION.md patient data row: the LLM vendor needs its own BAA.
    hipaa: "Twilio's BAA does not cover the model vendor, which needs its own.",
  },
  tools: {
    // number: RESULTS.md summary table, "Server-side decision time": tool calls median 2 ms (56 calls), max 16 ms.
    what: "The actions Ava can take: find open times, move a booking, and hand off to a person. Each is a small function the model calls.",
    why: "The model only talks. Tools make the change real, so a call can finish the job instead of sending a link.",
    number: "Tool calls median 2 ms over 56 calls, max 16 ms.",
    tradeoff: "The tools are fast. The wait a caller feels is the model's rounds around them, so each extra tool round adds delay.",
    // evidence: RESULTS.md "Every path, run live", TAC booking with Verify, call CAe39fae5e: 16 tool calls, reschedule committed.
    evidence: { text: "Real test call: 16 tool calls, then the reschedule was committed.", sid: "CAe39fae5e" },
  },
  verify: {
    // what/why: VERIFY-VS-CUSTOM-OTP.md "Say it in 30 seconds" (managed OTP, Fraud Guard, rate limits, expiry and attempt caps).
    what: "Twilio's managed one-time-code service. Twilio generates and checks the code, and applies fraud protection, rate limits, expiry and attempt caps.",
    why: "A custom code build means owning fraud detection, retries and number registration. Verify removes that for a per-success fee.",
    // number: VERIFY-VS-CUSTOM-OTP.md pricing table (pricing page checked 2026-11-14): $0.05 per successful verification plus channel fees; SMS $0.0083 each.
    number: "$0.05 per successful verification plus the channel fee ($0.0083 per US text).",
    // tradeoff: same doc: SMS and voice channel fees are charged whether or not delivered; Verify SMS to a Twilio number failed 30038 so the lab uses a voice call (RESULTS.md "Limits and quirks").
    tradeoff: "SMS and voice attempts are charged even when the code is not used. In this lab a text to a Twilio number is filtered (error 30038), so the real test used a voice call. In this visitor demo Verify is simulated and no code is sent.",
    // evidence: RESULTS.md "Every path, run live", TAC Verify only, call CA87ad2233.
    evidence: { text: "Real test call (presenter path): code sent, heard, spoken back, status approved.", sid: "CA87ad2233" },
    // hipaa: HIPAA-AND-DATA.md: Verify eligible for SMS, Voice and Push only.
    hipaa: "Verify for SMS, voice and push is on the HIPAA eligible list.",
  },
  orchestrator: {
    // what: TAC-ORCHESTRATOR-MEMORY.md section 2: organizes calls and texts into conversations linked to a profile; GROUP_BY_PROFILE; measured live.
    what: "Groups voice calls and texts into one conversation per patient, tied to a profile.",
    why: "The same patient reaching us by call and by text should not feel like two strangers.",
    // number: same doc, price: Orchestrator $0.0002 per 1K characters (pricing page).
    number: "$0.0002 per 1,000 characters.",
    // tradeoff: same doc: needs the new Console and accepting the terms; a conversation stayed INACTIVE past its closed timeout and had to be closed through the API.
    tradeoff: "It needs setup in the new Console, and a conversation stayed open past its timeout in our test until we closed it through the API.",
    // evidence: same doc, measured: booking call, confirmation text and follow-up text landed in one conversation.
    evidence: { text: "Measured: a booking call, its confirmation text and a follow-up text landed in one conversation." },
    // hipaa: HIPAA-AND-DATA.md section 1.
    hipaa: "Not on Twilio's HIPAA eligible list today.",
  },
  memory: {
    // what/number: TAC-ORCHESTRATOR-MEMORY.md section 3: about 2 minutes after quiet, 6 observations and 1 summary; spike results S1: extraction about 90 s after a call.
    what: "Keeps observations and summaries for each patient across channels, so a later chat or call starts with context.",
    why: "Callers should not repeat themselves. Memory is context, not the system of record.",
    number: "About 1.5 to 2 minutes after a call goes quiet, the profile holds the new observations and a summary.",
    // tradeoff: same doc: "not intended for use with sensitive information"; recall mode `once` here, `always` costs $0.007 each time; RESULTS.md: about 29 cents (once) versus about 35 cents (every turn).
    tradeoff: "Not intended for sensitive information, and recall every turn costs more: about 35 cents a call against 29 cents when it recalls once per conversation.",
    evidence: { text: "Measured: a later text was recognised, Memory recalled 6 observations and 1 summary, and the agent verified identity before disclosing anything." },
    hipaa: "Not on Twilio's HIPAA eligible list today.",
  },
  conversations: {
    // what: TAC-ORCHESTRATOR-MEMORY.md section 4: classic Conversations: threads with participants and messages; chat, WhatsApp, SMS channels; $0.05 per active user per month; HIPAA eligible.
    what: "Twilio's classic Conversations API, which carries the web chat as a thread of messages.",
    why: "Use classic Conversations when you need chat or group messaging, or HIPAA coverage today.",
    number: "Starts at $0.05 per active user per month.",
    tradeoff: "It is the older product. Orchestrator is the newer one built for AI continuity.",
    hipaa: "Conversations (classic) is on the HIPAA eligible list (chat, SMS, MMS, group texting).",
  },
  frontdesk: {
    // what: TAC-ORCHESTRATOR-MEMORY.md section 1 (handoff tool, ConversationRelay end with handoff data, own action_url route) and section 5 (Studio resumes on the handoff data).
    what: "When Ava hands off, ConversationRelay ends with a summary, and a Studio flow takes the same call. Here it asks for your account number on a keypad and a simulated person, Sam, answers.",
    why: "A person is always one sentence away, and the summary means the patient does not repeat themselves.",
    tradeoff: "Agent Connect's own handler for this step ends the call, so we run our own action route. On the presenter's number the handoff rings a staff softphone instead of the simulation.",
    // evidence: RESULTS.md "Every path, run live", TAC handoff call CA858a972f.
    evidence: { text: "Real test call: handoff tool, session ended with handoff data, staff client dialed with a whisper, spoken fallback on no answer.", sid: "CA858a972f" },
    hipaa: "Studio is on the HIPAA eligible list (follow the asterisk guidance).",
  },
  studio: {
    // what/why: TOOL-SELECTION.md section 2 and options table: ops-owned flows that change often.
    what: "A visual flow builder. The keypad router is a flow: ask for the account number, run a Function, split on the patient's tier, then speak or connect to staff.",
    why: "Operations can change greetings and routing without a developer.",
    // number: RESULTS.md summary: keypress to routing decision 312 ms (Riverside lab, warm); TOOL-SELECTION.md: Studio "starts at $0.0025 per flow execution".
    number: "312 ms from keypress to routing decision. Starts at $0.0025 per flow execution.",
    // tradeoff: TOOL-SELECTION.md section 2 limits: hard to read past a few dozen widgets; 10 s per outbound request.
    tradeoff: "Logic gets hard to read past a few dozen widgets, and each outbound request is limited to 10 seconds.",
    // evidence: RESULTS.md run-live table, Studio router standard: execution FNe63eaafb.
    evidence: { text: "Real execution: ask for the account, look it up, route by tier.", sid: "FNe63eaafb" },
    hipaa: "Studio is on the HIPAA eligible list (follow the asterisk guidance).",
  },
  function: {
    // what: TOOL-SELECTION.md options table: thin glue; RESULTS.md: Studio version is 20-state flow plus 67 lines of Functions.
    what: "A small Twilio-hosted JavaScript handler. Studio calls it to look up the account and apply the tier rule.",
    why: "It keeps the records key and the tier rule in one place, hosted by Twilio.",
    // number: RESULTS.md summary: CRM lookup 2 to 11 ms (6 lookups); Studio version 67 lines of Functions.
    number: "Records lookup 2 to 11 ms over 6 lookups. 67 lines of Function code.",
    // tradeoff: TOOL-SELECTION.md: 10 s execution, 30 concurrent per account; measured: Studio saw an empty 200 when a Function returned 502.
    tradeoff: "10 seconds to run and 30 at once per account. Studio saw an empty success when a Function failed, so it returns explicit results such as records_down instead of error codes.",
    // evidence: RESULTS.md run-live, Studio router CRM down: FN74175ea7.
    evidence: { text: "Real execution with the Function broken on purpose: the flow took the records-down path to staff.", sid: "FN74175ea7" },
    hipaa: "Functions are on the HIPAA eligible list.",
  },
  records: {
    // what: RESULTS.md summary: CRM lookup; Fails toward A person (records down, no answer, unknown account after 3 tries).
    what: "The mock patient records the Function reads by account number. All data here is synthetic.",
    why: "Both paths need to know who is calling before deciding what to do.",
    number: "2 to 11 ms per lookup.",
    tradeoff: "If the records are down or the account is unknown after three tries, the caller goes to a person instead of a guess.",
    evidence: { text: "Real call: unknown account, re-asked, gave up after 3 tries.", sid: "CAe61742ca" },
  },
  twiml: {
    // what: VOICE-ARCHITECTURE.md TwiML verbs table: Say, Gather (timeout 5 s, finishOnKey #), Redirect; WEBHOOKS.md section 1: Twilio asks your URL what now.
    what: "Instructions Twilio runs in order. Say speaks, Gather collects keypad digits, and Redirect moves the call to a new instruction document. Each time a decision is needed, Twilio asks our URL again.",
    why: "It is the plainest way to build a router: no framework, and every step is visible.",
    // number: RESULTS.md summary: webhook in to routing decision 4 ms; Path 1 raw version 338 lines (classic.py + crm.py).
    number: "4 ms from webhook in to routing decision. The raw version is 338 lines.",
    // tradeoff: TOOL-SELECTION.md: your own server means you own uptime, TLS and signature checks.
    tradeoff: "We own the uptime, the certificate and the signature checks. After a Redirect, any later instruction is ignored.",
    // evidence: RESULTS.md run-live: raw router, standard 1003, call CAb50da5a6.
    evidence: { text: "Real call on the presenter's lab number: Gather, then a records lookup in 11 ms and a routing decision.", sid: "CAb50da5a6" },
    hipaa: "Voice, Messaging and Studio are on the HIPAA eligible list.",
  },
  signature: {
    // what: SIGNATURE-AND-SECURITY.md section 1: HMAC-SHA1 over the exact URL plus sorted parameters, keyed with the Auth Token.
    what: "Twilio signs every webhook. We recompute the signature with Twilio's validator and reject any mismatch.",
    why: "Without it, anyone who finds the URL could pretend to be Twilio.",
    // number: RESULTS.md run-live: forged and tampered webhooks (2026-11-14 22:25 UTC): unsigned 403, forged 403, signed 200, one parameter changed 403.
    number: "Unsigned 403, forged 403, correctly signed 200, one parameter changed 403.",
    // tradeoff: SIGNATURE-AND-SECURITY.md "Why tunnels and proxies break it".
    tradeoff: "The rebuilt URL must match the one Twilio called exactly. A tunnel with a stale address made even correctly signed requests return 403 in our lab.",
    evidence: { text: "Measured on 2026-11-14: each rejection showed up on the live feed." },
  },
  fallback: {
    // Explained, not demonstrated (per brief). Measured lab calls from RESULTS.md "Failure behaviour"; WEBHOOKS.md: Twilio waits at most 15 seconds then uses the fallback.
    what: "A Twilio-hosted Function that answers when our server cannot, so the caller still reaches a person.",
    why: "Because it lives on Twilio, it keeps working when our own server is down.",
    // number: RESULTS.md failure table: hung webhook before the call: 15 s of silence then fallback (CA6d577e); server killed mid AI conversation: error 64105 and fallback in the same second (CAd140a113).
    number: "A hung server cost the caller 15 seconds of silence before the fallback. A killed server reached it in the same second.",
    // tradeoff: RESULTS.md failure table: frozen server, the WebSocket stayed open and the caller heard silence until they hung up.
    tradeoff: "A frozen server that keeps its connection open is the worst case: the caller hears silence until they hang up, so production needs health checks and a watchdog.",
    evidence: { text: "Explained here, not demonstrated: this demo has no outage button. These numbers come from the presenter's lab calls." },
    hipaa: "Functions are on the HIPAA eligible list.",
  },
  status: {
    // what: WEBHOOKS.md section 1: informational webhooks only need a plain 200 OK; RESULTS.md intro: every leg checked for end_time.
    what: "Twilio posts call progress to a URL we choose, and Event Streams can send the same events to a sink. Both only need a plain 200 OK in return.",
    why: "It is how the demo knows a call really ended, and how the presenter's live feed stays accurate.",
    // tradeoff: WEBHOOKS.md section 1: needs an internet-reachable URL; self-signed HTTPS refused.
    tradeoff: "Needs a public HTTPS address. A self-signed certificate is refused.",
    evidence: { text: "Every automated test call was checked for an end time afterward." },
  },
};

// "Which path when" panel. Source: CIO-RECOMMENDATION.md, "The decision" and the "Why" table.
export const WHICH_PATH = {
  keypad: {
    title: "Keypad router (Phase 1)",
    lines: [
      "About 2 cents per call.",
      "About 0.3 s from keypress to routing decision.",
      "It routes and sends a link; the change itself needs a web visit.",
      "Voice, Messaging, Studio and Functions are on Twilio's HIPAA eligible list.",
    ],
  },
  ai: {
    title: "AI receptionist (Phase 2)",
    lines: [
      "About 29 cents for 2.5 minutes before model tokens, 60 percent of it ConversationRelay.",
      "Median first word 2.1 s with tools, 0.6 s without.",
      "It finds times, verifies by code and moves the visit on the call.",
      "ConversationRelay is eligible; Agent Connect, Orchestrator and Memory are not today.",
    ],
  },
  recommendation:
    "Start with the keypad router for every caller this quarter. Add the AI receptionist for rescheduling in a controlled pilot, with a person one keypress or one sentence away at all times.",
  changeMind:
    "If callers prefer the keypad, or the pilot's containment stays under 40 percent, keep the keypad router and spend on the text self-service page instead.",
};
