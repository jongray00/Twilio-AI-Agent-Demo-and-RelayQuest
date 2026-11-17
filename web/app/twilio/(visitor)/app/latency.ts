// Per-turn latency for the diagram: small muted numbers on the arrows and one quiet total per turn.
// Every number comes from a measurement: the backend's turn.hop events (timed on the server with
// perf_counter, see backend/app/twilio/timing.py), the records lookup's own latency, and the round trip the
// browser measures itself. Hops inside Twilio (speech to text, text to speech, webhook delivery) are not
// measured and are never shown as numbers. Pure, tested in node by scripts/test-health-app.mjs.

import type { FlowEdgeId } from "./flow";

export type Hop = { ms: number; text: string };
export type Turn = {
  /** 1-based turn number in this page view; 0 before the first turn. */
  n: number;
  channel: "chat" | "voice" | null;
  hops: Partial<Record<FlowEdgeId, Hop>>;
  /** Server time for the whole turn (webhook to reply posted, or prompt to last token sent). */
  server: number | null;
  model: { ms: number; rounds: number } | null;
  tools: { ms: number; calls: number } | null;
  /** Measured in this browser: message sent to Ava's reply shown (chat only). */
  browser: number | null;
  /** Webhook or prompt received to the agent's first model call, to first model output, and the reply post (chat). */
  agent: number | null;
  first: number | null;
  post: number | null;
};
/** `pending`: a browser round trip measured before the event poll saw its turn start. */
export type LatencyState = { cur: Turn; last: Turn | null; pending: number | null };

const empty = (n: number, channel: Turn["channel"]): Turn => ({ n, channel, hops: {}, server: null, model: null, tools: null, browser: null, agent: null, first: null, post: null });

export function initialLatency(): LatencyState {
  return { cur: empty(0, null), last: null, pending: null };
}

export function fmtMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

type Ev = { type: string; label?: string; payload?: Record<string, unknown> };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

function startTurn(s: LatencyState, channel: Turn["channel"]): LatencyState {
  const last = s.cur.n > 0 ? s.cur : s.last;
  const cur = empty(s.cur.n + 1, channel);
  if (channel === "chat" && s.pending !== null) return { cur: { ...cur, browser: s.pending }, last, pending: null };
  return { cur, last, pending: s.pending };
}

/** Folds one visitor event (or a browser measurement) into the current turn. */
export function latencyReducer(s: LatencyState, e: Ev | { type: "browser.roundtrip"; ms: number }): LatencyState {
  if (e.type === "browser.roundtrip") {
    const ms = num((e as { ms: number }).ms);
    if (ms === null) return s;
    // This chat turn's reply, unless that turn already has one: then it belongs to a turn not polled yet.
    if (s.cur.channel === "chat" && s.cur.browser === null) return { ...s, cur: { ...s.cur, browser: ms } };
    return { ...s, pending: ms };
  }
  const ev = e as Ev;
  const p = ev.payload ?? {};
  // A new turn starts when the visitor's message reaches the webhook, or a caller's prompt reaches the agent.
  if (ev.type === "chat.message" && ev.label !== "Ava reply") return startTurn(s, "chat");
  if (ev.type === "relay.message" && p.kind === "prompt") return startTurn(s, "voice");
  if (ev.type === "crm.lookup") {
    const ms = num(p.latency_ms);
    if (ms === null) return s;
    return { ...s, cur: { ...s.cur, hops: { ...s.cur.hops, "e-crm": { ms, text: `lookup ${fmtMs(ms)}` } } } };
  }
  if (ev.type !== "turn.hop") return s;
  const ms = num(p.latency_ms);
  if (ms === null) return s;
  const channel = p.channel === "voice" ? "voice" : "chat";
  const count = num(p.count);
  // A hop for a turn this page never saw start (a call prompt before the relay event arrived) opens one.
  const opened = s.cur.n === 0 || (s.cur.channel !== null && s.cur.channel !== channel) ? startTurn(s, channel) : null;
  let cur = opened ? opened.cur : s.cur;
  const pending = opened ? opened.pending : s.pending;
  const last = opened ? opened.last : s.last;
  if (cur.channel === null) cur = { ...cur, channel };
  const hop = (edge: FlowEdgeId, text: string) => ({ ...cur, hops: { ...cur.hops, [edge]: { ms, text } } });
  switch (p.kind) {
    case "agent_start":
      cur = channel === "chat" ? hop("e-webhook", `to agent ${fmtMs(ms)}`) : hop("e-ws", `prompt to agent ${fmtMs(ms)}`);
      cur = { ...cur, agent: ms };
      break;
    case "first_token":
      cur = { ...hop("e-model", `first token ${fmtMs(ms)}`), first: ms };
      break;
    case "tools":
      cur = { ...hop("e-tools", `${count ?? "?"} calls, ${fmtMs(ms)}`), tools: { ms, calls: count ?? 0 } };
      break;
    case "post":
      cur = { ...hop("e-post", `post ${fmtMs(ms)}`), post: ms };
      break;
    case "model":
      cur = { ...cur, model: { ms, rounds: count ?? 0 } };
      break;
    case "total":
      cur = { ...cur, server: ms };
      break;
    default:
      return s;
  }
  return { cur, last, pending };
}

/** The quiet one-line summary for a turn, or null before anything was measured. */
export function turnSummary(t: Turn | null): string | null {
  if (!t || t.n === 0 || (t.server === null && t.browser === null)) return null;
  const parts: string[] = [];
  if (t.server !== null) {
    const what = t.channel === "voice" ? "prompt to last token" : "webhook to reply posted";
    let s = `${fmtMs(t.server)} on the server (${what}`;
    if (t.model) s += `; model ${fmtMs(t.model.ms)} in ${t.model.rounds} ${t.model.rounds === 1 ? "round" : "rounds"}`;
    if (t.tools) s += `; tools ${fmtMs(t.tools.ms)}`;
    parts.push(`${s})`);
  }
  if (t.browser !== null) parts.push(`${fmtMs(t.browser)} in your browser`);
  return `Turn ${t.n}: ${parts.join(", ")}`;
}

/** One line of the latency breakdown. `ms` null: a hop inside Twilio that this app cannot time. */
export type HopRow = { label: string; ms: number | null; derived?: boolean };
export type Breakdown = { n: number; channel: "chat" | "voice"; rows: HopRow[]; total: number; totalLabel: string; server: number | null };

/**
 * The turn as a list of hops in order, each with its own time, adding up to the total. Rows come only
 * from measured numbers; a row computed from two of them (a difference) is marked derived. Model time is
 * split at the first output so the rows do not double count: first output = first_token - agent_start,
 * rest = model - that. "Other server work" is whatever of the server total no row accounts for.
 */
export function turnBreakdown(t: Turn | null): Breakdown | null {
  if (!t || t.n === 0 || !t.channel || (t.server === null && t.browser === null)) return null;
  const voice = t.channel === "voice";
  const rows: HopRow[] = [];
  const round1 = t.first !== null && t.agent !== null ? Math.max(0, t.first - t.agent) : null;
  const rest = t.model && round1 !== null ? Math.max(0, t.model.ms - round1) : null;
  if (voice) rows.push({ label: "Speech to text (ConversationRelay)", ms: null });
  else if (t.browser !== null && t.server !== null)
    rows.push({ label: "Twilio and network, both ways (browser total minus server)", ms: Math.max(0, t.browser - t.server), derived: true });
  if (t.agent !== null) rows.push({ label: voice ? "Prompt to agent" : "Webhook to agent", ms: t.agent });
  if (round1 !== null) rows.push({ label: "Model, first output", ms: round1, derived: true });
  else if (t.model) rows.push({ label: `Model (${t.model.rounds} ${t.model.rounds === 1 ? "round" : "rounds"})`, ms: t.model.ms });
  if (t.tools) rows.push({ label: `Tool calls (${t.tools.calls})`, ms: t.tools.ms });
  if (rest !== null && t.model) {
    const more = t.model.rounds > 1 ? `, ${t.model.rounds - 1} more ${t.model.rounds === 2 ? "round" : "rounds"}` : "";
    rows.push({ label: `Model, rest of reply${more}`, ms: rest, derived: true });
  }
  if (t.post !== null) rows.push({ label: "Reply posted (messages.create)", ms: t.post });
  if (t.server !== null) {
    const counted = (t.agent ?? 0) + (t.model ? t.model.ms : round1 ?? 0) + (t.tools?.ms ?? 0) + (t.post ?? 0);
    const other = t.server - counted;
    if (other >= 1) rows.push({ label: "Other server work", ms: other, derived: true });
  }
  if (voice) rows.push({ label: "Text to speech (ConversationRelay)", ms: null });
  const total = !voice && t.browser !== null ? t.browser : (t.server ?? 0);
  const totalLabel = voice ? "On the server, prompt to last token" : t.browser !== null ? "In your browser, send to reply shown" : "On the server, webhook to reply posted";
  return { n: t.n, channel: t.channel, rows, total, totalLabel, server: t.server };
}
