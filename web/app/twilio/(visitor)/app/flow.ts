// The health app's drawn architecture diagram: boxes in trust zones, arrows labelled with the real Twilio
// API or message each one carries, lit from the visitor's own events. Pure (no React), tested in node by
// scripts/test-health-app.mjs. Adapted from the earlier interactive page's web chat and web call boards
// (twilioChatDiagram / twilioCallDiagram). One board, drawn one path at a time: chat, or call plus front desk.

export type FlowNodeId =
  | "chat" | "voice"
  | "conversations" | "voiceapp" | "relay" | "orchestrator" | "verify" | "studio" | "function"
  | "api" | "agent" | "tools" | "records" | "model";

export type FlowEdgeId =
  | "e-token" | "e-chat" | "e-webhook" | "e-post" | "e-chat-turn"
  | "e-call" | "e-twiml" | "e-connect" | "e-ws" | "e-memory" | "e-model" | "e-tools" | "e-verify"
  | "e-redirect" | "e-gather" | "e-fn" | "e-crm";

export type Pt = { x: number; y: number };
/** The diagram shows one path at a time: the chat path or the voice path. Shared boxes keep their place in both. */
export type FlowMode = "chat" | "voice";
/** What the diagram draws: the chat path, the whole voice path, or one stage of a call (the panel draws stages). */
export type VoiceStage = "voice-connect" | "voice-talk" | "voice-desk";
export type FlowView = FlowMode | VoiceStage;
export type FlowZone = { id: string; label: string; x: number; y: number; w: number; h: number; tone: "plain" | "vendor" | "ours" | "model" };
/** `modes` lists the paths a box belongs to (both when left out). */
export type FlowNode = { id: FlowNodeId; label: string; sub: string; x: number; y: number; w: number; h: number; dashed?: boolean; modes?: FlowMode[] };
/**
 * An arrow. Without `via` it runs straight between the two boxes (`off` shifts it sideways for a parallel
 * pair); with `via` it is a right-angled route through those points. `label` is the API or message it carries.
 */
export type FlowEdge = { id: FlowEdgeId; from: FlowNodeId; to: FlowNodeId; label: string; detail: string; async?: boolean; both?: boolean; off?: number; via?: Pt[];
  /** Where the label sits along the longest segment (0 to 1, default 0.5); `msAbove` puts the timing above it. */
  at?: number; msAbove?: boolean;
  /** Moves the label chip off the line (up when negative) where the line is shorter than its label. */
  dy?: number;
  /** The paths it belongs to (both when left out). */
  modes?: FlowMode[];
  /** On the voice path the arrow starts at this box instead (the browser box changes with the path). */
  voiceFrom?: FlowNodeId };

export const VIEW = { w: 1120, h: 840 };

export const ZONES: FlowZone[] = [
  { id: "browser", label: "Your browser", x: 0, y: 0, w: 140, h: 404, tone: "plain" },
  { id: "twilio", label: "Twilio", x: 154, y: 0, w: 474, h: 404, tone: "vendor" },
  { id: "lakeshore", label: "Customer backend", x: 642, y: 0, w: 438, h: 404, tone: "ours" },
  { id: "model", label: "Model vendor", x: 878, y: 14, w: 192, h: 104, tone: "model" },
];

const CHAT: FlowMode[] = ["chat"];
const VOICE: FlowMode[] = ["voice"];

// Chat and Voice share the browser slot, and Conversations and the TwiML App share the slot beside it, so the
// first row reads the same way on both paths: browser, Twilio product, backend webhooks.
export const NODES: Record<FlowNodeId, FlowNode> = {
  chat: { id: "chat", label: "Chat", sub: "Conversations SDK", x: 8, y: 34, w: 124, h: 56, modes: CHAT },
  voice: { id: "voice", label: "Voice", sub: "Voice SDK, keypad", x: 8, y: 34, w: 124, h: 56, modes: VOICE },
  conversations: { id: "conversations", label: "Conversations", sub: "the chat thread", x: 252, y: 34, w: 160, h: 56, modes: CHAT },
  voiceapp: { id: "voiceapp", label: "Programmable Voice", sub: "TwiML App", x: 252, y: 34, w: 160, h: 56, modes: VOICE },
  relay: { id: "relay", label: "ConversationRelay", sub: "speech to text, TTS", x: 252, y: 222, w: 160, h: 56, modes: VOICE },
  studio: { id: "studio", label: "Studio flow", sub: "front desk", x: 252, y: 338, w: 160, h: 46, modes: VOICE },
  orchestrator: { id: "orchestrator", label: "Orchestrator", sub: "Memory", x: 448, y: 166, w: 150, h: 48, modes: VOICE },
  verify: { id: "verify", label: "Verify", sub: "simulated here", x: 448, y: 282, w: 150, h: 46, dashed: true },
  function: { id: "function", label: "Function", sub: "front-desk", x: 470, y: 338, w: 140, h: 46, modes: VOICE },
  api: { id: "api", label: "Webhooks, tokens", sub: "web.py", x: 664, y: 34, w: 160, h: 56 },
  agent: { id: "agent", label: "Ava agent", sub: "Agent Connect", x: 664, y: 222, w: 160, h: 56 },
  tools: { id: "tools", label: "Tools", sub: "calendar, bookings", x: 912, y: 222, w: 156, h: 56 },
  records: { id: "records", label: "Records", sub: "mock CRM", x: 912, y: 338, w: 156, h: 46, modes: VOICE },
  model: { id: "model", label: "Claude", sub: "Messages API", x: 896, y: 44, w: 156, h: 54 },
};

export const EDGES: FlowEdge[] = [
  { id: "e-token", from: "chat", voiceFrom: "voice", to: "api", label: "Access token", detail: "POST /visitor/start: Access Token with ChatGrant and VoiceGrant", both: true,
    via: [{ x: 48, y: 90 }, { x: 48, y: 108 }, { x: 800, y: 108 }, { x: 800, y: 90 }] },
  { id: "e-chat", from: "chat", to: "conversations", label: "sendMessage", detail: "Conversations SDK: sendMessage, messageAdded", both: true, modes: CHAT },
  { id: "e-webhook", from: "conversations", to: "api", label: "onMessageAdded", detail: "Conversations webhook onMessageAdded", async: true, off: -9, at: 0.3, msAbove: true, modes: CHAT },
  { id: "e-post", from: "api", to: "conversations", label: "messages.create", detail: "REST: Ava's reply posted with messages.create", off: 9, at: 0.22, modes: CHAT },
  { id: "e-chat-turn", from: "api", to: "agent", label: "chat turn", detail: "The webhook runs the agent for one chat message",
    via: [{ x: 744, y: 90 }, { x: 744, y: 222 }], at: 0.6, modes: CHAT },
  { id: "e-call", from: "voice", to: "voiceapp", label: "device.connect", detail: "Voice SDK device.connect: a WebRTC call to the TwiML App", both: true, modes: VOICE },
  { id: "e-twiml", from: "voiceapp", to: "api", label: "TwiML webhook, Calls update", detail: "TwiML App voice webhook, status callbacks, the Connect action URL, and the REST Calls update that sets the time limit", both: true, modes: VOICE },
  { id: "e-connect", from: "voiceapp", to: "relay", label: "<Connect><ConversationRelay>", detail: "The TwiML answer: <Connect><ConversationRelay>", modes: VOICE },
  { id: "e-ws", from: "relay", to: "agent", label: "WS setup, prompt, interrupt, end", detail: "ConversationRelay WebSocket: setup, prompt, interrupt, and end with handoffData; Agent Connect on_message_ready runs the agent", both: true, modes: VOICE },
  { id: "e-memory", from: "agent", to: "orchestrator", label: "Memory recall", detail: "Orchestrator captures the conversation; Memory is recalled into the prompt", both: true,
    via: [{ x: 680, y: 222 }, { x: 680, y: 190 }, { x: 598, y: 190 }], dy: -16, modes: VOICE },
  { id: "e-model", from: "agent", to: "model", label: "stream", detail: "Claude Messages API, streamed", both: true },
  { id: "e-tools", from: "agent", to: "tools", label: "tool calls", detail: "Tool calls: calendar, holds, bookings, handoff", both: true },
  { id: "e-verify", from: "agent", to: "verify", label: "Verify gate", detail: "Verify before a change (simulated on the visitor path: no code is sent)", async: true,
    via: [{ x: 680, y: 278 }, { x: 680, y: 305 }, { x: 598, y: 305 }], dy: 17 },
  { id: "e-redirect", from: "relay", to: "studio", label: "<Redirect>", detail: "After the AI session ends with a handoff: <Redirect> into the Studio flow", modes: VOICE },
  { id: "e-gather", from: "studio", to: "voice", label: "Gather digits", detail: "Studio Say and Gather on the call: the keypad sends DTMF digits", both: true,
    via: [{ x: 252, y: 361 }, { x: 70, y: 361 }, { x: 70, y: 90 }], modes: VOICE },
  { id: "e-fn", from: "studio", to: "function", label: "Run Function", detail: "Studio Run Function widget", dy: 24, modes: VOICE },
  { id: "e-crm", from: "function", to: "records", label: "GET /crm/front-desk", detail: "The Function asks the backend for the handoff and the account tier", modes: VOICE },
];

const inMode = (modes: FlowMode[] | undefined, m: FlowMode) => !modes || modes.includes(m);
// Each path is drawn on its own compact grid (shared boxes move) so the diagram can fill the panel and its text stays large.
type EdgeFix = { via?: Pt[] | null; dy?: number; at?: number; off?: number; /** where the measured time sits: beside a vertical arrow, above or below a horizontal one */ ms?: "right" | "left" | "above" | "below"; label?: string };
type Layout = { pos: Partial<Record<FlowNodeId, Partial<Box>>>; zones: FlowZone[]; edge: Partial<Record<FlowEdgeId, EdgeFix>>;
  /** A stage draws only these boxes and arrows. */ nodes?: FlowNodeId[]; edges?: FlowEdgeId[] };
const LAYOUT: Record<FlowView, Layout> = {
  // Roomy grid: 64-unit boxes with 20 units of padding inside each zone, and 200+ unit gaps between columns so
  // every arrow label sits in open space instead of on a box edge.
  chat: {
    pos: {
      chat: { x: 20, y: 44, w: 160, h: 64 },
      conversations: { x: 310, y: 44, w: 230, h: 64 },
      verify: { x: 310, y: 240, w: 230, h: 64 },
      api: { x: 770, y: 44, w: 230, h: 64 },
      agent: { x: 770, y: 240, w: 230, h: 64 },
      tools: { x: 770, y: 404, w: 230, h: 64 },
      model: { x: 310, y: 404, w: 230, h: 64 },
    },
    zones: [
      { id: "browser", label: "Your browser", x: 0, y: 0, w: 200, h: 160, tone: "plain" },
      { id: "twilio", label: "Twilio", x: 290, y: 0, w: 270, h: 328, tone: "vendor" },
      { id: "lakeshore", label: "Customer backend", x: 750, y: 0, w: 270, h: 488, tone: "ours" },
      { id: "model", label: "Model vendor", x: 290, y: 360, w: 270, h: 128, tone: "model" },
    ],
    edge: {
      "e-token": { via: [{ x: 60, y: 108 }, { x: 60, y: 140 }, { x: 960, y: 140 }, { x: 960, y: 108 }], at: 0.5 },
      "e-webhook": { off: -14, at: 0.5 },
      "e-post": { off: 14, at: 0.5 },
      "e-chat-turn": { via: [{ x: 830, y: 108 }, { x: 830, y: 240 }], at: 0.6, ms: "right" },
      "e-verify": { via: null, dy: 0 },
      "e-model": { ms: "below" },
      "e-tools": { ms: "right" },
    },
  },
  voice: {
    pos: {
      voice: { x: 20, y: 44, w: 160, h: 64 },
      voiceapp: { x: 340, y: 44, w: 260, h: 64 },
      relay: { x: 340, y: 296, w: 260, h: 64 },
      studio: { x: 340, y: 408, w: 260, h: 64 },
      function: { x: 340, y: 520, w: 260, h: 64 },
      orchestrator: { x: 340, y: 632, w: 260, h: 64 },
      verify: { x: 340, y: 744, w: 260, h: 64 },
      api: { x: 800, y: 44, w: 260, h: 64 },
      model: { x: 800, y: 176, w: 260, h: 64 },
      agent: { x: 800, y: 296, w: 260, h: 64 },
      tools: { x: 800, y: 408, w: 260, h: 64 },
      records: { x: 800, y: 520, w: 260, h: 64 },
    },
    zones: [
      { id: "browser", label: "Your browser", x: 0, y: 0, w: 200, h: 128, tone: "plain" },
      { id: "twilio", label: "Twilio", x: 320, y: 0, w: 300, h: 832, tone: "vendor" },
      { id: "lakeshore", label: "Customer backend", x: 780, y: 0, w: 300, h: 128, tone: "ours" },
      { id: "model", label: "Model vendor", x: 780, y: 140, w: 300, h: 116, tone: "model" },
      { id: "lakeshore2", label: "", x: 780, y: 276, w: 300, h: 328, tone: "ours" },
    ],
    edge: {
      "e-token": { via: [{ x: 60, y: 108 }, { x: 60, y: 134 }, { x: 980, y: 134 }, { x: 980, y: 108 }], at: 0.2 },
      "e-ws": { off: -16, label: "WebSocket" },
      "e-twiml": { label: "TwiML webhook" },
      "e-crm": { label: "/crm" },
      "e-memory": { via: [{ x: 800, y: 336 }, { x: 720, y: 336 }, { x: 720, y: 664 }, { x: 600, y: 664 }], at: 0.45, dy: 0 },
      "e-verify": { via: [{ x: 800, y: 350 }, { x: 680, y: 350 }, { x: 680, y: 776 }, { x: 600, y: 776 }], at: 0.85, dy: 0 },
      "e-gather": { via: [{ x: 340, y: 440 }, { x: 100, y: 440 }, { x: 100, y: 108 }] },
      "e-fn": { dy: 0 },
      "e-model": { ms: "left" },
      "e-tools": { ms: "right" },
    },
  },
  // A call in three stages, so each picture has 4 to 6 boxes.
  "voice-connect": {
    nodes: ["voice", "voiceapp", "api", "relay"],
    edges: ["e-token", "e-call", "e-twiml", "e-connect"],
    pos: {
      voice: { x: 20, y: 44, w: 160, h: 64 },
      voiceapp: { x: 320, y: 44, w: 260, h: 64 },
      relay: { x: 320, y: 244, w: 260, h: 64 },
      api: { x: 740, y: 44, w: 260, h: 64 },
    },
    zones: [
      { id: "browser", label: "Your browser", x: 0, y: 0, w: 200, h: 128, tone: "plain" },
      { id: "twilio", label: "Twilio", x: 300, y: 0, w: 300, h: 328, tone: "vendor" },
      { id: "lakeshore", label: "Customer backend", x: 720, y: 0, w: 300, h: 128, tone: "ours" },
    ],
    edge: {
      "e-token": { via: [{ x: 100, y: 108 }, { x: 100, y: 140 }, { x: 870, y: 140 }, { x: 870, y: 108 }], at: 0.2 },
      "e-twiml": { label: "TwiML webhook" },
      "e-connect": { off: 60 },
    },
  },
  "voice-talk": {
    nodes: ["relay", "orchestrator", "verify", "agent", "tools", "model"],
    edges: ["e-ws", "e-memory", "e-verify", "e-model", "e-tools"],
    pos: {
      relay: { x: 20, y: 44, w: 260, h: 64 },
      orchestrator: { x: 20, y: 164, w: 260, h: 64 },
      verify: { x: 20, y: 284, w: 260, h: 64 },
      agent: { x: 440, y: 44, w: 260, h: 64 },
      tools: { x: 840, y: 44, w: 260, h: 64 },
      model: { x: 840, y: 264, w: 260, h: 64 },
    },
    zones: [
      { id: "twilio", label: "Twilio", x: 0, y: 0, w: 300, h: 368, tone: "vendor" },
      { id: "lakeshore", label: "Customer backend", x: 420, y: 0, w: 700, h: 128, tone: "ours" },
      { id: "model", label: "Model vendor", x: 820, y: 220, w: 300, h: 128, tone: "model" },
    ],
    edge: {
      "e-ws": { off: -10, label: "WebSocket" },
      "e-memory": { via: [{ x: 440, y: 96 }, { x: 360, y: 96 }, { x: 360, y: 196 }, { x: 280, y: 196 }], dy: 0 },
      "e-verify": { via: [{ x: 480, y: 108 }, { x: 480, y: 316 }, { x: 280, y: 316 }], at: 0.5, dy: 0 },
      "e-tools": { ms: "below" },
      "e-model": { via: [{ x: 660, y: 108 }, { x: 660, y: 296 }, { x: 840, y: 296 }], ms: "right" },
    },
  },
  "voice-desk": {
    nodes: ["voice", "relay", "studio", "function", "records"],
    edges: ["e-redirect", "e-gather", "e-fn", "e-crm"],
    pos: {
      voice: { x: 20, y: 44, w: 160, h: 64 },
      relay: { x: 320, y: 44, w: 260, h: 64 },
      studio: { x: 320, y: 164, w: 260, h: 64 },
      function: { x: 320, y: 284, w: 260, h: 64 },
      records: { x: 740, y: 284, w: 260, h: 64 },
    },
    zones: [
      { id: "browser", label: "Your browser", x: 0, y: 0, w: 200, h: 128, tone: "plain" },
      { id: "twilio", label: "Twilio", x: 300, y: 0, w: 300, h: 368, tone: "vendor" },
      { id: "lakeshore", label: "Customer backend", x: 720, y: 240, w: 300, h: 128, tone: "ours" },
    ],
    edge: {
      "e-gather": { via: [{ x: 320, y: 196 }, { x: 100, y: 196 }, { x: 100, y: 108 }] },
      "e-fn": { dy: 0 },
      "e-crm": { label: "/crm" },
    },
  },
};
/** The label drawn on an arrow (a few are shortened on the voice path; the full text stays in the arrow's tooltip). */
export const labelIn = (e: FlowEdge, m?: FlowView): string => (m && LAYOUT[m].edge[e.id]?.label) || e.label;
/** The trust zones drawn for one path. */
export const zonesIn = (m: FlowView): FlowZone[] => LAYOUT[m].zones;
/** A box where one path draws it. */
export const boxIn = (id: FlowNodeId, m?: FlowView): FlowNode => (m && LAYOUT[m].pos[id] ? { ...NODES[id], ...LAYOUT[m].pos[id] } : NODES[id]);
/** The boxes drawn for one path. */
export const nodesIn = (m: FlowView): FlowNode[] =>
  (LAYOUT[m].nodes ?? Object.values(NODES).filter((n) => inMode(n.modes, m as FlowMode)).map((n) => n.id)).map((id) => boxIn(id, m));
/** The arrows drawn for one path. */
export const edgesIn = (m: FlowView): FlowEdge[] => {
  const only = LAYOUT[m].edges;
  return only ? EDGES.filter((e) => only.includes(e.id)) : EDGES.filter((e) => inMode(e.modes, m as FlowMode));
};
/** The call stages in order, with the arrows each one draws. */
export const STAGES: { id: VoiceStage; n: number; label: string }[] = [
  { id: "voice-connect", n: 1, label: "Call connects" },
  { id: "voice-talk", n: 2, label: "Ava talks" },
  { id: "voice-desk", n: 3, label: "Front desk" },
];
/** The stage an arrow is drawn in (null for chat-only arrows). */
export const stageOf = (id: FlowEdgeId): VoiceStage | null => STAGES.find((st) => LAYOUT[st.id].edges?.includes(id))?.id ?? null;
/** The least time a call stage stays on screen before the diagram moves to the next one. */
export const STAGE_HOLD_MS = 4000;
/** A stage still drawing its own arrows waits for them, but never longer than this. */
export const STAGE_MAX_HOLD_MS = 9000;
/** How long an arrow stays lit once its turn in the sequence comes. */
export const LIT_MS = 3500;
/** The stage the diagram shows, the furthest stage this call has reached, and when each changed. */
export type StageTrack = { shown: VoiceStage; target: VoiceStage; since: number; callAt: number };
export const initialStageTrack: StageTrack = { shown: "voice-connect", target: "voice-connect", since: 0, callAt: -1 };
const rank = (s: VoiceStage) => STAGES.findIndex((x) => x.id === s);

/**
 * Moves the call's stage on deliberately: forward only within one call, one stage at a time, each held at least
 * STAGE_HOLD_MS and until its own arrows have finished glowing (at most STAGE_MAX_HOLD_MS). Stage 1 arrows used later in the call (status callbacks, the AI session ending) and a new turn
 * clearing the lit arrows never pull it back; only a new call (a newer e-call) starts over at stage 1. Before any
 * call the voice view stays on stage 1. Returns `s` itself when nothing changed.
 */
export function stepStage(s: StageTrack, litAt: Partial<Record<FlowEdgeId, number>>, now: number): StageTrack {
  let t = s;
  const callAt = litAt["e-call"];
  if (callAt !== undefined && callAt > t.callAt) t = { shown: "voice-connect", target: "voice-connect", since: now, callAt };
  if (t.callAt < 0) return t;
  let target = t.target;
  for (const [id, at] of Object.entries(litAt) as [FlowEdgeId, number][]) {
    const st = stageOf(id);
    if (st && at >= t.callAt && rank(st) > rank(target)) target = st;
  }
  if (target !== t.target) t = { ...t, target };
  if (rank(t.target) > rank(t.shown)) {
    const held = now - t.since;
    // An arrow of the stage on screen that is still glowing: let it finish before the picture changes.
    const drawing = (Object.entries(litAt) as [FlowEdgeId, number][]).some(
      ([id, at]) => stageOf(id) === t.shown && at >= t.callAt && Math.max(at, t.since) + LIT_MS > now,
    );
    if (held >= STAGE_HOLD_MS && (!drawing || held >= STAGE_MAX_HOLD_MS)) t = { ...t, shown: STAGES[rank(t.shown) + 1].id, since: now };
  }
  return t;
}

/** The two boxes an arrow joins on a path. */
export const endsOf = (e: FlowEdge, m?: FlowView): [FlowNodeId, FlowNodeId] => [m?.startsWith("voice") && e.voiceFrom ? e.voiceFrom : e.from, e.to];
/** The path an arrow belongs to when it is on one path only (null for shared arrows). */
export const onlyMode = (e: FlowEdge): FlowMode | null => (e.modes && e.modes.length === 1 ? e.modes[0] : null);

export const EDGE_BY_ID = Object.fromEntries(EDGES.map((e) => [e.id, e])) as Record<FlowEdgeId, FlowEdge>;

type Ev = { type: string; label?: string; payload?: Record<string, unknown> };
const VERIFY_TOOLS = new Set(["send_verification_code", "check_verification_code"]);

/** The arrows one visitor event used. */
export function edgesFor(e: Ev): FlowEdgeId[] {
  const p = e.payload ?? {};
  switch (e.type) {
    case "chat.message":
      return e.label === "Ava reply" ? ["e-post", "e-chat"] : ["e-chat", "e-webhook"];
    case "intent.classified":
      return ["e-chat-turn"];
    case "llm.first_token":
      return ["e-model"];
    case "tool.called":
    case "tool.result":
      return e.label && VERIFY_TOOLS.has(e.label) ? ["e-verify"] : ["e-tools"];
    case "verify.simulated":
      return ["e-verify"];
    case "booking.confirmed":
    case "handoff.requested":
    case "appointment.rescheduled":
    case "appointment.booked":
      return ["e-tools"];
    case "call.started":
      return ["e-call", "e-twiml"];
    case "tac.session":
      return ["e-connect"];
    case "relay.message":
      return p.kind === "setup" ? ["e-connect", "e-ws"] : ["e-ws"];
    case "voice.turn":
      return ["e-ws", "e-model"];
    case "voice.interrupt":
      return ["e-ws"];
    case "memory.recalled":
    case "memory.saved":
      return ["e-memory"];
    case "call.limited":
    case "call.status":
      return ["e-twiml"];
    case "call.ended":
      return p.outcome === "handoff" ? ["e-ws", "e-twiml"] : ["e-twiml"];
    case "studio.redirect":
    case "studio.started":
      return ["e-redirect"];
    case "studio.step": {
      const to = (e.label ?? "").split("->")[1]?.trim() ?? "";
      if (to === "front_desk") return ["e-fn"];
      if (to.startsWith("ask_account") || to.startsWith("say_")) return ["e-gather"];
      return [];
    }
    case "crm.lookup":
      return ["e-fn", "e-crm"];
    case "frontdesk.answered":
    case "frontdesk.callback":
      return ["e-gather"];
    default:
      return [];
  }
}

/** The plain-words line under the diagram for an event, naming the API it used. */
export function captionFor(e: Ev): string | null {
  const p = e.payload ?? {};
  switch (e.type) {
    case "chat.message":
      return e.label === "Ava reply" ? "Ava's reply posted with messages.create" : "Your message reached the onMessageAdded webhook";
    case "intent.classified":
      return "The webhook started a chat turn";
    case "llm.first_token":
      return "Claude streamed its first token";
    case "tool.called":
      return e.label ? `Tool call: ${e.label}` : "Tool call";
    case "verify.simulated":
      return "Verify gate passed (simulated: no code was sent)";
    case "booking.confirmed":
      return "Booking confirmed on your screen";
    case "handoff.requested":
      return "Handoff to the front desk, with a summary";
    case "call.started":
      return "Your call hit the TwiML App webhook";
    case "relay.message":
      return p.kind === "setup" ? "ConversationRelay WebSocket: setup" : p.kind === "end" ? "ConversationRelay end, with handoffData" : "ConversationRelay WebSocket: prompt";
    case "voice.turn":
      return "Ava answered by voice";
    case "voice.interrupt":
      return "ConversationRelay interrupt: you talked over Ava";
    case "memory.recalled":
      return "Memory recalled into the prompt";
    case "memory.saved":
      return "Orchestrator hands the call to Memory (about 90 s)";
    case "call.limited":
      return "REST Calls update: 300 s time limit set";
    case "call.status":
      return `Status callback: ${String(p.status ?? "")}`.trim();
    case "call.ended":
      return p.outcome === "handoff" ? "AI session ended: the action URL got handoffData" : "AI session ended";
    case "studio.redirect":
      return "<Redirect> into the Studio front desk flow";
    case "studio.started":
      return "The Studio flow took the call";
    case "studio.step":
      return `Studio: ${e.label ?? "step"}`;
    case "crm.lookup":
      return "Run Function: the Function asked the backend";
    case "frontdesk.answered":
      return "The front desk read the summary";
    case "frontdesk.callback":
      return "The front desk offered a callback";
    default:
      return null;
  }
}

/** Both ends of a set of edges: the boxes that light with them (on the voice path the token starts at Voice). */
export function nodesOf(edges: FlowEdgeId[], m?: FlowView): FlowNodeId[] {
  const out = new Set<FlowNodeId>();
  for (const id of edges) {
    const e = EDGE_BY_ID[id];
    if (e) endsOf(e, m).forEach((n) => out.add(n));
  }
  return [...out];
}

// ---------- geometry ----------

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
type Box = { x: number; y: number; w: number; h: number };

/** Where a straight arrow between two boxes starts and ends (horizontal or vertical when they overlap). */
function straight(a: Box, b: Box, off = 0): [Pt, Pt] {
  const y0 = Math.max(a.y, b.y) + 8, y1 = Math.min(a.y + a.h, b.y + b.h) - 8;
  if (y1 >= y0 && (a.x + a.w <= b.x || b.x + b.w <= a.x)) {
    const y = clamp((y0 + y1) / 2 + off, y0, y1);
    return a.x + a.w <= b.x ? [{ x: a.x + a.w, y }, { x: b.x, y }] : [{ x: a.x, y }, { x: b.x + b.w, y }];
  }
  const x0 = Math.max(a.x, b.x) + 8, x1 = Math.min(a.x + a.w, b.x + b.w) - 8;
  if (x1 >= x0 && (a.y + a.h <= b.y || b.y + b.h <= a.y)) {
    const x = clamp((x0 + x1) / 2 + off, x0, x1);
    return a.y + a.h <= b.y ? [{ x, y: a.y + a.h }, { x, y: b.y }] : [{ x, y: a.y }, { x, y: b.y + b.h }];
  }
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const exit = (n: Box, o: Pt, t: Pt): Pt => {
    const dx = t.x - o.x, dy = t.y - o.y;
    const tx = dx === 0 ? Infinity : (dx > 0 ? n.x + n.w - o.x : n.x - o.x) / dx;
    const ty = dy === 0 ? Infinity : (dy > 0 ? n.y + n.h - o.y : n.y - o.y) / dy;
    const k = Math.min(tx, ty);
    return { x: o.x + dx * k, y: o.y + dy * k };
  };
  return [exit(a, ac, bc), exit(b, bc, ac)];
}

/** The points an edge is drawn through, and where its label sits (the middle of its longest segment). */
export function edgePath(e: FlowEdge, m?: FlowView): { pts: Pt[]; mid: Pt; vertical: boolean; horizontal: boolean; ms?: "right" | "left" | "above" | "below" } {
  const [from, to] = endsOf(e, m);
  const a = boxIn(from, m), b = boxIn(to, m);
  const ov = m ? LAYOUT[m].edge[e.id] : undefined;
  const via = ov && "via" in ov ? ov.via ?? undefined : e.via;
  const pts = via ? via : straight(a, b, ov?.off ?? e.off ?? 0);
  let best = 0, mid = pts[0], vertical = false, horizontal = false;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (len > best) {
      best = len;
      const t = ov?.at ?? e.at ?? 0.5;
      mid = { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
      vertical = Math.abs(pts[i].x - pts[i - 1].x) < Math.abs(pts[i].y - pts[i - 1].y);
      horizontal = Math.abs(pts[i].y - pts[i - 1].y) < 1;
    }
  }
  return { pts, ms: ov?.ms, mid: { x: mid.x, y: mid.y + (ov && "dy" in ov ? ov.dy ?? 0 : e.dy ?? 0) }, vertical, horizontal };
}
