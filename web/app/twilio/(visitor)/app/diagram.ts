import type { DiagramConfig } from "../../../../components/diagram/types";
import { captionFor, edgesFor, type FlowEdgeId } from "./flow";
import { componentsFor, type ComponentId } from "../../../../lib/visitor-events";

// Phase 2 diagram for the health app: what the visitor's own chat or call uses, grouped by where it runs.
// The recorded-run board lights a node for a few seconds when one of the visitor's events uses it.

export type NodeId = ComponentId | "browser";

export type LiveNode = { id: NodeId; label: string; sub: string };
export type LiveZone = { id: string; label: string; nodes: NodeId[] };

export const NODES: Record<NodeId, LiveNode> = {
  browser: { id: "browser", label: "Chat or voice", sub: "Conversations and Voice SDKs" },
  conversations: { id: "conversations", label: "Conversations", sub: "Carries the chat" },
  relay: { id: "relay", label: "ConversationRelay", sub: "Speech to text and back" },
  verify: { id: "verify", label: "Verify", sub: "Simulated in this demo" },
  memory: { id: "memory", label: "Orchestrator and Memory", sub: "Remembers past calls" },
  studio: { id: "studio", label: "Studio front desk", sub: "Keypad and routing" },
  function: { id: "function", label: "Function", sub: "Account lookup" },
  agent: { id: "agent", label: "Agent Connect", sub: "Ava on calls; same agent in chat" },
  tools: { id: "tools", label: "Tools", sub: "Calendar and bookings" },
  handoff: { id: "handoff", label: "Handoff", sub: "Summary for staff" },
  records: { id: "records", label: "Records", sub: "Mock patient records" },
  model: { id: "model", label: "Claude", sub: "The language model" },
};

export const ZONES: LiveZone[] = [
  { id: "browser", label: "Your browser", nodes: ["browser"] },
  { id: "twilio", label: "Twilio", nodes: ["conversations", "relay", "verify", "memory", "studio", "function"] },
  { id: "lakeshore", label: "Customer backend", nodes: ["agent", "tools", "handoff", "records"] },
  { id: "model", label: "Model vendor", nodes: ["model"] },
];

export type VisitorEvent = {
  id: number;
  conversation_id?: string | null;
  t: string;
  type: string;
  component?: string;
  label?: string;
  payload?: Record<string, unknown>;
};

/**
 * The nodes one event lights. The shared mapping (componentsFor) decides first; the page adds the parts
 * every such step passes through: a chat reply is written by the agent with the model, a tool runs inside
 * the agent, a voice turn starts in the browser.
 */
export function litFor(e: Pick<VisitorEvent, "type" | "component" | "label">): NodeId[] {
  const out = new Set<NodeId>(componentsFor(e));
  if (e.type === "chat.message") {
    if (e.label === "Ava reply") ["agent", "model"].forEach((n) => out.add(n as NodeId));
    else out.add("browser");
  }
  if (e.type === "tool.called" || e.type === "tool.result" || e.type === "handoff.requested" || e.type === "intent.classified") out.add("agent");
  if (e.type === "voice.turn" || e.type === "call.started") out.add("browser");
  if (e.type === "tac.session") {
    out.add("agent");
    out.add("memory");
  }
  return [...out];
}

/** A short plain description of what an event did, for the "Latest" line under the diagram. */
export function describe(e: Pick<VisitorEvent, "type" | "label">): string | null {
  switch (e.type) {
    case "chat.message":
      return e.label === "Ava reply" ? "Ava replied in the chat" : "Your message reached Ava";
    case "tool.called":
      return e.label ? `Ava used the ${e.label.replace(/_/g, " ")} tool` : "Ava used a tool";
    case "intent.classified":
      return "Claude read your message";
    case "llm.first_token":
      return "Claude started answering";
    case "verify.simulated":
      return "Identity check (simulated Verify)";
    case "booking.confirmed":
      return "Booking confirmed on screen";
    case "handoff.requested":
      return "Handoff to the front desk, with a summary";
    case "call.started":
      return "Your call reached ConversationRelay";
    case "voice.turn":
      return "Ava answered by voice";
    case "voice.interrupt":
      return "You talked over Ava, so she stopped";
    case "memory.recalled":
      return "Memory recalled an earlier call";
    case "memory.saved":
      return "The call goes to Memory in about a minute and a half";
    case "studio.started":
      return "The Studio front desk took the call";
    case "studio.step":
      return "Studio front desk step";
    case "studio.ended":
      return "The front desk finished and the call ended";
    case "crm.lookup":
      return "The Function looked up your account";
    case "frontdesk.answered":
      return "Sam at the front desk answered";
    case "frontdesk.callback":
      return "The front desk offered a callback";
    case "call.limited":
      return "Call capped at 5 minutes";
    default:
      return null;
  }
}

/** The same build as a drawn diagram, for the recorded run shown while the live demo is resting. */
export const replayDiagram: DiagramConfig = {
  zones: [
    { id: "z-browser", label: "Your browser", short: "Browser", x: 0, y: 0, w: 220, h: 420 },
    { id: "z-twilio", label: "Twilio", x: 250, y: 0, w: 280, h: 420, tone: "baa" },
    { id: "z-lake", label: "Customer backend", short: "Lakeshore", x: 560, y: 0, w: 280, h: 420, tone: "phi" },
    { id: "z-model", label: "Model vendor", short: "Model", x: 870, y: 0, w: 220, h: 200, tone: "model" },
  ],
  nodes: [
    { id: "browser", label: "Chat or voice", x: 20, y: 160, w: 180, h: 70, status: "built" },
    { id: "conversations", label: "Conversations", x: 270, y: 40, w: 240, h: 56, status: "built" },
    { id: "relay", label: "ConversationRelay", x: 270, y: 110, w: 240, h: 56, status: "built" },
    { id: "verify", label: "Verify", x: 270, y: 180, w: 240, h: 56, status: "built" },
    { id: "memory", label: "Orchestrator and Memory", x: 270, y: 250, w: 240, h: 56, status: "built" },
    { id: "studio", label: "Studio front desk", x: 270, y: 320, w: 240, h: 56, status: "built" },
    { id: "agent", label: "Agent Connect", x: 580, y: 40, w: 240, h: 56, status: "built" },
    { id: "tools", label: "Tools", x: 580, y: 110, w: 240, h: 56, status: "built" },
    { id: "handoff", label: "Handoff", x: 580, y: 180, w: 240, h: 56, status: "built" },
    { id: "records", label: "Records", x: 580, y: 320, w: 240, h: 56, status: "built" },
    { id: "model", label: "Claude", x: 890, y: 70, w: 180, h: 70, status: "built" },
  ],
  edges: [
    { from: "browser", to: "conversations", bidirectional: true },
    { from: "browser", to: "relay", bidirectional: true },
    { from: "relay", to: "agent", bidirectional: true },
    { from: "conversations", to: "agent", async: true },
    { from: "agent", to: "model", bidirectional: true },
    { from: "agent", to: "tools" },
    { from: "agent", to: "handoff" },
    { from: "studio", to: "records" },
  ],
  notes: {},
};

/** Recorded event components to replay diagram nodes. */
export const replayComponentMap: Record<string, string> = {
  "voice-agent": "relay",
  call: "relay",
  "agent-llm": "model",
  tac: "agent",
  "scheduling-api": "tools",
  ehr: "tools",
  notifications: "tools",
  "care-team": "handoff",
  verify: "verify",
  memory: "memory",
  waitlist: "tools",
  crm: "records",
};

/** One step of a recorded run, in ms from its start (the game finale builds the same schedule). */
export type RecordedItem = {
  at: number;
  event?: Pick<VisitorEvent, "type" | "component" | "label" | "payload">;
  line?: { speaker: string; text: string };
};

/** What the recorded run shows at `t` ms: the lines said so far, when each node was last used, and the latest step. */
export function recordedState(items: RecordedItem[], t: number) {
  const lines: { speaker: string; text: string }[] = [];
  const litAt: Partial<Record<NodeId, number>> = {};
  let lastLine: string | null = null;
  for (const it of items) {
    if (it.at > t) break;
    if (it.line && it.line.text.trim()) lines.push(it.line);
    if (it.event) {
      for (const n of litFor(it.event)) litAt[n] = it.at;
      lastLine = describe(it.event) ?? lastLine;
    }
  }
  return { lines, litAt, lastLine };
}

/** The same recorded run for the architecture diagram (flow.ts): when each arrow was last used, and the latest caption. */
export function recordedFlow(items: RecordedItem[], t: number) {
  const litAt: Partial<Record<FlowEdgeId, number>> = {};
  let caption: string | null = null;
  for (const it of items) {
    if (it.at > t) break;
    if (it.event) {
      for (const e of edgesFor(it.event)) litAt[e] = it.at;
      caption = captionFor(it.event) ?? caption;
    }
  }
  return { litAt, caption };
}
