// Pure tour state. No React or DOM imports so it can be compiled and tested in plain node.

export type TourStep = {
  id: string;
  /** Value of the data-tour attribute on the element to spotlight. */
  target: string;
  title: string;
  body: string;
  hint?: string;
  advance: { event?: string[]; click?: boolean; manual?: boolean };
  optional?: boolean;
  /** Side of the target to try first for the bubble (the usual order is right, left, below, above). */
  placement?: "right" | "left" | "below" | "above";
  /** A step that waits on the visitor's own action offers a quiet "Skip this step" after this long. */
  skipAfterMs?: number;
};

export type TourState = { index: number; done: string[]; skipped: boolean };

export type TourAction =
  | { kind: "event"; type: string }
  | { kind: "click"; target: string }
  | { kind: "next" }
  | { kind: "skip" }
  | { kind: "restore"; state: TourState | null | undefined };

export const TOUR_KEY = "lakeshore.tour";

export function initialTour(): TourState {
  return { index: 0, done: [], skipped: false };
}

export function isFinished(steps: TourStep[], s: TourState): boolean {
  return s.skipped || s.index >= steps.length;
}

// Move to the first step at or after `from` that is not already done.
function settle(steps: TourStep[], done: string[], from: number): number {
  let i = Math.max(0, from);
  while (i < steps.length && done.includes(steps[i].id)) i++;
  return i;
}

function complete(steps: TourStep[], s: TourState, id: string, advanceCurrent: boolean): TourState {
  const done = s.done.includes(id) ? s.done : [...s.done, id];
  const index = advanceCurrent ? settle(steps, done, s.index + 1) : settle(steps, done, s.index);
  return { ...s, done, index };
}

export function tourReducer(steps: TourStep[], s: TourState, a: TourAction): TourState {
  try {
    if (a.kind === "restore") return restoreState(steps, a.state);
    if (a.kind === "skip") return { ...s, skipped: true };
    if (isFinished(steps, s)) return s;
    const cur = steps[s.index];
    if (a.kind === "next") return complete(steps, s, cur.id, true);
    // An event or click for the current step advances; for a later step it is remembered so that step is skipped on arrival.
    for (let i = s.index; i < steps.length; i++) {
      const st = steps[i];
      if (s.done.includes(st.id)) continue;
      const hit =
        a.kind === "event"
          ? !!st.advance.event?.includes(a.type)
          : !!st.advance.click && st.target === a.target;
      if (hit) return complete(steps, s, st.id, i === s.index);
    }
    return s;
  } catch {
    return s;
  }
}

function restoreState(steps: TourStep[], st: TourState | null | undefined): TourState {
  if (!st || typeof st.index !== "number" || !Number.isFinite(st.index)) return initialTour();
  const done = Array.isArray(st.done) ? st.done.filter((x) => typeof x === "string") : [];
  const index = Math.min(Math.max(0, Math.floor(st.index)), steps.length);
  return { index: settle(steps, done, index), done, skipped: st.skipped === true };
}

export function loadTour(): TourState | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(TOUR_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || typeof v.index !== "number" || !Array.isArray(v.done)) return null;
    return { index: v.index, done: v.done, skipped: v.skipped === true };
  } catch {
    return null;
  }
}

export function saveTour(s: TourState): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(TOUR_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: the tour still works for this page view */
  }
}
