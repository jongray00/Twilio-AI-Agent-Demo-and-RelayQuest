// The phone box finale: prompts, lights and the recorded call schedule. Pure (no React, Phaser or DOM), tested in
// scripts/test-game-progress.mjs. Prompts advance on the same backend events as the health app tour.
import { componentsFor, zoneFor, type ZoneId } from "../../../../lib/visitor-events";

type Ev = { type: string; label?: string };
export type PromptId = "ask" | "time" | "medical" | "account";
export type FinalePrompt = { id: PromptId; text: string; done(e: Ev): boolean };

const SCHEDULING_TOOLS = new Set(["find_slots", "hold_slot", "reschedule", "book"]);

export const FINALE_PROMPTS: FinalePrompt[] = [
  {
    id: "ask",
    text: "Ask the AI Agent to change something for you, like moving your appointment.",
    done: (e) => (e.type === "tool.called" && SCHEDULING_TOOLS.has(e.label ?? "")) || e.type === "slot.held",
  },
  {
    id: "time",
    text: "Pick a time.",
    done: (e) => ["booking.confirmed", "appointment.rescheduled", "appointment.booked"].includes(e.type),
  },
  { id: "medical", text: "Now ask something only a person should answer, like a medical question.", done: (e) => e.type === "handoff.requested" },
  {
    id: "account",
    text: "Enter your account number for the Human Agent's desk.",
    done: (e) => ["frontdesk.answered", "frontdesk.callback", "crm.lookup"].includes(e.type),
  },
];

export const FINALE_COPY = {
  noMic: "The finale is a voice call. Without a microphone, watch a recorded call instead.",
  paused: "Calls are paused for this visit. Watch a recorded call instead.",
  resting: "The live demo is resting right now, so the finale plays a recorded call instead.",
  allDone: "A Human Agent at the desk has your summary. Hang up when you are ready.",
  memory: "The AI Agent saves this call to Memory in about a minute and a half, so it remembers you next time.",
  keypad: "The desk asks for your four digit account number. Tap it on the keypad.",
  capped: "The call reached its 5 minute limit and ended on its own.",
} as const;

export type PromptState = { done: PromptId[]; keypad: boolean };

export function initialPrompts(): PromptState {
  return { done: [], keypad: false };
}

/** Marks every prompt this event completes (out of order is fine) and tracks the front desk keypad. */
export function promptReducer(s: PromptState, e: Ev): PromptState {
  const hits = FINALE_PROMPTS.filter((p) => !s.done.includes(p.id) && p.done(e)).map((p) => p.id);
  let keypad = s.keypad;
  // The front desk flow starts on the account number Gather, and studio.step only reports a step once it is left,
  // so the keypad opens when the flow starts (and again on a retry).
  if (e.type === "studio.started" || (e.type === "studio.step" && /ask_account/.test(e.label ?? ""))) keypad = true;
  if (e.type === "frontdesk.answered" || e.type === "frontdesk.callback") keypad = false;
  if (!hits.length && keypad === s.keypad) return s;
  return { done: [...s.done, ...hits], keypad };
}

/** Index of the first prompt not done yet, or -1 when all are done. */
export function currentPrompt(s: PromptState): number {
  return FINALE_PROMPTS.findIndex((p) => !s.done.includes(p.id));
}

/** The town buildings an event lights. */
export function zonesFor(e: { type: string; component?: string }): ZoneId[] {
  const out: ZoneId[] = [];
  for (const c of componentsFor(e)) {
    const z = zoneFor(c);
    if (z && !out.includes(z)) out.push(z);
  }
  return out;
}

export type CaptureEvent = { t: string; type: string; component?: string; label?: string };
export type CaptureLine = { t: string; speaker: string; text: string };
export type ScheduleItem = { at: number; event?: CaptureEvent; line?: CaptureLine };

/**
 * Turns a captured session (absolute `t` timestamps) into a play schedule in ms from the first item.
 * Long quiet gaps are shortened to `maxGap` so the recording keeps moving.
 */
export function replaySchedule(events: CaptureEvent[], lines: CaptureLine[], maxGap = 2500): ScheduleItem[] {
  const items = [
    ...events.map((event) => ({ t: Date.parse(event.t), event })),
    ...lines.map((line) => ({ t: Date.parse(line.t), line })),
  ].filter((x) => Number.isFinite(x.t));
  items.sort((a, b) => a.t - b.t);
  const out: ScheduleItem[] = [];
  let at = 0;
  items.forEach((x, i) => {
    if (i > 0) at += Math.min(x.t - items[i - 1].t, maxGap);
    out.push("event" in x ? { at, event: x.event } : { at, line: x.line });
  });
  return out;
}

/**
 * One call attempt at a time. `begin` starts an attempt; `cancel` (Hang up, unmount) makes every running attempt
 * stale, so a microphone prompt that resolves late can never dial a second call.
 */
export function attemptGuard() {
  let n = 0;
  return {
    begin: () => ++n,
    cancel: () => {
      n++;
    },
    isCurrent: (id: number) => id === n,
  };
}

/** Events keep arriving after a call (Memory saves later), so polling runs this long after it ends, then stops. */
export const POLL_AFTER_CALL_MS = 120_000;
export function keepPolling(stopAt: number, now: number): boolean {
  return now <= stopAt;
}
