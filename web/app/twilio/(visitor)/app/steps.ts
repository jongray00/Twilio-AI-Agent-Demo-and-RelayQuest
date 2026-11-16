import type { TourStep } from "../../../../components/tour/tour";

// The health app guide: three short steps, none of them blocking. Each one moves on by itself when the visitor
// does the thing it points at, and the page shows step 2 and 3 only when they are relevant (see HealthApp):
// "diagram" after Ava's first reply, "voice" after a booking or a handoff. Page-derived event names:
// "visitor.sent" (a message was sent from the chat) and "mode.voice" (the Voice tab was opened).

/** True when Ava's latest message asks the visitor to confirm a change. */
export function asksToConfirm(lastAva: string): boolean {
  return /\b(reply yes|say yes|go ahead|should i (move|change|book))\b/i.test(lastAva);
}

export const STEPS: TourStep[] = [
  {
    id: "first",
    target: "suggest",
    title: "Tap a suggestion",
    body: "Tap a suggestion, or type, to talk to Ava as a synthetic patient.",
    advance: { event: ["visitor.sent"] },
    placement: "above", // inside the chat card, over the empty log: never over a suggestion
  },
  {
    id: "diagram",
    target: "flow-head",
    title: "Watch it light up",
    body: "Each turn lights the arrows it used, with measured times.",
    advance: { event: ["visitor.sent"], click: true },
    optional: true,
    placement: "below", // under the panel header, over the empty band above the diagram: never over the chat, its suggestions or the boxes
  },
  {
    id: "voice",
    target: "convo-head",
    title: "Try it by voice",
    body: "Switch to Voice to talk to Ava from your browser. On a handoff, a Studio flow asks for your account number on the keypad.",
    advance: { event: ["mode.voice", "voice.turn"] },
    optional: true,
    placement: "right", // beside the chat card's header with the Voice switch, never over a suggestion
  },
];

/** Whether the current step should show now. A step that is not relevant yet waits, without blocking anything. */
export function stepVisible(id: string | null, o: { avaReplies: number; waiting: boolean; confirmed: boolean; handoff: boolean; mode: "chat" | "voice"; voiceOk?: boolean }): boolean {
  if (id === "first") return o.mode === "chat";
  if (id === "diagram") return o.avaReplies >= 2 && !o.waiting;
  if (id === "voice") return (o.confirmed || o.handoff) && o.mode === "chat" && !o.waiting && o.voiceOk !== false;
  return false;
}
