// Lakeshore Town progress: pure reducer + persistence helpers (no Phaser, React or DOM imports).
import type { ZoneId } from "../../../../lib/visitor-events";
import { EXTRAS, ZONES } from "./content";

export type Finale = "locked" | "ready" | "calling" | "done";
export type GameState = {
  zone: number; // 0..4, number of zones open (4 = all cleared)
  answered: Record<string, boolean>; // question id -> answered correctly
  badges: string[];
  extras: string[];
  finale: Finale;
  seen?: string[]; // milestones already shown ("halfway", "recap")
};
export type Milestone = "halfway" | "recap";

export const GAME_KEY = "lakeshore.game";
export const ZONE_ORDER: ZoneId[] = ["relay", "agent", "desk", "library"];
const FINALES: Finale[] = ["locked", "ready", "calling", "done"];

export function initialGame(): GameState {
  return { zone: 0, answered: {}, badges: [], extras: [], finale: "locked" };
}

function mainQuestions(zone: ZoneId): string[] {
  return ZONES.find((z) => z.id === zone)?.questions.map((q) => q.id) ?? [];
}

/** Records an answer. Wrong answers change nothing; a zone opens when all its main questions are correct. */
export function answer(state: GameState, zoneId: ZoneId, questionId: string, correct: boolean): GameState {
  if (!correct || state.answered[questionId]) return state;
  void zoneId; // the question id is unique; the zone is kept in the signature for callers' readability
  const next: GameState = { ...state, answered: { ...state.answered, [questionId]: true } };
  while (next.zone < ZONE_ORDER.length) {
    const ids = mainQuestions(ZONE_ORDER[next.zone]);
    if (ids.length === 0 || !ids.every((id) => next.answered[id])) break;
    const badge = ZONES[next.zone]?.badge;
    next.zone += 1;
    if (badge && !next.badges.includes(badge)) next.badges = [...next.badges, badge];
  }
  if (next.zone >= ZONE_ORDER.length && next.finale === "locked") next.finale = "ready";
  return next;
}

/** Marks an optional extra as done (and adds its badge). Never touches `zone`. */
export function completeExtra(state: GameState, extraId: string, badge?: string): GameState {
  if (state.extras.includes(extraId)) return state;
  const b = badge ?? EXTRAS.find((e) => e.id === extraId)?.badge;
  return {
    ...state,
    extras: [...state.extras, extraId],
    badges: b && !state.badges.includes(b) ? [...state.badges, b] : state.badges,
  };
}

export function progressLabel(state: GameState): string {
  return state.zone >= ZONE_ORDER.length ? "All zones open" : `Zone ${state.zone + 1} of ${ZONE_ORDER.length}`;
}

/** "halfway" once zone 2 is open, "recap" once all zones are open; each fires until acknowledged, halfway first. */
export function milestone(state: GameState): Milestone | null {
  const seen = state.seen ?? [];
  if (state.zone >= ZONE_ORDER.length / 2 && !seen.includes("halfway")) return "halfway";
  if (state.zone >= ZONE_ORDER.length && !seen.includes("recap")) return "recap";
  return null;
}

export function ackMilestone(state: GameState, m: Milestone): GameState {
  const seen = state.seen ?? [];
  return seen.includes(m) ? state : { ...state, seen: [...seen, m] };
}

/** "calling" with no live call (tab closed mid-call) goes back to "ready" so the phone box is usable again. */
export function settleFinale(state: GameState, liveCall: boolean): GameState {
  return state.finale === "calling" && !liveCall ? { ...state, finale: "ready" } : state;
}

/** Moves the phone box along; a locked phone box (gates still closed) stays locked. */
export function setFinale(state: GameState, finale: Finale): GameState {
  if (state.finale === finale || state.finale === "locked") return state;
  return { ...state, finale };
}

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
function defaultStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function loadGame(store: Store | null = defaultStore()): GameState | null {
  try {
    if (!store) return null;
    const raw = store.getItem(GAME_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    if (typeof v.zone !== "number" || !Number.isInteger(v.zone) || v.zone < 0 || v.zone > ZONE_ORDER.length) return null;
    const answered: Record<string, boolean> = {};
    if (v.answered && typeof v.answered === "object" && !Array.isArray(v.answered)) {
      for (const [k, b] of Object.entries(v.answered)) if (b === true) answered[k] = true;
    }
    const s: GameState = {
      zone: v.zone,
      answered,
      badges: strings(v.badges),
      extras: strings(v.extras),
      finale: FINALES.includes(v.finale) ? v.finale : "locked",
    };
    if (s.finale === "locked" && s.zone >= ZONE_ORDER.length) s.finale = "ready";
    // A browser call never outlives its page (pagehide hangs up; the server caps it at 300 s), so a fresh page has no live call.
    Object.assign(s, settleFinale(s, false));
    if (Array.isArray(v.seen)) s.seen = strings(v.seen);
    return s;
  } catch {
    return null;
  }
}

export function saveGame(s: GameState, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(GAME_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: progress lasts for this page view */
  }
}
