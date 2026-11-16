// Operations data: display-safe events, KPI math and feed lines (pure functions, vendor-neutral).
// The same math runs on live events from the backend and on events played from recorded replays.

export type OpsEvent = {
  id: number;
  conversation_id: string | null;
  /** ISO timestamp. */
  t: string;
  type: string;
  component: string;
  label: string;
  /** Display-safe fields only: patient_label, display, old_display, outcome, reason, ... */
  payload: Record<string, unknown>;
};

export type Kpis = {
  conversations: number;
  /** Percent of conversations that never needed staff; null with no conversations. */
  contained: number | null;
  /** Bookings made, moved or cancelled. */
  changed: number;
  /** Freed slots claimed from the waitlist. */
  refilled: number;
  handoffs: number;
};

export type Summary = {
  conversations: number;
  booked: number;
  rescheduled: number;
  cancelled: number;
  waitlist_offered: number;
  waitlist_claimed: number;
  handoffs: number;
  contained_pct: number | null;
};

/**
 * Backend for live data. A production build probes it only when NEXT_PUBLIC_API_BASE was set at build
 * time; without it the console stays on recorded runs and makes no network attempt. `next dev` defaults
 * to the local backend.
 */
export const API_BASE: string | null = (process.env.NEXT_PUBLIC_API_BASE ?? (process.env.NODE_ENV === "production" ? "" : "http://localhost:8000")).replace(/\/$/, "") || null;

export const CLINICS = ["All sites", "North", "Downtown", "West"] as const;
export type Clinic = (typeof CLINICS)[number];

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** "Thursday, November 12 at 2:40 PM with Dr. X at Lakeshore North" -> "Thu 2:40 PM". */
export function shortWhen(display: string | undefined): string {
  if (!display) return "";
  const m = display.match(/^(\w{3})\w*,\s+\w+\s+\d+\s+at\s+(\d{1,2}:\d{2}\s?[AP]M)/);
  return m ? `${m[1]} ${m[2]}` : display;
}

/** The clinic site named in a display string, or null. */
export function clinicOf(display: string | undefined): Clinic | null {
  const m = display?.match(/Lakeshore (North|Downtown|West)\b/);
  return (m?.[1] as Clinic) ?? null;
}

/** Conversation id -> clinic, from any event of the conversation that names one. */
export function conversationClinics(events: OpsEvent[]): Map<string, Clinic> {
  const out = new Map<string, Clinic>();
  for (const e of events) {
    const c = e.conversation_id ? clinicOf(str(e.payload.display) ?? str(e.payload.old_display)) : null;
    if (c && e.conversation_id && !out.has(e.conversation_id)) out.set(e.conversation_id, c);
  }
  return out;
}

export function filterClinic(events: OpsEvent[], clinic: Clinic): OpsEvent[] {
  if (clinic === "All sites") return events;
  const by = conversationClinics(events);
  return events.filter((e) => e.conversation_id && by.get(e.conversation_id) === clinic);
}

export function kpisFromEvents(events: OpsEvent[]): Kpis {
  const convs = new Set<string>();
  const handed = new Set<string>();
  let changed = 0;
  let refilled = 0;
  let handoffs = 0;
  for (const e of events) {
    if (e.conversation_id) convs.add(e.conversation_id);
    if (e.type === "appointment.booked" || e.type === "appointment.rescheduled" || e.type === "appointment.cancelled") changed++;
    else if (e.type === "waitlist.claimed") refilled++;
    else if (e.type === "handoff.requested") {
      handoffs++;
      if (e.conversation_id) handed.add(e.conversation_id);
    }
  }
  const contained = convs.size ? Math.round((1000 * (convs.size - handed.size)) / convs.size) / 10 : null;
  return { conversations: convs.size, contained, changed, refilled, handoffs };
}

export function kpisFromSummary(s: Summary): Kpis {
  return {
    conversations: s.conversations,
    contained: s.contained_pct,
    changed: s.booked + s.rescheduled + s.cancelled,
    refilled: s.waitlist_claimed,
    handoffs: s.handoffs,
  };
}

/** Counts for the "Today" hero chart, in a fixed order. */
export function outcomeCounts(events: OpsEvent[]): { labels: string[]; values: number[] } {
  const n = (type: string) => events.filter((e) => e.type === type).length;
  return {
    labels: ["Booked", "Moved", "Cancelled", "Offered", "Refilled", "Handoffs"],
    values: [n("appointment.booked"), n("appointment.rescheduled"), n("appointment.cancelled"), n("waitlist.offered"), n("waitlist.claimed"), n("handoff.requested")],
  };
}

const REASON: Record<string, string> = {
  urgent_symptoms: "urgent symptoms",
  patient_requested_call: "asked for a call",
  patient_requested_human: "asked for a person",
  verification_failed: "could not verify",
};

export type FeedLine = { id: number; conversationId: string | null; time: string; text: string; tone: "ok" | "warn" | "info" };

/** One feed line for an event, or null when the event is not worth a line. `time` is formatted by the caller. */
export function feedText(e: OpsEvent): { text: string; tone: FeedLine["tone"] } | null {
  const who = str(e.payload.patient_label) ?? "Caller";
  const when = shortWhen(str(e.payload.display));
  switch (e.type) {
    case "appointment.booked":
      return { text: `${who} booked ${when}`.trim(), tone: "ok" };
    case "appointment.rescheduled": return { text: `${who} rescheduled to ${when}`.trim(), tone: "ok" };
    case "appointment.cancelled":
      return e.payload.reason === "moved_up_from_waitlist" ? null : { text: `${who} cancelled ${when}`.trim(), tone: "info" };
    case "waitlist.offered": return { text: `Offered to ${who}${when ? `, ${when}` : ""}`, tone: "info" };
    case "call.outbound": return { text: `Offer call to ${who}`, tone: "info" };
    case "waitlist.claimed": return { text: `${who} claimed ${when}`.trim(), tone: "ok" };
    case "handoff.requested": {
      const why = REASON[str(e.payload.reason) ?? ""];
      return { text: `${who} handed to front desk${why ? `, ${why}` : ""}`, tone: "warn" };
    }
    case "sms.sent":
      if (str(e.payload.kind)?.startsWith("reminder")) return { text: `Reminder sent to ${who}`, tone: "info" };
      return str(e.payload.kind)?.startsWith("waitlist_offer") ? { text: `Offer texted to ${who}`, tone: "info" } : null;
    case "call.started": return { text: str(e.payload.patient_label) ? `${str(e.payload.patient_label)} call connected` : "Call connected", tone: "info" };
    default: return null;
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One plain sentence for a step of a conversation, or null for plumbing (tool.called, audit rows,
 * the request echo). A tool call is one step: its result.
 */
export function stepText(e: OpsEvent): string | null {
  const who = str(e.payload.patient_label);
  const when = shortWhen(str(e.payload.display));
  const ok = e.payload.ok !== false;
  switch (e.type) {
    case "tool.result": {
      switch (str(e.payload.tool)) {
        case "verify_patient": return e.payload.verified === true ? `Verified ${who ?? "caller"}` : "Could not verify the caller";
        case "list_appointments": return `Found ${plural(Number(e.payload.count ?? 0), "appointment", "appointments")}`;
        case "find_slots": return Number(e.payload.count ?? 0) > 0 ? `Found ${plural(Number(e.payload.count), "opening", "openings")}` : "No openings found";
        case "hold_slot": return ok ? `Held ${when}`.trim() : "Could not hold the time";
        case "book": return ok ? `Booked ${when}`.trim() : "Could not book that time";
        case "reschedule": return ok ? `Moved to ${when}`.trim() : "Could not move the visit";
        case "cancel": return ok ? `Cancelled ${when}`.trim() : "Could not cancel";
        case "claim_waitlist": return ok ? `Claimed ${when}`.trim() : "Offer already filled";
        case "handoff": return null; // handoff.requested prints the one line
        case "consent_check": return e.payload.allowed === false ? "No consent on file" : "Consent confirmed";
        default: return null;
      }
    }
    case "waitlist.offered": return `Offered to ${who ?? "a patient"}${when ? `, ${when}` : ""}`;
    case "call.outbound": return `Offer call to ${who ?? "a patient"}`;
    case "call.started": return who ? `${who} call connected` : "Call connected";
    case "call.completed": case "call.ended": return "Call ended";
    case "sms.received": return `${who ?? "Patient"} replied`;
    case "sms.sent": return str(e.payload.kind)?.startsWith("waitlist_offer") ? `Offer texted to ${who ?? "a patient"}` : str(e.payload.kind)?.startsWith("reminder") ? `Reminder sent to ${who ?? "a patient"}` : null;
    case "handoff.requested": return "Handed to front desk";
    default: return null;
  }
}

/** A booking that only mirrors a waitlist claim already in `events` (the claim prints its own line). */
export function mirrorsClaim(e: OpsEvent, events: OpsEvent[]): boolean {
  return (
    e.type === "appointment.booked" &&
    events.some((x) => x.type === "waitlist.claimed" && x.conversation_id === e.conversation_id && x.payload.display === e.payload.display)
  );
}

export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** Short outcome label for a conversation: the final state, so booked then cancelled reads Cancelled. */
export function outcomeOf(events: Array<{ type: string; payload?: Record<string, unknown> | null }>): string {
  const handoff = events.find((e) => e.type === "handoff.requested");
  if (handoff && str(handoff.payload?.reason) === "urgent_symptoms") return "Urgent, handed to staff";
  if (handoff && str(handoff.payload?.reason) !== "patient_requested_call") return "Handed to staff";
  // A claim also books the offered slot and frees the patient's later visit; it reads as one refill.
  if (events.some((e) => e.type === "waitlist.claimed")) return "Slot refilled";
  const last = [...events].reverse().find((e) => /^appointment\.(booked|rescheduled|cancelled)$/.test(e.type));
  if (last?.type === "appointment.cancelled") return "Cancelled";
  if (last?.type === "appointment.rescheduled") return "Rescheduled";
  if (last?.type === "appointment.booked") return "Booked";
  return "Completed";
}

export type FlowNames = { text: string; voice: string };

/** Which flow a live conversation belongs to, named by the route's own flows. */
export function flowOf(events: Array<{ type: string; component?: string }>, names: FlowNames, channel: string): string {
  return channel === "Text" ? names.text : names.voice;
}

/** Channel label from event components and types. */
export function channelOf(events: Array<{ type: string; component?: string }>, fallback = "Text"): string {
  const text = events.some((e) => e.component === "messaging" || e.type.startsWith("sms."));
  const voice = events.some((e) => e.component === "voice-agent" || e.type.startsWith("call.") || e.type.startsWith("voice."));
  return text && voice ? "Text, then call" : voice ? "Voice" : text ? "Text" : fallback;
}

/** One recorded run in the Conversations table. */
export type RunRow = {
  id: string;
  patient: string;
  channel: string;
  flow: string;
  outcome: string;
  durationMs: number;
};
