// The hand-drawn architecture whiteboard for /twilio/architecture: one board per visitor path (chat or voice),
// each drawing only the boxes that path uses. Restored from the earlier whiteboard (web chat and web call tabs),
// updated to today's visitor build. Pure data (no React), checked by scripts/test-whiteboard-layout.mjs.
// Every hop matches app/flow.ts and the backend routes it names. No texting: the visitor path sends no SMS.

import type { DiagramNode, DiagramZone } from "@/components/diagram/types";
import type { Flow, FlowHop } from "@/lib/flows";
import type { ArchId } from "./diagram";

export type PathId = "chat" | "voice";
export type BoardNodeId =
  | "chat" | "voice" | "conversations" | "voiceapp" | "relay" | "fallback" | "studio" | "orchestrator" | "verify" | "function"
  | "api" | "agent" | "tools" | "records" | "model";

/** A numbered hop plus the sentence shown under the sketch while it is the latest one drawn. */
export type BoardHop = FlowHop & { detail: string };
/** The boards: one per visitor path, plus the Agent tab (agentboard.ts). */
export type BoardId = PathId | "agent";
export type BoardPath = Flow & { id: BoardId; goal: string; hops: BoardHop[]; zones: DiagramZone[]; nodes: DiagramNode[] };

// Grid: five rows and the columns of each zone, in board units. Both boards share it, so a box shared by both
// paths stays put when the toggle changes.
const R = [40, 170, 300, 430, 560];
const RH = 80;
const A = 250, B = 490, C = 730, L = 970, RC = 1210;
const W = 160;

export const ZONES: DiagramZone[] = [
  { id: "browser", label: "Your browser", short: "Browser", x: 0, y: 0, w: 185, h: 680 },
  { id: "twilio", label: "Twilio (BAA)", x: 225, y: 0, w: 685, h: 680, tone: "baa" },
  { id: "lakeshore", label: "Lakeshore backend (PHI)", short: "Lakeshore (PHI)", x: 950, y: 0, w: 440, h: 680, tone: "phi" },
  { id: "model", label: "Model vendor (BAA)", short: "Model (BAA)", x: 1420, y: 120, w: 180, h: 170, tone: "model" },
];

const node = (id: BoardNodeId, label: string, sub: string, x: number, y: number, w: number, h: number, simulated = false): DiagramNode => ({
  id, label, sub, x, y, w, h, status: simulated ? "production" : "built",
});

const N: Record<BoardNodeId, DiagramNode> = {
  chat: node("chat", "Chat", "Conversations SDK", 12, R[0], 160, R[1] + RH - R[0]),
  voice: node("voice", "Voice SDK", "browser call, keypad", 12, R[1], 160, R[4] + RH - R[1]),
  voiceapp: node("voiceapp", "TwiML App", "Programmable Voice", A, R[0], W, R[1] + RH - R[0]),
  fallback: node("fallback", "Fallback Function", "", A, R[2], 130, RH),
  conversations: node("conversations", "Conversations", "the chat thread", B, R[1], W, RH),
  relay: node("relay", "ConversationRelay", "speech to text, back", B, R[1], W, RH),
  studio: node("studio", "Studio front desk", "", B, R[4], W, RH),
  orchestrator: node("orchestrator", "Orchestrator and Memory", "", C, R[2], W, RH),
  verify: node("verify", "Verify", "simulated here", C, R[3], W, RH, true),
  function: node("function", "Function", "account lookup", C, R[4], W, RH),
  api: node("api", "Webhooks and tokens", "signature checked", L, R[0], W, RH),
  agent: node("agent", "Ava agent", "Agent Connect", L, R[1], W, R[3] + RH - R[1]),
  tools: node("tools", "Tools", "calendar, bookings", RC, R[3], W, RH),
  records: node("records", "Records", "mock patient data", RC, R[4], W, RH),
  model: node("model", "Claude", "behind our adapter", 1430, 170, 160, RH),
};

const nodesFor = (ids: BoardNodeId[], subs: Partial<Record<BoardNodeId, string>> = {}) =>
  ids.map((id) => (subs[id] !== undefined ? { ...N[id], sub: subs[id] } : N[id]));

export const CHAT: BoardPath = {
  id: "chat",
  title: "Chat",
  goal: "You type; Conversations carries it to the same agent.",
  zones: ZONES,
  nodes: nodesFor(["chat", "conversations", "verify", "api", "agent", "tools", "records", "model"], { agent: "same agent as calls" }),
  hops: [
    { n: "1", label: "Access token", from: "chat", to: "api",
      detail: "The page asks our backend (POST /visitor/start) for one Access Token with a chat grant and a voice grant, signed with an API key, never the auth token." },
    { n: "2", label: "sendMessage", from: "chat", to: "conversations",
      detail: "You type. The Conversations SDK adds your message to a Conversations thread." },
    { n: "3", label: "onMessageAdded", from: "conversations", to: "api", style: "async",
      detail: "Conversations posts the onMessageAdded webhook to our backend, which checks Twilio's signature before it reads anything." },
    { n: "4", label: "Chat turn", from: "api", to: "agent",
      detail: "The webhook hands your message to Ava, the same agent and tools that answer the calls." },
    { n: "5", label: "Ask Claude", from: "agent", to: "model",
      detail: "Ava sends the conversation to the model vendor through our own adapter and streams the answer back." },
    { n: "6", label: "Verify gate", from: "agent", to: "verify", built: false,
      detail: "Before changing a booking Ava checks it is really you. On this visitor path Verify is simulated: no code is sent." },
    { n: "7", label: "Tool calls", from: "agent", to: "tools", then: ["records"],
      detail: "The model calls tools: find open times, hold one, move the visit, or hand off. The tools read and write the mock records." },
    { n: "8", label: "messages.create", from: "api", to: "conversations",
      detail: "Our backend posts Ava's reply into the thread with the Conversations REST API." },
    { n: "9", label: "Reply appears", from: "conversations", to: "chat",
      detail: "The SDK's messageAdded event shows Ava's reply in your chat." },
  ],
};

export const VOICE: BoardPath = {
  id: "voice",
  title: "Voice",
  goal: "You call from the browser; Ava answers, and a person is one sentence away.",
  zones: ZONES,
  nodes: nodesFor(["voice", "voiceapp", "fallback", "relay", "studio", "orchestrator", "verify", "function", "api", "agent", "tools", "records", "model"]),
  hops: [
    { n: "1", label: "Call connects", from: "voice", to: "voiceapp",
      detail: "The Voice SDK places a WebRTC call to the TwiML App with device.connect, using the Access Token the page already holds." },
    { n: "2", label: "Voice webhook", from: "voiceapp", to: "api", style: "async",
      detail: "Twilio asks our backend what to do with the call. The request is signed, and the signature is checked." },
    { n: "3", label: "Connect relay", from: "voiceapp", to: "relay",
      detail: "Our answer is TwiML: <Connect><ConversationRelay>. From here Twilio turns speech into text and Ava's text back into speech." },
    { n: "4", label: "Text both ways", from: "relay", to: "agent",
      detail: "ConversationRelay and Ava exchange plain text over a WebSocket, and Agent Connect runs the session. If you talk over Ava, she stops." },
    { n: "5", label: "Memory recall", from: "agent", to: "orchestrator",
      detail: "Orchestrator groups the call into your conversation, and Memory brings back what earlier calls left behind." },
    { n: "6", label: "Ask Claude", from: "agent", to: "model",
      detail: "Ava sends the transcript to the model vendor through our own adapter and streams the answer to ConversationRelay." },
    { n: "7", label: "Verify gate", from: "agent", to: "verify", built: false,
      detail: "Before changing a booking Ava checks it is really you. On this visitor path Verify is simulated: no code is sent." },
    { n: "8", label: "Tool calls", from: "agent", to: "tools", then: ["records"],
      detail: "The model calls tools: find open times, hold one, move the visit, or hand off. The tools read and write the mock records." },
    { n: "9", label: "Status callbacks", from: "voiceapp", to: "api", style: "async",
      detail: "Twilio posts call progress to our status callback, and on the presenter's number Event Streams feeds the live log too. Both only need a 200 OK." },
    { n: "10", label: "Redirect", from: "voiceapp", to: "studio",
      detail: "When you ask for a person, Ava ends the relay with a summary, and our action URL answers with <Redirect> into the Studio front desk flow." },
    { n: "11", label: "Keypad digits", from: "studio", to: "voice",
      detail: "Studio asks for your account number with Say and Gather, and you answer on the on-screen keypad." },
    { n: "12", label: "Run Function", from: "studio", to: "function", then: ["records"],
      detail: "Studio runs a Twilio Function that reads the account and the handoff summary from the records. A simulated person, Sam, answers." },
    { n: "13", label: "If we fail", from: "voiceapp", to: "fallback", style: "failure",
      detail: "If our backend does not answer, Twilio uses the fallback URL: a Twilio-hosted Function that answers even when our server is down. Explained here, not demonstrated." },
  ],
};

export const PATHS: Record<PathId, BoardPath> = { chat: CHAT, voice: VOICE };

/** The cards a box opens (copy in cards.ts). The browser boxes have a short note of their own instead. */
export const NODE_CARDS: Partial<Record<BoardNodeId, ArchId[]>> = {
  conversations: ["conversations"],
  voiceapp: ["twiml"],
  relay: ["relay"],
  fallback: ["fallback"],
  studio: ["frontdesk", "studio"],
  orchestrator: ["orchestrator", "memory"],
  verify: ["verify"],
  function: ["function"],
  api: ["signature", "status"],
  agent: ["agent"],
  tools: ["tools"],
  records: ["records"],
  model: ["model"],
};

export const BROWSER_NOTES: Partial<Record<BoardNodeId, { title: string; text: string }>> = {
  chat: {
    title: "Chat in your browser",
    text: "The Conversations JavaScript SDK runs in the page. It signs in with the Access Token from our backend and shows each message as it is added to the thread.",
  },
  voice: {
    title: "Voice in your browser",
    text: "The Voice JavaScript SDK makes a WebRTC call from the page, so no phone number is dialed. The on-screen keypad sends real keypad tones to the Studio front desk.",
  },
};

/** What each box is, in one or two plain sentences. This is the only text the box popover shows. */
export const BOX_BLURBS: Record<BoardNodeId, string> = {
  chat: "The chat window on this page. You type, and Ava's replies show up here.",
  voice: "The call button on this page. It phones Ava from your browser, so no real phone number is dialed.",
  conversations: "Twilio Conversations keeps the chat as a thread of messages and delivers each one in both directions.",
  voiceapp: "When the call starts, Twilio asks our server what to do next and follows the answer.",
  relay: "ConversationRelay turns the caller's speech into text and speaks Ava's reply back out loud.",
  fallback: "A backup Twilio Function that answers if our server is down, so the caller still reaches a person.",
  studio: "Twilio Studio runs the keypad menu when Ava hands the call to the front desk.",
  orchestrator: "Remembers each patient across chats and calls, so Ava starts every conversation with context.",
  verify: "Twilio Verify sends a one-time code to prove the person is the patient. It is simulated in this demo.",
  function: "A small Twilio Function that looks up the patient's account for the Studio menu.",
  api: "Our server's webhooks. Twilio calls them to report what is happening, and we check each one really came from Twilio.",
  agent: "Our code that decides what Ava says. Twilio Agent Connect hands it each customer message and delivers the reply.",
  tools: "The things Ava can do for a patient, like finding open times and moving a booking.",
  records: "Made-up patient records that Ava and the keypad menu look things up in.",
  model: "The AI model that reads the conversation and writes Ava's reply.",
};
