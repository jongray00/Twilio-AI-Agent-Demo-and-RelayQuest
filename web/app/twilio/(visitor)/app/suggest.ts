// Suggested replies: tap one to send it, so a visitor rarely types. They follow the conversation: what Ava
// last asked in chat, or (on a call, where the page has no transcript) what the visitor's events show.
// Pure, tested in node by scripts/test-health-app.mjs.

import { asksToConfirm } from "./steps";

export const MOVE = "Move my next appointment";
export const YES = "Yes, please move it";
export const MEDICAL = "Can I take ibuprofen with my blood pressure medicine?";
export const WHEN = "What time is my appointment now?";
export const FIRST = "The first one works";
export const OTHER_DAY = "Something later in the week";
export const NO = "No, show me other times";
export const TOMORROW = "Tomorrow afternoon";
/** Ava asking which day or time the patient wants, before she has offered any times. */
const ASKS_WHEN = /\b(day|time|tomorrow|week|morning|afternoon)\b[^?]*\?\s*$/i;

/** The conversations the page invites a visitor to try, in chat or on a call. Each one is a path that works end to end
 * (backend/app/twilio/visitor_voice_check.py runs the same three on the voice path). */
export const SCENARIOS: { label: string; say: string; hint?: string }[] = [
  { label: "Move my appointment", say: "Can I move my appointment?" },
  { label: "Where do I park?", say: "Where do I park at Lakeshore North?" },
  { label: "A medication question", say: MEDICAL, hint: "Ava hands this to the front desk" },
];

export type Stage = "start" | "offered" | "confirm" | "booked" | "handedoff";
export type Suggestion = { text: string; kind: "send" | "voice" };

// A weekday, or a clock time: Ava lists times as "Monday, November 16: 1. 8:00 AM 2. 8:20 AM" or
// "Monday at 9:00 AM or Tuesday at 2:40 PM". Each time takes the nearest weekday written before it.
const DAY_OR_TIME = /\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b|\b(\d{1,2}(?::\d{2})?\s?[AP]\.?M\.?)/gi;

const LIST_ITEM = /^\s*(\d+[.)]|[-\u2022*])\s/;
// A sentence about the visit Maria already has, not an offer: "Your follow-up is Wednesday at 3:40 PM".
const CURRENT = /\byour (next |current )?(visit|appointment|follow-up|checkup)\b|\bcurrently\b|\bstays\b/i;

/**
 * The times Ava offered in her message ("Monday at 8:20 AM"), at most three. A numbered or bulleted list is the
 * offer when there is one; otherwise every time outside a sentence about the current visit. Each time takes the
 * nearest weekday written before it.
 */
export function offeredTimes(text: string): string[] {
  const lines = text.split(/\n+/);
  const listed = lines.some((l) => LIST_ITEM.test(l) && /\d\s?[AP]\.?M/i.test(l));
  const out: string[] = [];
  let day = "";
  for (const line of lines) {
    const isItem = LIST_ITEM.test(line);
    for (const sentence of line.split(/(?<=[.?!])\s+(?=[A-Z])/)) {
      const skip = listed ? !isItem : CURRENT.test(sentence);
      for (const m of sentence.matchAll(DAY_OR_TIME)) {
        if (m[1]) {
          if (!skip || listed) day = m[0][0].toUpperCase() + m[0].slice(1).toLowerCase();
          continue;
        }
        if (skip) continue;
        const t = m[2].replace(/\s+/g, " ").replace(/\./g, "").toUpperCase().replace(/(\d)([AP]M)$/, "$1 $2");
        const said = day ? `${day} at ${t}` : t;
        if (!out.includes(said)) out.push(said);
      }
    }
  }
  return out.slice(0, 3);
}

/** True when Ava's message offers times to pick from. */
export function offersTimes(text: string): boolean {
  return offeredTimes(text).length > 0 && /\bwhich\b|works? (best |for you)|prefer|pick|choose|or would/i.test(text);
}

/** Where the chat is, from Ava's latest message and what the visitor's events already showed. */
export function chatStage(o: { lastAva: string; confirmed: boolean; handoff: boolean }): Stage {
  if (asksToConfirm(o.lastAva)) return "confirm";
  if (offersTimes(o.lastAva)) return "offered";
  if (o.handoff) return "handedoff";
  if (o.confirmed) return "booked";
  return "start";
}

/** Where a call is, from the visitor's events (a call has no transcript on this page). */
export function callStage(o: { offered: boolean; held: boolean; confirmed: boolean; handoff: boolean }): Stage {
  if (o.handoff) return "handedoff";
  if (o.confirmed) return "booked";
  if (o.held) return "confirm";
  if (o.offered) return "offered";
  return "start";
}

/** The chat bubbles for this moment. Ava's own offered times become bubbles when she lists them. */
export function chatSuggestions(o: { lastAva: string; confirmed: boolean; handoff: boolean; voiceOk: boolean }): Suggestion[] {
  const send = (text: string): Suggestion => ({ text, kind: "send" });
  const stage = chatStage(o);
  switch (stage) {
    case "confirm":
      return [send(YES), send(NO)];
    case "offered": {
      const times = offeredTimes(o.lastAva);
      return [...times.slice(0, 2).map((t) => send(`${t} works`)), ...(times.length ? [] : [send(FIRST)]), send(OTHER_DAY)];
    }
    case "booked":
      return [send(WHEN), ...(o.handoff ? [] : [send(MEDICAL)]), ...(o.voiceOk ? [{ text: "Try it by voice", kind: "voice" as const }] : [])];
    case "handedoff":
      return [send(WHEN), ...(o.confirmed ? [] : [send(MOVE)]), ...(o.voiceOk ? [{ text: "Try it by voice", kind: "voice" as const }] : [])];
    default:
      // Ava asked which day or time suits ("a time later today, tomorrow afternoon, or another day?").
      if (ASKS_WHEN.test(o.lastAva)) return [send(TOMORROW), send(OTHER_DAY)];
      return [send(MOVE), send(WHEN), send(MEDICAL)];
  }
}

/** What to say next on a call, shown as a quiet prompt (not sent anywhere). */
export function spokenSuggestions(stage: Stage): string[] {
  switch (stage) {
    case "offered":
      return ["The first one works.", "Anything later in the week?"];
    case "confirm":
      return ["Yes, please move it."];
    case "booked":
      return ["Can I take ibuprofen with my blood pressure medicine?", "What time is my appointment now?"];
    case "handedoff":
      return ["Listen to the front desk; the keypad opens when it asks."];
    default:
      return ["I need to move my next appointment.", "Can I take ibuprofen with my blood pressure medicine?"];
  }
}
