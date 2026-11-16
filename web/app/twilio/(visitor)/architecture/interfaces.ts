// The Interfaces lens of the architecture whiteboard, restored from the earlier board (lens-content.ts) and updated
// to today's visitor build: for every numbered hop, the function or interface it calls (drawn on the arrow in place
// of the plain label), how it was built, and the pseudocode steps (pseudo.ts) shown beside the sketch.
// Pure data, checked by scripts/test-whiteboard-layout.mjs. Every name matches backend/app/twilio, backend/app/llm,
// twilio/functions and the web client.

import type { PathId } from "./whiteboard";

export type IfaceRow = { k: string; v: string };
export type HopIface = {
  /** Short function or interface name, drawn on the arrow in the Interfaces lens. */
  tag: string;
  /** Pseudocode steps (pseudo.ts ids) for this hop, in order. */
  code: string[];
  rows: IfaceRow[];
};

export const LENSES = ["flow", "interfaces"] as const;
export type BoardLens = (typeof LENSES)[number];
export const LENS_TITLE: Record<BoardLens, string> = { flow: "Flow", interfaces: "Interfaces" };

const VERIFY: HopIface = {
  tag: "Verify API",
  code: ["verify"],
  rows: [
    { k: "Calls", v: "Tools send_verification_code and check_verification_code, which call Verify verifications.create and verification_checks.create." },
    { k: "Today", v: "Simulated for website visitors: you are signed in as your own synthetic patient, so no code is sent to anyone." },
    { k: "Built in", v: "backend/app/twilio/verify.py, tac_agent.py" },
  ],
};

const TOOLS: HopIface = {
  tag: "tool calls",
  code: ["tools"],
  rows: [
    { k: "Calls", v: "list_appointments, find_slots, hold_slot, book, reschedule, cancel and handoff_to_front_desk." },
    { k: "Protocol", v: "JSON tool calls from the model, run in process against the clinic's scheduling services." },
    { k: "Retries", v: "Writes carry an Idempotency-Key (the message or call SID plus the tool call id) and replay the first result." },
    { k: "Audit", v: "Every tool call writes an audit row; date of birth and phone are masked in events." },
    { k: "Built in", v: "backend/app/twilio/agent.py, backend/app/services" },
  ],
};

export const IFACES: Record<PathId, Record<string, HopIface>> = {
  chat: {
    "1": {
      tag: "POST /visitor/start",
      code: ["token"],
      rows: [
        { k: "Calls", v: "POST /twilio/visitor/start, answered by start() in visitor.py, which calls mint_token() and opens your Conversation." },
        { k: "Protocol", v: "HTTPS, JSON in and out." },
        { k: "Auth", v: "The token is signed with an API key secret on the server; the auth token never leaves it." },
        { k: "Returns", v: "One Access Token (JWT) with a ChatGrant and a VoiceGrant, plus the Conversation SID." },
        { k: "Built in", v: "backend/app/twilio/visitor.py, web.py" },
      ],
    },
    "2": {
      tag: "sendMessage()",
      code: ["send"],
      rows: [
        { k: "Calls", v: "conv.sendMessage(text) in the Conversations JavaScript SDK." },
        { k: "Protocol", v: "The SDK's own WebSocket to Twilio." },
        { k: "Auth", v: "The Access Token's ChatGrant." },
        { k: "Built in", v: "web/app/twilio/(visitor)/app/ChatPanel.tsx" },
      ],
    },
    "3": {
      tag: "onMessageAdded",
      code: ["chat-webhook"],
      rows: [
        { k: "Calls", v: "POST /twilio/web/conversations-webhook, handled by conversations_webhook()." },
        { k: "Protocol", v: "HTTPS form POST. We answer 200 at once and Ava replies in the background, so a slow model never makes Twilio retry." },
        { k: "Auth", v: "X-Twilio-Signature, checked by verify_conversations_webhook() before anything is read." },
        { k: "Payload", v: "ConversationSid, Author, Body and MessageSid (a repeat MessageSid is ignored)." },
        { k: "Built in", v: "backend/app/twilio/web.py" },
      ],
    },
    "4": {
      tag: "_text_turn()",
      code: ["chat-turn"],
      rows: [
        { k: "Calls", v: "_answer() runs interactive._text_turn(): the same agent and tools that answer calls." },
        { k: "Protocol", v: "In process, Python." },
        { k: "Payload", v: "Your message plus the conversation so far." },
        { k: "Built in", v: "backend/app/twilio/web.py, interactive.py, agent.py" },
      ],
    },
    "5": {
      tag: "stream_chat()",
      code: ["model"],
      rows: [
        { k: "Calls", v: "adapter.stream_chat(), our one wrapper around the Anthropic Messages API (messages.stream)." },
        { k: "Protocol", v: "HTTPS, streaming, with tool use." },
        { k: "Auth", v: "API key from the server environment." },
        { k: "Built in", v: "backend/app/llm/adapter.py" },
      ],
    },
    "6": VERIFY,
    "7": TOOLS,
    "8": {
      tag: "messages.create",
      code: ["chat-reply"],
      rows: [
        { k: "Calls", v: "post_conversation_message() calls conversations(sid).messages.create(author=\"Ava\")." },
        { k: "Protocol", v: "Conversations REST API, HTTPS." },
        { k: "Auth", v: "API key and secret on the server." },
        { k: "Built in", v: "backend/app/twilio/web.py, gateway.py" },
      ],
    },
    "9": {
      tag: "messageAdded",
      code: ["chat-show"],
      rows: [
        { k: "Calls", v: "conv.on(\"messageAdded\") in the Conversations SDK shows Ava's reply." },
        { k: "Protocol", v: "Pushed over the SDK's WebSocket; no polling." },
        { k: "Built in", v: "web/app/twilio/(visitor)/app/ChatPanel.tsx" },
      ],
    },
  },
  voice: {
    "1": {
      tag: "connect()",
      code: ["call"],
      rows: [
        { k: "Calls", v: "new Device(token) then device.connect() in the Voice JavaScript SDK." },
        { k: "Protocol", v: "WebRTC audio from the page; no phone number is dialed." },
        { k: "Auth", v: "The Access Token's VoiceGrant, which names our TwiML App." },
        { k: "Built in", v: "web/app/twilio/(visitor)/app/voice.ts, VoicePanel.tsx" },
      ],
    },
    "2": {
      tag: "POST /tac/twiml",
      code: ["voice-webhook"],
      rows: [
        { k: "Calls", v: "The TwiML App's voice URL, POST /twilio/tac/twiml. gate_incoming() checks the caller, inbound_twiml() picks the greeting." },
        { k: "Auth", v: "X-Twilio-Signature on every request." },
        { k: "Time limit", v: "As a website call starts, _cap_call() sets calls(sid).update(time_limit=300): no website call outlives five minutes." },
        { k: "Built in", v: "backend/app/twilio/tac_agent.py" },
      ],
    },
    "3": {
      tag: "<Connect>",
      code: ["twiml"],
      rows: [
        { k: "Returns", v: "TwiML <Connect action=\"/twilio/tac/after-relay\"><ConversationRelay url=\"wss://.../twilio/tac/ws\">." },
        { k: "Options", v: "A welcome greeting, interruptible by any speech." },
        { k: "Built in", v: "backend/app/twilio/tac_agent.py (mount, inbound_twiml)" },
      ],
    },
    "4": {
      tag: "WebSocket /tac/ws",
      code: ["relay"],
      rows: [
        { k: "Protocol", v: "WebSocket, JSON messages: setup, prompt and interrupt in; text tokens out." },
        { k: "Runs", v: "Agent Connect owns the socket and the session; on_interrupt() keeps what the caller heard." },
        { k: "Built in", v: "backend/app/twilio/tac_agent.py" },
      ],
    },
    "5": {
      tag: "memory",
      code: ["memory"],
      rows: [
        { k: "Calls", v: "Agent Connect recalls Memory once per session; _with_memory() folds it into the prompt." },
        { k: "Groups", v: "Orchestrator keeps the call in the same conversation as your earlier chat and calls." },
        { k: "Built in", v: "backend/app/twilio/tac_agent.py" },
      ],
    },
    "6": {
      tag: "on_message_ready",
      code: ["agent-connect", "model"],
      rows: [
        { k: "Calls", v: "Agent Connect calls on_message() for every prompt; agent_turn() streams Claude through stream_chat()." },
        { k: "Protocol", v: "HTTPS streaming to the model; each token goes straight back to ConversationRelay." },
        { k: "Built in", v: "backend/app/twilio/tac_agent.py, backend/app/llm/adapter.py" },
      ],
    },
    "7": VERIFY,
    "8": TOOLS,
    "9": {
      tag: "POST /call-status",
      code: ["status"],
      rows: [
        { k: "Calls", v: "StatusCallback posts to /twilio/feed/call-status; Event Streams posts CloudEvents to /twilio/feed/event-stream." },
        { k: "Auth", v: "Both are signed and checked." },
        { k: "Payload", v: "CallSid, CallStatus and CallDuration; Event Streams arrives late and out of order, so each event keeps its own time." },
        { k: "Built in", v: "backend/app/twilio/feed.py" },
      ],
    },
    "10": {
      tag: "after_relay()",
      code: ["relay-end", "redirect"],
      rows: [
        { k: "Calls", v: "Ava sends {type: end, handoffData}. Twilio posts HandoffData to /twilio/tac/after-relay, and after_relay() answers <Redirect>." },
        { k: "Goes to", v: "The Studio flow's webhook URL, so the same call continues in the front desk flow." },
        { k: "Auth", v: "X-Twilio-Signature." },
        { k: "Built in", v: "backend/app/twilio/tac_agent.py" },
      ],
    },
    "11": {
      tag: "Gather Input",
      code: ["studio-gather"],
      rows: [
        { k: "Widget", v: "Studio Gather Input On Call asks for your account number." },
        { k: "Answer", v: "The on-screen keypad sends real keypad tones with call.sendDigits()." },
        { k: "Built in", v: "twilio/studio/lakeshore-front-desk.json, app/Keypad.tsx" },
      ],
    },
    "12": {
      tag: "Run Function",
      code: ["studio-function", "function", "studio-say"],
      rows: [
        { k: "Calls", v: "Studio Run Function front-desk, which calls GET /twilio/crm/front-desk with the call SID and the digits." },
        { k: "Auth", v: "Protected Function (signed by Twilio); the records key travels in a header, never the URL." },
        { k: "Returns", v: "tier and summary. A 4 second timeout keeps it under Studio's 10 second limit." },
        { k: "Built in", v: "twilio/functions/functions/front-desk.protected.js, backend/app/twilio/crm.py" },
      ],
    },
    "13": {
      tag: "fallback URL",
      code: ["fallback"],
      rows: [
        { k: "Calls", v: "The TwiML App's fallback URL: the Twilio-hosted /fallback Function." },
        { k: "When", v: "Our voice URL errors, answers non-2xx or misses the 15 second limit." },
        { k: "Does", v: "A website visitor hears an apology and the call ends; the phone line dials the front desk." },
        { k: "Built in", v: "twilio/functions/functions/fallback.protected.js" },
      ],
    },
  },
};
