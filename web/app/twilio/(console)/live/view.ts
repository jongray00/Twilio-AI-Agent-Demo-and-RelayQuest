import type { OpsEvent } from "@/lib/ops";

export type TranscriptItem = {
  t: string;
  conversation_id: string;
  channel: "voice" | "sms";
  speaker: "patient" | "agent" | "staff";
  text: string;
};

export type Group = "telephony" | "studio" | "messaging" | "ai" | "trust";

export const GROUPS: { id: Group; label: string; components: string[]; chip: string }[] = [
  { id: "telephony", label: "Telephony", components: ["call", "voice-agent", "ivr", "media-stream", "line", "handoff"], chip: "bg-[#e3eefb] text-[#1d4f91]" },
  { id: "studio", label: "Studio and Functions", components: ["studio", "crm"], chip: "bg-[#fdeede] text-[#8a4a0b]" },
  { id: "messaging", label: "Messaging", components: ["messaging"], chip: "bg-[#e1f3e8] text-[#14663c]" },
  { id: "ai", label: "AI", components: ["agent-llm", "tac", "memory", "scheduling-api", "ehr"], chip: "bg-[#efe9fa] text-[#54397f]" },
  { id: "trust", label: "Trust", components: ["verify", "security"], chip: "bg-[#fbe6e3] text-[#9a2a20]" },
];

export const groupOf = (component: string): Group | null => GROUPS.find((g) => g.components.includes(component))?.id ?? null;
export const chipClass = (component: string) => GROUPS.find((g) => g.components.includes(component))?.chip ?? "bg-panel text-muted";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** One readable line from type, label and the safe payload keys. */
export function describe(e: OpsEvent): string {
  const p = e.payload;
  const bits: string[] = [];
  if (str(p.tool)) bits.push(`${str(p.tool)}${p.ok === false ? " failed" : ""}`);
  if (str(p.display)) bits.push(str(p.display)!);
  if (str(p.old_display)) bits.push(`was ${str(p.old_display)}`);
  if (str(p.kind)) bits.push(str(p.kind)!.replace("summaries:", "summaries "));
  if (str(p.outcome)) bits.push(str(p.outcome)!);
  if (str(p.reason)) bits.push(str(p.reason)!.replaceAll("_", " "));
  if (typeof p.status === "string" || typeof p.status === "number") bits.push(`status ${p.status}`);
  if (str(p.channel)) bits.push(str(p.channel)!);
  if (typeof p.count === "number") bits.push(`${p.count} found`);
  if (typeof p.verified === "boolean") bits.push(p.verified ? "verified" : "not verified");
  if (typeof p.allowed === "boolean") bits.push(p.allowed ? "allowed" : "blocked");
  const head = e.label || e.type;
  return bits.length ? `${head} (${bits.join(", ")})` : head;
}

/** Step latency per event id: payload.latency_ms, else the gap since the previous event of the same conversation. */
export function latencies(events: OpsEvent[]): Map<number, { ms: number; measured: boolean }> {
  const out = new Map<number, { ms: number; measured: boolean }>();
  const last = new Map<string, number>();
  for (const e of events) {
    const at = Date.parse(e.t);
    const key = e.conversation_id ?? "";
    const own = e.payload.latency_ms;
    const prev = last.get(key);
    if (typeof own === "number") out.set(e.id, { ms: Math.round(own), measured: true });
    else if (prev !== undefined) out.set(e.id, { ms: Math.max(0, at - prev), measured: false });
    last.set(key, at);
  }
  return out;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
export function stamp(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
