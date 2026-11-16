// Replay data contract types and deterministic state derivation (pure functions).

export type ReplayMeta = {
  scenario: string;
  title: string;
  story?: string;
  metric?: string;
  talking_points?: string[];
  simulated?: boolean;
  duration_ms: number;
  schedule_title?: string;
};
export type ReplayEvent = {
  t_ms: number;
  type: string;
  component?: string;
  label?: string;
  payload?: Record<string, unknown>;
};
export type ReplayMessage = {
  t_ms: number;
  direction: "outbound" | "inbound";
  /** Sender label; set on inbound messages (the patient). */
  from_label?: string;
  /** Recipient label; set on outbound messages (the patient). */
  to_label?: string;
  body: string;
};
export type TranscriptLine = {
  t_ms: number;
  end_ms?: number;
  speaker: "patient" | "agent" | "staff";
  text: string;
};
export type SlotStatus = "open" | "held" | "booked" | "offered" | "cancelled";
export type ScheduleRow = {
  slot_id: string | number;
  time: string;
  provider: string;
  label?: string;
  status: SlotStatus;
};
export type ScheduleData = { title?: string; rows: ScheduleRow[] };

export type CallStep = "verifying" | "finding" | "holding" | "booking" | "transferring" | "done";
export const CALL_STEPS: { id: CallStep; label: string }[] = [
  { id: "verifying", label: "Verifying" },
  { id: "finding", label: "Finding times" },
  { id: "holding", label: "Holding" },
  { id: "booking", label: "Booking" },
  { id: "transferring", label: "Transferring" },
  { id: "done", label: "Done" },
];

const RANK: Record<CallStep, number> = { verifying: 0, finding: 1, holding: 2, booking: 3, transferring: 4, done: 5 };

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** Slot ids arrive as numbers or strings depending on the source; compare them as strings. */
const sid = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : undefined);

/** Apply one event to the slot-status and row-label maps. Returns the slot ids it touched. */
function applyEvent(status: Map<string, SlotStatus>, labels: Map<string, string>, e: ReplayEvent): string[] {
  const p = e.payload ?? {};
  const slot = sid(p.slot_id);
  const old = sid(p.old_slot_id);
  const patient = str(p.patient_label);
  const set = (id: string | undefined, s: SlotStatus, label?: string) => {
    if (id && status.has(id)) {
      status.set(id, s);
      if (label) labels.set(id, label);
    }
    return id ? [id] : [];
  };
  switch (e.type) {
    // Every status change also sets a label, so a row never says "Open" next to a Booked/Held/Offered badge.
    case "slot.held": return set(slot, "held", "On hold");
    case "appointment.booked": return set(slot, "booked", patient ?? "Booked");
    case "appointment.cancelled": return set(slot, "open", "Open");
    case "appointment.rescheduled": return [...set(old, "open", "Open"), ...set(slot, "booked", patient ?? "Booked")];
    case "waitlist.offered": return set(slot, "offered", "Offered to waitlist");
    case "waitlist.claimed": return set(slot, "booked", patient ?? "Booked");
    default: return [];
  }
}

export function stepForEvent(e: ReplayEvent): CallStep | null {
  const t = e.type.toLowerCase();
  // An offer mid-refill must not move the status card back to "Finding times".
  if (t === "waitlist.offered") return null;
  // A text-to-call hop is not a transfer to staff; only staff or urgent handoffs and call.transferred are.
  if (t === "handoff.requested" && str(e.payload?.reason) === "patient_requested_call") return null;
  if (/handoff|transfer/.test(t)) return "transferring";
  // Identity verification shows up as a tool call, not its own event type.
  if (t === "tool.called" && e.label === "verify_patient") return "verifying";
  if (/call\.(ended|completed)|session\.(ended|completed)|\.done$|\.completed$/.test(t)) return "done";
  if (t === "appointment.booked" || t === "appointment.rescheduled" || t === "waitlist.claimed") return "booking";
  if (t === "slot.held") return "holding";
  if (/slots?\.|availability|search|offer/.test(t)) return "finding";
  if (/verif|identity|patient\.(found|lookup)/.test(t)) return "verifying";
  return null;
}

export type ReplayState = {
  /** index of the latest event at or before t, or -1 */
  eventIndex: number;
  slotStatus: Map<string, SlotStatus>;
  /** Row labels that changed since the schedule loaded (slot changed hands). */
  slotLabel: Map<string, string>;
  touched: Set<string>;
  step: CallStep | null;
};

/** Recompute everything from t = 0. Deterministic: same (events, schedule, t) => same state. */
export function deriveState(
  events: ReplayEvent[],
  schedule: ScheduleData | null,
  t: number,
  durationMs: number,
): ReplayState {
  const slotStatus = new Map<string, SlotStatus>((schedule?.rows ?? []).map((r) => [String(r.slot_id), r.status]));
  const slotLabel = new Map<string, string>();
  let touched: string[] = [];
  let step: CallStep | null = null;
  let eventIndex = -1;
  for (let i = 0; i < events.length; i++) {
    if (events[i].t_ms > t) break;
    eventIndex = i;
    touched = applyEvent(slotStatus, slotLabel, events[i]);
    const next = stepForEvent(events[i]);
    // Never step backwards once booking has started (late audit or lookup events must not regress the card).
    if (next && !(step && RANK[step] >= RANK.booking && RANK[next] < RANK[step])) step = next;
  }
  if (durationMs > 0 && t >= durationMs && eventIndex >= 0) step = "done";
  return { eventIndex, slotStatus, slotLabel, touched: new Set(touched), step };
}

export function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
