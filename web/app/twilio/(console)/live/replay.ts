import type { OpsEvent } from "@/lib/ops";
import type { TranscriptItem } from "./view";

/**
 * Capture format, one folder per capture under web/public/replays/twilio/<slug>/ (slugs: see CAPTURES):
 *   events.json      array of OpsEvent exactly as GET /twilio/ops/events returns them (id, conversation_id, t, type, component, label, payload),
 *                    or {"events": [...]}. `t` is an absolute ISO timestamp; playback keeps the gaps between events.
 *   transcript.json  array of items as GET /twilio/live/transcript returns them (t, conversation_id, channel, speaker, text), or {"items": [...]}.
 *   meta.json        {"title": string, "simulated": boolean, "note"?: string}. simulated true shows a "Simulated sample" label.
 * live-capture is the slot a real capture overwrites. The other folders are hand-made samples that keep the page usable with no backend.
 * Not listed in scenarios.ts on purpose: the replay test enumerates that list.
 */
export type Capture = { slug: string; title: string; simulated: boolean; events: OpsEvent[]; transcript: TranscriptItem[] };

export const CAPTURES = [
  { slug: "live-capture", label: "Last captured session" },
  { slug: "live-capture-classic", label: "Sample: classic router" },
] as const;

async function json<T>(slug: string, file: string): Promise<T | null> {
  try {
    const r = await fetch(`/replays/twilio/${slug}/${file}`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

export async function loadCapture(slug: string): Promise<Capture | null> {
  const [ev, tr, meta] = await Promise.all([
    json<OpsEvent[] | { events: OpsEvent[] }>(slug, "events.json"),
    json<TranscriptItem[] | { items: TranscriptItem[] }>(slug, "transcript.json"),
    json<{ title?: string; simulated?: boolean }>(slug, "meta.json"),
  ]);
  const events = Array.isArray(ev) ? ev : ev?.events;
  if (!events?.length) return null;
  const transcript = (Array.isArray(tr) ? tr : tr?.items) ?? [];
  return { slug, title: meta?.title ?? slug, simulated: meta?.simulated !== false, events, transcript };
}
