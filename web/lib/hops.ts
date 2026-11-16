// Hop grouping: turns raw replay events into the numbered hops of a flow (pure functions).
import type { Flow, FlowHop, HopMatch } from "./flows";
import type { ReplayEvent } from "./replay";

export type HopGroup = {
  hop: FlowHop;
  /** Index of the hop within the flow definition. */
  flowIndex: number;
  /** t_ms of the first event in the hop. */
  startMs: number;
  firstEvent: number;
  lastEvent: number;
};
export type HopGrouping = {
  /** Hops that received at least one event, in time order. */
  groups: HopGroup[];
  /** Per event (same order as the events passed in): index into `groups`. */
  hopOfEvent: number[];
};

const pre = (have: string | undefined, want: string | undefined) => want === undefined || (have ?? "").startsWith(want);
export const matchesOne = (e: ReplayEvent, m: HopMatch) => pre(e.type, m.type) && pre(e.component, m.component) && pre(e.label, m.label);
/** Hops marked built:false are drawn on the board only; a replay event never becomes one of them. */
export const hopMatches = (e: ReplayEvent, h: FlowHop) => h.built !== false && (h.match ?? []).some((m) => matchesOne(e, m));

/**
 * Each event belongs to the first not-yet-passed hop (the current hop or later) whose match fits.
 * An event that no later hop wants lights its own earlier tool hop (one that carries on via `then`); tools are not called in a fixed order.
 * Unmatched events attach to the current hop; leading unmatched events attach to the first hop used.
 * Events must be sorted by t_ms. Returns null when the flow has no usable hops or nothing matches.
 */
export function groupHops(events: ReplayEvent[], flow: Flow | null | undefined): HopGrouping | null {
  if (!flow || flow.hops.length === 0 || events.length === 0) return null;
  const raw: number[] = [];
  let cursor = -1;
  for (const e of events) {
    let found = -1;
    for (let j = Math.max(cursor, 0); j < flow.hops.length; j++) {
      if (hopMatches(e, flow.hops[j])) { found = j; break; }
    }
    if (found >= 0) cursor = found;
    else {
      // Tool calls can come in any order: an event no later hop wants lights its own earlier tool hop (the cursor stays).
      for (let j = 0; j < cursor; j++) if (flow.hops[j].then && !flow.hops[j].once && hopMatches(e, flow.hops[j])) { found = j; break; }
    }
    raw.push(found >= 0 ? found : cursor);
  }
  if (cursor < 0) return null;
  const firstUsed = raw.find((r) => r >= 0) as number;
  for (let i = 0; i < raw.length && raw[i] < 0; i++) raw[i] = firstUsed;

  const groups: HopGroup[] = [];
  const indexOfFlow = new Map<number, number>();
  const hopOfEvent = raw.map((fi, i) => {
    let gi = indexOfFlow.get(fi);
    if (gi === undefined) {
      gi = groups.length;
      indexOfFlow.set(fi, gi);
      groups.push({ hop: flow.hops[fi], flowIndex: fi, startMs: events[i].t_ms, firstEvent: i, lastEvent: i });
    }
    groups[gi].lastEvent = i;
    return gi;
  });
  return { groups, hopOfEvent };
}

export const hopText = (h: FlowHop) => `${h.n} · ${h.label}`;

/**
 * Visual x positions (px) for scrubber markers: keeps true order, enforces a minimum gap, stays inside [0, width].
 */
export function spreadMarkers(positions: number[], minGap: number, width: number): number[] {
  const out = [...positions];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + minGap);
  const limit = Math.max(width, minGap * Math.max(out.length - 1, 0));
  if (out.length && out[out.length - 1] > limit) {
    out[out.length - 1] = limit;
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - minGap);
  }
  return out;
}

/**
 * The hop a newly arrived live event belongs to. `prior` are the earlier events of the same conversation
 * (oldest first); the grouping is the same one replays use, so a live run lights the same path a recording does.
 */
export function liveHop(prior: Array<{ type: string; component?: string; label?: string }>, e: { type: string; component?: string; label?: string }, flow: Flow | null | undefined): FlowHop | null {
  const evs: ReplayEvent[] = [...prior, e].map((x, i) => ({ t_ms: i, type: x.type, component: x.component, label: x.label }));
  const g = groupHops(evs, flow);
  return g ? g.groups[g.hopOfEvent[evs.length - 1]].hop : null;
}

export type SeqHop = { hop: FlowHop; round: number; key: string };
const TURN = (t: string) => t === "sms.received" || t === "voice.turn";

/**
 * The ordered hops a live conversation has lit so far, from ALL its events (oldest first, sorted by id by the caller).
 * Each inbound patient turn starts a new round; a round is grouped like a replay, and each hop that has no event of its
 * own (`implied`) follows the hop before it. Deterministic: the sequence for a prefix of the events is a prefix of the
 * sequence for all of them, so the stream and the backlog can arrive in any order.
 */
export function hopSequence(events: Array<{ type: string; component?: string; label?: string }>, flow: Flow | null | undefined): SeqHop[] {
  if (!flow) return [];
  const rounds: Array<typeof events> = [[]];
  let seenTurn = false;
  for (const e of events) {
    if (TURN(e.type) && seenTurn) rounds.push([]);
    if (TURN(e.type)) seenTurn = true;
    rounds[rounds.length - 1].push(e);
  }
  const out: SeqHop[] = [];
  rounds.forEach((r, round) => {
    const g = groupHops(r.map((x, i) => ({ t_ms: i, type: x.type, component: x.component, label: x.label })), flow);
    const have = new Set<string>();
    const add = (i: number) => {
      const key = `${round}:${flow.hops[i].n}`;
      if (have.has(key)) return;
      have.add(key);
      out.push({ hop: flow.hops[i], round, key });
    };
    for (const grp of g?.groups ?? []) {
      let i = grp.flowIndex;
      add(i);
      while (flow.hops[i + 1]?.implied) add(++i);
    }
  });
  return out;
}
