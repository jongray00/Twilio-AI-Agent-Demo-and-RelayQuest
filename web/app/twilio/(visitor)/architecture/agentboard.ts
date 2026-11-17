// The Agent tab of /twilio/architecture: inside Ava and the backend. One agent loop serves chat and calls; it
// asks Claude, runs the tools Claude asks for through one router, and answers on the channel it came from.
// Same hand-drawn board as the Chat and Voice paths (Sketch.tsx), checked by scripts/test-whiteboard-layout.mjs.
// Every name matches backend/app/twilio (web.py, tac_agent.py, agent.py) and backend/app/services.

import type { DiagramNode, DiagramZone } from "@/components/diagram/types";
import type { BoardPath } from "./whiteboard";

export type AgentNodeId =
  | "conversations" | "relay" | "studio" | "chatwh" | "socket" | "loop" | "router"
  | "patients" | "scheduling" | "support" | "handoff" | "records" | "model";

const RH = 80;
const node = (id: AgentNodeId, label: string, sub: string, x: number, y: number, w: number, h = RH): DiagramNode => ({
  id, label, sub, x, y, w, h, status: "built",
});

const ZONES: DiagramZone[] = [
  { id: "twilio", label: "Twilio (BAA)", x: 0, y: 0, w: 250, h: 590, tone: "baa" },
  { id: "lakeshore", label: "Lakeshore backend (PHI)", short: "Lakeshore (PHI)", x: 290, y: 0, w: 1360, h: 590, tone: "phi" },
  { id: "model", label: "Model vendor (BAA)", short: "Model (BAA)", x: 570, y: 630, w: 260, h: 150, tone: "model" },
];

const NODES: DiagramNode[] = [
  node("conversations", "Conversations", "onMessageAdded", 30, 70, 190),
  node("relay", "ConversationRelay", "text over WebSocket", 30, 330, 190),
  node("studio", "Studio", "front desk flow", 30, 460, 190),
  node("chatwh", "Chat webhook", "web.py", 320, 70, 170),
  node("socket", "Call socket", "tac_agent.py", 320, 330, 170),
  node("loop", "Ava agent loop", "agent.py, one for both", 600, 70, 210, 340),
  node("router", "Tool router", "gate, retry key, audit", 925, 200, 190, 210),
  node("patients", "Patients", "verify, list visits", 1230, 70, 200),
  node("scheduling", "Scheduling", "find, hold, book, move", 1230, 200, 200),
  node("support", "Visit support", "checklist, follow-ups", 1230, 330, 200),
  node("handoff", "Handoff", "engagement.handoff", 1230, 460, 200),
  node("records", "Records", "mock data, audit log", 1470, 70, 160, 470),
  node("model", "Claude", "Haiku, prompt cached", 600, 675, 200),
];

export const AGENT: BoardPath = {
  id: "agent",
  title: "Agent",
  goal: "Inside Ava: one agent loop for chat and calls, and the backend tools it can call.",
  zones: ZONES,
  nodes: NODES,
  hops: [
    { n: "1", label: "onMessageAdded", from: "conversations", to: "chatwh", style: "async",
      detail: "A chat message arrives as the Conversations onMessageAdded webhook. web.py checks the Twilio signature, then starts a chat turn." },
    { n: "2", label: "prompt", from: "relay", to: "socket",
      detail: "On a call, ConversationRelay sends what the caller said as a prompt message over the WebSocket that tac_agent.py holds open." },
    { n: "3", label: "chat turn", from: "chatwh", to: "loop",
      detail: "The chat turn calls agent.run_text_turn with the system prompt, the patient's history and the new message." },
    { n: "4", label: "call turn", from: "socket", to: "loop",
      detail: "The call turn runs the same loop through tac_agent.agent_turn, with the voice prompt and what Memory recalled about the caller." },
    { n: "5", label: "stream, tool_use", from: "loop", to: "model",
      detail: "Each round sends the conversation and all 18 tool definitions to Claude through adapter.stream_chat. Claude streams text, tool_use blocks, or both." },
    { n: "6", label: "run tools", from: "loop", to: "router",
      detail: "For every tool_use block the loop calls run_agent_tool. Rounds repeat until Claude answers with text and no tool calls, up to 20 rounds." },
    { n: "7", label: "verify, list", from: "router", to: "patients", then: ["records"],
      detail: "verify_patient and list_appointments read the patient record. On the website you are already signed in, so verify_patient is only for an unknown caller." },
    { n: "8", label: "slots, bookings", from: "router", to: "scheduling", then: ["records"],
      detail: "find_slots, hold_slot, book, reschedule and cancel. Writes carry an idempotency key, the message or call SID plus the tool call id, so a retry replays the first result." },
    { n: "9", label: "checklist", from: "router", to: "support", then: ["records"],
      detail: "Before offering times: check_insurance, get_patient_preferences, get_visit_type_rules, get_clinic_info. After a change: send_confirmation, add_to_calendar, notify_care_team, update_ehr." },
    { n: "10", label: "handoff", from: "router", to: "handoff", then: ["records"],
      detail: "handoff_to_front_desk records the reason and a one-line summary, and ends the AI session. Every tool call also writes an audit row." },
    { n: "11", label: "tool_result", from: "router", to: "loop",
      detail: "Each result goes back to the loop as a tool_result block, and the loop asks Claude again with it." },
    { n: "12", label: "reply text", from: "loop", to: "chatwh",
      detail: "When Claude answers with text only, the chat turn ends with Ava's reply." },
    { n: "13", label: "messages.create", from: "chatwh", to: "conversations",
      detail: "web.py posts the reply into the thread with the Conversations REST API, and it appears in your chat." },
    { n: "14", label: "tokens", from: "loop", to: "socket",
      detail: "On a call the loop streams Claude's words to the socket as they arrive, so speech can start before the reply is finished." },
    { n: "15", label: "text to speak", from: "socket", to: "relay",
      detail: "tac_agent.py sends each piece of text to ConversationRelay, which speaks it. If the caller talks over Ava, she stops." },
    { n: "16", label: "Redirect", from: "handoff", to: "studio",
      detail: "After a handoff on a call, Ava ends the relay with the summary and the action URL answers with <Redirect> into the Studio front desk flow." },
  ],
};

/** The code shown beside each step (pseudo.ts ids). */
export const AGENT_CODE: Record<string, string[]> = {
  "1": ["chat-webhook"], "2": ["relay"], "3": ["chat-turn"], "4": ["agent-connect"], "5": ["model"], "6": ["tools"],
  "7": ["tools"], "8": ["tools"], "9": ["tools"], "10": ["relay-end"], "11": ["tools"], "12": ["chat-turn"],
  "13": ["chat-reply"], "14": ["agent-connect"], "15": ["relay"], "16": ["redirect"],
};

/** What each box is, in one or two plain sentences (the box popover). */
export const AGENT_BLURBS: Record<AgentNodeId, string> = {
  conversations: "Twilio Conversations carries the chat and posts each new message to our webhook.",
  relay: "ConversationRelay turns the caller's speech into text for Ava and speaks her text back.",
  studio: "The Studio front desk flow takes the call after a handoff.",
  chatwh: "Our webhook for chat messages. It checks the Twilio signature, runs a turn and posts the reply.",
  socket: "Our WebSocket for calls. It feeds each prompt to the agent and streams the reply back.",
  loop: "The agent loop: ask Claude, run the tools it asks for, repeat until it answers. Chat and calls share it.",
  router: "Runs one tool call: checks the patient may do it, makes writes safe to retry, and writes an audit row.",
  patients: "Signs a caller in by name and date of birth, and lists their upcoming visits.",
  scheduling: "Finds open times, holds one for two minutes, and books, moves or cancels a visit.",
  support: "Insurance, preferences, visit rules and clinic info before a change, and the follow-ups after it.",
  handoff: "Records why Ava handed off and a short summary for the front desk.",
  records: "The mock patient records and the audit log every tool call writes to.",
  model: "Claude reads the conversation and the tool list, and answers with text or tool calls.",
};
