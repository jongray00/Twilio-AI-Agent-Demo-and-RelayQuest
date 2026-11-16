// Hop pacing for the path-lighting animation (pure functions, vendor-neutral).
// A hop takes about a second to draw, so hops never start closer together than MIN_HOP_GAP_MS.

export const MIN_HOP_GAP_MS = 1200;
/** How long one hop takes to draw in. */
export const DRAW_MS = 1000;

export type PacePlan = { kind: "idle" } | { kind: "snap" } | { kind: "advance" } | { kind: "wait"; ms: number };

/**
 * Replay pacing. `shown` is the hop index on screen, `target` the hop the replay clock is in (-1 before the first).
 * Seeks, pauses and steps land on the target at once; a clock that runs ahead is queued one hop per gap.
 */
export function planPace(a: {
  shown: number;
  target: number;
  playing: boolean;
  seeked: boolean;
  lastStartMs: number;
  nowMs: number;
  gapMs?: number;
}): PacePlan {
  if (a.target === a.shown) return { kind: "idle" };
  if (a.seeked || !a.playing || a.target < a.shown) return { kind: "snap" };
  const wait = a.lastStartMs + (a.gapMs ?? MIN_HOP_GAP_MS) - a.nowMs;
  return wait > 0 ? { kind: "wait", ms: wait } : { kind: "advance" };
}

/** Live pacing: ms to wait before the next queued hop may start (0 = start now). */
export function liveWait(lastStartMs: number, nowMs: number, gapMs = MIN_HOP_GAP_MS): number {
  return Math.max(0, lastStartMs + gapMs - nowMs);
}
