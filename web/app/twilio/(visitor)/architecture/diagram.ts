// The parts the architecture cards describe (copy in cards.ts). The whiteboard boxes map onto them in whiteboard.ts.

export type ArchId =
  | "relay" | "agent" | "model" | "tools" | "verify" | "orchestrator" | "memory" | "conversations" | "frontdesk"
  | "studio" | "function" | "records" | "twiml" | "signature" | "fallback" | "status";

export type ArchNode = { id: ArchId; label: string; sub: string };

export const NODES: Record<ArchId, ArchNode> = {
  relay: { id: "relay", label: "ConversationRelay", sub: "Speech to text and back" },
  agent: { id: "agent", label: "Agent Connect", sub: "Sessions and handoff plumbing" },
  model: { id: "model", label: "Model", sub: "Claude behind an adapter" },
  tools: { id: "tools", label: "Tools", sub: "Calendar and bookings" },
  verify: { id: "verify", label: "Verify", sub: "Proof it is the patient" },
  orchestrator: { id: "orchestrator", label: "Orchestrator", sub: "Groups chat and calls" },
  memory: { id: "memory", label: "Memory", sub: "Remembers past calls" },
  conversations: { id: "conversations", label: "Conversations", sub: "Carries the web chat" },
  frontdesk: { id: "frontdesk", label: "Front desk handoff", sub: "Simulated Studio flow" },
  studio: { id: "studio", label: "Studio", sub: "Ops-editable call flow" },
  function: { id: "function", label: "Function", sub: "Account and tier lookup" },
  records: { id: "records", label: "Records", sub: "Mock patient records" },
  twiml: { id: "twiml", label: "TwiML Say, Gather, Redirect", sub: "Twilio asks, you answer" },
  signature: { id: "signature", label: "Signature check", sub: "Is this really Twilio?" },
  fallback: { id: "fallback", label: "Fallback Function", sub: "When our server is down" },
  status: { id: "status", label: "Status callbacks", sub: "Twilio reports call progress" },
};
