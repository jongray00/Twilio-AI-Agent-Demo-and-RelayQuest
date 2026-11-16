import type { DiagramConfig, DiagramNode } from "@/components/diagram";
import type { OpsEvent } from "@/lib/ops";

export type BoardId = "classic" | "ai";
export type Board = { id: BoardId; tab: string; config: DiagramConfig; nodesFor: (e: OpsEvent) => string[] };

// A 3-column grid sized to the panel (about 620 px wide), so labels render near their real size.
const COL = 230;
const ROW = 112;
const node = (id: string, label: string, sub: string, col: number, row: number): DiagramNode => ({ id, label, sub, x: col * COL, y: row * ROW, w: 205, h: 72, status: "built" });

const classicNodes = [
  node("caller", "Caller", "Dev Phone", 0, 0),
  node("number", "Phone number", "main line", 1, 0),
  node("fallback", "Fallback Function", "Twilio-hosted", 2, 0),
  node("raw", "Raw webhook server", "classic voice", 0, 1),
  node("studio", "Studio flow", "router", 1, 1),
  node("fn", "Function", "lookup", 2, 1),
  node("staff", "Staff softphone", "VIP and urgent", 0, 2),
  node("sms", "Messaging", "SMS link", 1, 2),
  node("crm", "Mock CRM", "tier by account", 2, 2),
];

const aiNodes = [
  node("caller", "Caller", "Dev Phone", 0, 0),
  node("number", "Phone number", "main line", 1, 0),
  node("relay", "ConversationRelay", "STT, TTS, barge-in", 2, 0),
  node("staff", "Staff softphone", "receives context", 0, 1),
  node("orchestrator", "Orchestrator", "one conversation", 1, 1),
  node("tac", "TAC", "on_message_ready", 2, 1),
  node("memory", "Conversation Memory", "observations", 0, 2),
  node("verify", "Verify", "one-time code", 1, 2),
  node("claude", "Claude", "the model", 2, 2),
  node("sms", "Messaging", "texts, same thread", 0, 3),
  node("tools", "Tools + Lakeshore", "scheduling, EHR", 2, 3),
];

const edge = (from: string, to: string, label?: string) => ({ from, to, label });

const classic: DiagramConfig = {
  zones: [],
  nodes: classicNodes,
  edges: [edge("caller", "number"), edge("number", "studio"), edge("studio", "fn"), edge("fn", "crm"), edge("number", "raw"), edge("studio", "sms"), edge("studio", "staff"), edge("number", "fallback")],
  notes: {},
};
const ai: DiagramConfig = {
  zones: [],
  nodes: aiNodes,
  edges: [edge("caller", "number"), edge("number", "relay"), edge("relay", "tac"), edge("tac", "claude"), edge("claude", "tools"), edge("tac", "verify"), edge("tac", "orchestrator"), edge("orchestrator", "memory"), edge("tac", "staff"), edge("orchestrator", "sms")],
  notes: {},
};

const handoff = (e: OpsEvent) => e.type === "handoff.requested";

/** Event component -> node ids, per board. An event that maps to nothing lights nothing on that board. */
function classicNodesFor(e: OpsEvent): string[] {
  if (handoff(e)) return ["staff"];
  switch (e.component) {
    case "call": return ["number"];
    case "line": return ["number"];
    case "ivr": return e.type === "ivr.routed" && ["vip", "urgent", "crm_down"].includes(String(e.payload.kind)) ? ["raw", "staff"] : ["raw"];
    case "studio": return /lookup/i.test(e.label) ? ["studio", "fn"] : ["studio"];
    case "crm": return ["crm"];
    case "messaging": return ["sms"];
    case "security": return ["raw"];
    default: return [];
  }
}

function aiNodesFor(e: OpsEvent): string[] {
  if (handoff(e)) return ["staff"];
  switch (e.component) {
    case "call": return ["number"];
    case "line": return ["number"];
    case "voice-agent": return ["relay"];
    case "tac": return e.payload.kind === "orchestrator" ? ["tac", "orchestrator"] : ["tac"];
    case "agent-llm": return ["claude"];
    case "scheduling-api":
    case "ehr": return ["tools"];
    case "verify": return ["verify"];
    case "memory": return ["memory"];
    case "messaging": return ["sms"];
    default: return [];
  }
}

export const BOARDS: Board[] = [
  { id: "classic", tab: "Path 1: classic router", config: classic, nodesFor: classicNodesFor },
  { id: "ai", tab: "Path 2: AI receptionist", config: ai, nodesFor: aiNodesFor },
];
