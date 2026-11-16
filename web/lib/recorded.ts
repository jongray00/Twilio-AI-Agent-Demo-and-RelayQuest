// Recorded runs for the Operations page: replays turned into a timeline that loops on a clock.
import { groupHops, type HopGrouping } from "./hops";
import type { Flow, FlowHop } from "./flows";
import type { ReplayEvent } from "./replay";
import type { OpsEvent } from "./ops";

/** The synthetic patients every recording uses (seeded ids). Unknown ids fall back to the caller label. */
const SYNTHETIC_PATIENTS: Record<number, string> = { 1: "Maria L.", 2: "James C.", 3: "Danielle J." };

export type RecordedRun = {
  id: string;
  title: string;
  durationMs: number;
  events: ReplayEvent[];
  /** Flow id this run belongs to (shown in the Conversations table). */
  flow: string | null;
};

export type TimelineItem = {
  /** Position in loop time (ms, already compressed). */
  at: number;
  event: Omit<OpsEvent, "id" | "t" | "conversation_id">;
  runId: string;
  hop: FlowHop | null;
};

/** Loop time runs at this many times real replay speed. */
export const COMPRESS = 2.5;
export const RUN_GAP_MS = 1500;

const SAFE = ["display", "old_display", "outcome", "reason", "kind", "channel"];

export function toSafe(e: ReplayEvent): Omit<OpsEvent, "id" | "t" | "conversation_id"> {
  const p = e.payload ?? {};
  const payload: Record<string, unknown> = {};
  for (const k of SAFE) if (p[k] !== undefined) payload[k] = p[k];
  const pid = typeof p.patient_id === "number" ? p.patient_id : undefined;
  const label = typeof p.patient_label === "string" ? p.patient_label : pid !== undefined ? SYNTHETIC_PATIENTS[pid] : undefined;
  if (label) payload.patient_label = label;
  if (e.type === "tool.result") {
    // The same plain facts the backend sends for a live tool result.
    const r = (p.result ?? {}) as Record<string, unknown>;
    payload.tool = e.label;
    payload.ok = r.ok === true;
    if (typeof r.count === "number") payload.count = r.count;
    if (typeof r.verified === "boolean") payload.verified = r.verified;
    if (typeof r.display === "string") payload.display = r.display;
  }
  return { type: e.type, component: e.component ?? "", label: e.label ?? e.type, payload };
}

/** All runs back to back with a short gap, each event placed in compressed loop time. */
export function buildTimeline(runs: RecordedRun[], flows: Flow[]): { items: TimelineItem[]; length: number } {
  const items: TimelineItem[] = [];
  let offset = 0;
  for (const run of runs) {
    const flow = flows.find((f) => f.id === run.flow) ?? null;
    const grouping: HopGrouping | null = groupHops(run.events, flow);
    run.events.forEach((e, i) => {
      const hop = grouping ? grouping.groups[grouping.hopOfEvent[i]].hop : null;
      const safe = toSafe(e);
      items.push({ at: offset + e.t_ms / COMPRESS, event: safe, runId: run.id, hop });
    });
    offset += run.durationMs / COMPRESS + RUN_GAP_MS;
  }
  return { items, length: offset };
}
