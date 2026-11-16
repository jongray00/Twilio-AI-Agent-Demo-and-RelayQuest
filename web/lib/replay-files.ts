import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Flow } from "./flows";
import { channelOf, outcomeOf, type RunRow } from "./ops";
import { toSafe, type RecordedRun } from "./recorded";
import type { ReplayEvent, ReplayMeta } from "./replay";

export type ReplayFiles = { messages: boolean; transcript: boolean; schedule: boolean; audio: boolean };

/** Which optional replay files exist on disk. Server-side only; lets the player skip requests that would 404. */
export function replayFiles(route: string, scenario: string): ReplayFiles {
  const dir = join(process.cwd(), "public", "replays", route, scenario);
  const has = (f: string) => existsSync(join(dir, f));
  return { messages: has("messages.json"), transcript: has("transcript.json"), schedule: has("schedule.json"), audio: has("audio.mp3") };
}

/** The flow for a scenario, or null when the route has none for it. */
export function flowFor(flows: Flow[], scenarioFlow: Record<string, string>, scenario: string): Flow | null {
  const id = scenarioFlow[scenario];
  return flows.find((f) => f.id === id) ?? null;
}

/**
 * Every recorded run of a route, read at build time: the events feed the Operations loop and the
 * rows feed the Conversations table. Server-side only.
 */
export function loadRuns(
  route: string,
  scenarioIds: readonly string[],
  scenarioFlow: Record<string, string>,
  flows: Flow[],
): { runs: RecordedRun[]; rows: RunRow[] } {
  const runs: RecordedRun[] = [];
  const rows: RunRow[] = [];
  for (const id of scenarioIds) {
    const dir = join(process.cwd(), "public", "replays", route, id);
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as ReplayMeta;
    const events = (JSON.parse(readFileSync(join(dir, "events.json"), "utf8")) as ReplayEvent[]).sort((a, b) => a.t_ms - b.t_ms);
    const flow = flows.find((f) => f.id === scenarioFlow[id]) ?? null;
    runs.push({ id, title: meta.title, durationMs: meta.duration_ms, events, flow: flow?.id ?? null });
    rows.push({
      id,
      patient: events.map((e) => toSafe(e).payload.patient_label).find((l) => typeof l === "string") as string ?? "Caller",
      channel: channelOf(events),
      flow: flow?.title ?? "-",
      outcome: outcomeOf(events),
      durationMs: meta.duration_ms,
    });
  }
  return { runs, rows };
}
