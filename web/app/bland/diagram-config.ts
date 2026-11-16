import type { DiagramConfig } from "@/components/diagram/types";
import { systemNotes, systemsZone, toolColumn, toolEdges, toolNotes } from "@/lib/tool-column";

const tools = toolColumn(790, 34);
const H = tools.bottom + 14; // zone height: the tool column sets it
const SYS_X = 1338; // the gap between the service and the systems holds the two arrow tags
const systems = systemsZone(SYS_X, H, "scheduling-api");

/** Architecture for the AI front desk: Bland handles the call, Lakeshore keeps the booking logic. */
export const blandDiagramConfig: DiagramConfig = {
  zones: [
    { id: "phones", label: "Phones", x: 0, y: 0, w: 130, h: H },
    { id: "bland", label: "Bland (BAA)", x: 170, y: 0, w: 400, h: H, tone: "baa" },
    { id: "cloud", label: "Lakeshore cloud (PHI)", x: 630, y: 0, w: SYS_X + 230 - 630, h: H, tone: "phi" },
    ...tools.zones,
    systems.zone,
    { id: "clinic", label: "Clinic", x: 682, y: H + 60, w: 238, h: 100 },
  ],
  nodes: [
    { id: "patient", label: "Patient", sub: "any phone", x: 10, y: H / 2 - 42, w: 110, h: 56, status: "built" },
    { id: "bland-number", label: "Bland number", sub: "AI line", x: 190, y: H / 2 - 42, w: 130, h: 56, status: "built" },
    { id: "post-call", label: "Post-call", sub: "classify outcome", x: 190, y: H - 144, w: 130, h: 56, status: "built" },
    { id: "llm-pathways", label: "Agent pathway", sub: "conversation graph", x: 400, y: 34, w: 150, h: H - 48, status: "built" },
    ...tools.nodes,
    { id: "scheduling-api", label: "Lakeshore service", sub: "consent · idempotency · audit", x: 1098, y: 34, w: 120, h: H - 48, status: "built" },
    ...systems.nodes,
    { id: "front-desk", label: "Front desk", sub: "staff phone", x: 702, y: H + 92, w: 214, h: 56, status: "built" },
  ],
  edges: [
    { from: "patient", to: "bland-number", label: "call", bidirectional: true },
    { from: "bland-number", to: "llm-pathways", label: "voice", bidirectional: true },
    { from: "llm-pathways", to: "post-call", label: "call ends", async: true },
    ...toolEdges("llm-pathways", "scheduling-api"),
    ...systems.edges,
    { from: "tool-handoff", to: "front-desk", label: "dial" },
  ],
  notes: {
    patient: { what: "A caller on any phone, no app and no portal.", why: "The front desk number stays the front door." },
    "bland-number": { what: "The Bland phone number patients dial. Speech to text and text to speech run here.", why: "One BAA covers the whole call path." },
    "llm-pathways": { what: "A graph of nodes: greeting, help, book, reschedule, wrap-up, plus global nodes for urgent symptoms and human requests.", why: "A graph is testable step by step. Safety is a node, not a hope placed in a prompt." },
    ...toolNotes,
    "scheduling-api": { what: "Lakeshore's thin service that every tool webhook calls. It checks consent, keys writes with an idempotency key and writes an audit row. It reads and writes the systems of record.", why: "A retried call can never double-book a slot." },
    ...systemNotes,
    "post-call": { what: "A webhook at call end classifies the outcome (booked, transferred, cancelled) and stores the summary.", why: "Outcomes feed the dashboard and the weekly review." },
    "front-desk": { what: "The clinic front desk phone. The live call is transferred here.", why: "A person is always one step away." },
  },
};

/**
 * Replay event.component -> diagram node id. The EHR has its own box; components of boxes that are not drawn
 * (waitlist, consent, audit) fold into the Lakeshore service. Tool boxes light from the flow hops (flows.ts), by `tool.called` label.
 */
export const blandComponentMap: Record<string, string> = {
  "lakeshore-phone": "bland-number",
  "llm-pathways": "llm-pathways",
  "bland-tools": "scheduling-api",
  "scheduling-api": "scheduling-api",
  audit: "scheduling-api",
  consent: "scheduling-api",
  ehr: "ehr",
  waitlist: "scheduling-api",
  handoff: "front-desk",
  "warm-transfer": "front-desk",
  "post-call": "post-call",
};

export const BLAND_SCENARIOS = [
  {
    id: "inbound-booking",
    title: "Inbound booking",
    blurb: "Signed in, hear two times, book. The booking is in the scheduling system before the call ends.",
    metric: "Booked 66 seconds after the call connected",
  },
  {
    id: "urgent-escalation",
    title: "Urgent symptom escalation",
    blurb: "Chest pain mid-booking. A global node says 911, records the handoff and warm transfers.",
    metric: "Handoff recorded 65 seconds in, no booking made",
  },
] as const;
