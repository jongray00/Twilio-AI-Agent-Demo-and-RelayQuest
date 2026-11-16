"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { liveWait, MIN_HOP_GAP_MS, planPace } from "@/lib/pacing";
import type { ActiveHop } from "./types";

export type PathView = { current: ActiveHop | null; trail: ActiveHop[]; token: number };
const EMPTY: PathView = { current: null, trail: [], token: 0 };

/**
 * Replay path: `hops` are the hops the run has used, in order; `target` is the index the replay clock is in.
 * Returns the hop drawing now and the lit trail behind it. Seeks and pauses land at once; a playing clock
 * that runs ahead is queued so no two hops start less than `gapMs` apart.
 */
export function useReplayPath(hops: ActiveHop[], target: number, playing: boolean, seekToken: number, gapMs = MIN_HOP_GAP_MS): PathView {
  const [shown, setShown] = useState(-1);
  const [token, setToken] = useState(0);
  const lastStart = useRef(-1e9);
  const seen = useRef(seekToken);

  useEffect(() => {
    const seeked = seen.current !== seekToken;
    const plan = planPace({ shown, target, playing, seeked, lastStartMs: lastStart.current, nowMs: performance.now(), gapMs });
    if (plan.kind === "idle") {
      seen.current = seekToken;
      return;
    }
    const ms = plan.kind === "wait" ? plan.ms : 0;
    const id = setTimeout(() => {
      if (plan.kind === "snap") seen.current = seekToken;
      lastStart.current = performance.now();
      setShown(plan.kind === "advance" || plan.kind === "wait" ? shown + 1 : target);
      setToken((n) => n + 1);
    }, ms);
    return () => clearTimeout(id);
  }, [shown, target, playing, seekToken, gapMs]);

  const s = Math.min(shown, hops.length - 1);
  if (s < 0) return EMPTY;
  return { current: hops[s], trail: hops.slice(0, s), token };
}

/** Live path (Operations and Interactive): hops arrive as events do and are drawn one at a time, at least `gapMs` apart. */
export function useLivePath(gapMs = MIN_HOP_GAP_MS) {
  const [view, setView] = useState<PathView>(EMPTY);
  const queue = useRef<ActiveHop[]>([]);
  const lastStart = useRef(-1e9);
  const lastKey = useRef<string | null>(null);
  const conv = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rounds = useRef(new WeakMap<ActiveHop, number>());
  const shownRound = useRef(0);
  const synced = useRef<string[]>([]);

  const drain = useCallback(() => {
    if (timer.current || queue.current.length === 0) return;
    const run = () => {
      timer.current = null;
      const next = queue.current.shift();
      if (!next) return;
      lastStart.current = performance.now();
      const round = rounds.current.get(next) ?? 0;
      const fresh = round !== shownRound.current;
      shownRound.current = round;
      // A new round (the next patient message) starts the path again from a clear board.
      setView((v) => ({ current: next, trail: fresh ? [] : v.current ? [...v.trail, v.current] : v.trail, token: v.token + 1 }));
      if (queue.current.length) {
        timer.current = setTimeout(run, liveWait(lastStart.current, performance.now(), gapMs));
      }
    };
    timer.current = setTimeout(run, liveWait(lastStart.current, performance.now(), gapMs));
  }, [gapMs]);

  const reset = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    queue.current = [];
    lastKey.current = null;
    conv.current = null;
    synced.current = [];
    shownRound.current = 0;
    setView(EMPTY);
  }, []);

  /**
   * Follow a conversation's full hop sequence (see hopSequence). New hops at the end are queued and drawn one at a time;
   * if the sequence changed underneath what was shown (an older event arrived late), the board is rebuilt at once.
   */
  const sync = useCallback(
    (items: Array<{ key: string; round: number; hop: ActiveHop }>, conversationId: string | null) => {
      if (conversationId !== conv.current) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        queue.current = [];
        synced.current = [];
        shownRound.current = 0;
        conv.current = conversationId;
        setView((v) => ({ current: null, trail: [], token: v.token }));
      }
      const have = synced.current;
      const keep = items.length >= have.length && have.every((k, i) => items[i].key === k);
      if (!keep) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        queue.current = [];
        synced.current = items.map((x) => x.key);
        const lastRound = items.length ? items[items.length - 1].round : 0;
        shownRound.current = lastRound;
        const shown = items.filter((x) => x.round === lastRound).map((x) => x.hop);
        setView((v) => ({ current: shown[shown.length - 1] ?? null, trail: shown.slice(0, -1), token: v.token + 1 }));
        return;
      }
      for (const it of items.slice(have.length)) {
        have.push(it.key);
        rounds.current.set(it.hop, it.round);
        queue.current.push(it.hop);
      }
      drain();
    },
    [drain],
  );

  /** Queue a hop. A new conversation id clears the trail first; the same hop twice in a row is one hop. */
  const push = useCallback(
    (hop: ActiveHop, conversationId: string | null) => {
      if (conversationId !== conv.current) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        queue.current = [];
        lastKey.current = null;
        conv.current = conversationId;
        setView((v) => ({ current: null, trail: [], token: v.token }));
      }
      const key = `${conversationId}:${hop.n}`;
      if (key === lastKey.current) return;
      lastKey.current = key;
      queue.current.push(hop);
      drain();
    },
    [drain],
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { view, push, sync, reset };
}
