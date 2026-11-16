// Per-patient message threads (pure functions). A message belongs to exactly one patient's thread:
// outbound -> the recipient (to_label), inbound -> the sender (from_label).
import { toSafe } from "./recorded";
import type { ReplayEvent, ReplayMessage, TranscriptLine } from "./replay";

export type OfferStatus = "waiting" | "sent" | "YES" | "booked" | "filled";
export type Thread = { id: string; messages: ReplayMessage[] };

export const threadOf = (m: ReplayMessage): string =>
  (m.direction === "outbound" ? m.to_label : m.from_label) ?? "Patient";

/** Threads in order of first message; the primary patient (first outbound recipient) comes first. */
export function buildThreads(messages: ReplayMessage[]): Thread[] {
  const byId = new Map<string, ReplayMessage[]>();
  for (const m of messages) {
    const id = threadOf(m);
    byId.set(id, [...(byId.get(id) ?? []), m]);
  }
  const first = messages.find((m) => m.direction === "outbound");
  const primary = first ? threadOf(first) : undefined;
  const ids = [...byId.keys()].sort((a, b) => (a === primary ? -1 : b === primary ? 1 : 0));
  return ids.map((id) => ({ id, messages: byId.get(id) ?? [] }));
}

/** Status of one patient's waitlist offer at time t, from the messages already delivered. */
export function offerStatus(thread: Thread, t: number): OfferStatus {
  let s: OfferStatus = "waiting";
  for (const m of thread.messages) {
    if (m.t_ms > t) break;
    if (m.direction === "outbound") {
      if (/filled/i.test(m.body)) s = "filled";
      else if (/you are booked|you're booked/i.test(m.body)) s = "booked";
      else if (s === "waiting") s = "sent";
    } else if (/^\s*yes\b/i.test(m.body) && s !== "booked" && s !== "filled") s = "YES";
  }
  return s;
}

/** Patients (other than the primary) who were sent a waitlist offer; two or more makes it a race. */
export function offerRoster(threads: Thread[]): Thread[] {
  return threads.slice(1).filter((th) => th.messages.some((m) => m.direction === "outbound"));
}

/** One phone call inside a recording, so a transcript never mixes two patients. */
export type CallThread = { id: string; startMs: number };

/** Calls in time order, each labelled with the patient its events are about. Empty when there is only one call. */
export function buildCalls(events: ReplayEvent[]): CallThread[] {
  const starts = events.filter((e) => e.type === "call.started").map((e) => e.t_ms);
  if (starts.length < 2) return [];
  const used = new Map<string, number>();
  return starts.map((startMs, i) => {
    const end = starts[i + 1] ?? Infinity;
    const inWindow = events.filter((e) => e.t_ms >= startMs && e.t_ms < end);
    const labelOf = (e: ReplayEvent) => toSafe(e).payload.patient_label as string | undefined;
    const outcome = inWindow.find((e) => /^(appointment\.|waitlist\.claimed)/.test(e.type) && labelOf(e));
    const label = (outcome && labelOf(outcome)) ?? inWindow.map(labelOf).find(Boolean) ?? `Call ${i + 1}`;
    const n = (used.get(label) ?? 0) + 1;
    used.set(label, n);
    return { id: n > 1 ? `${label} (call ${n})` : label, startMs };
  });
}

/** The call a moment in the recording belongs to. */
export function callAt(calls: CallThread[], ms: number): string {
  let id = calls[0]?.id ?? "";
  for (const c of calls) if (c.startMs <= ms) id = c.id;
  return id;
}

export const callOfLine = (calls: CallThread[], line: TranscriptLine) => callAt(calls, line.t_ms);
