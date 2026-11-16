// Maps a backend event to the visitor-page components it lights up, and each component to its zone.
// Pure and deterministic (vendor-neutral): the type decides first, the `component` field is only a fallback.

export type ComponentId =
  | "relay" | "agent" | "model" | "tools" | "verify" | "handoff"
  | "studio" | "function" | "records" | "memory" | "conversations";
// RelayQuest town zones. Verify has no zone: its component lights only on the health app diagram.
export type ZoneId = "relay" | "agent" | "desk" | "library";

const BY_TYPE: Record<string, ComponentId[]> = {
  "voice.turn": ["relay", "agent"],
  "voice.interrupt": ["relay"],
  "call.started": ["relay"],
  "call.ended": ["relay"],
  "call.limited": ["relay"],
  "caller.identified": ["relay"],
  "llm.first_token": ["model"],
  "tool.called": ["tools"],
  "tool.result": ["tools"],
  "slot.held": ["tools"],
  "appointment.booked": ["tools"],
  "appointment.rescheduled": ["tools"],
  "appointment.cancelled": ["tools"],
  "booking.confirmed": ["tools"],
  "verify.simulated": ["verify"],
  "verify.sent": ["verify"],
  "verify.checked": ["verify"],
  "handoff.requested": ["handoff"],
  "studio.started": ["studio"],
  "studio.step": ["studio"],
  "studio.ended": ["studio"],
  "frontdesk.answered": ["studio"],
  "frontdesk.callback": ["studio"],
  "crm.lookup": ["function", "records"],
  "memory.recalled": ["memory"],
  "memory.saved": ["memory"],
  "chat.message": ["conversations"],
};

const BY_COMPONENT: Record<string, ComponentId[]> = {
  verify: ["verify"],
  handoff: ["handoff"],
  studio: ["studio"],
  crm: ["function", "records"],
  memory: ["memory"],
  conversations: ["conversations"],
  "agent-llm": ["model"],
};

export function componentsFor(e: { type: string; component?: string }): ComponentId[] {
  const hit = BY_TYPE[e.type] ?? (e.component ? BY_COMPONENT[e.component] : undefined);
  return hit ? [...hit] : [];
}

const ZONES: Partial<Record<ComponentId, ZoneId>> = {
  relay: "relay", agent: "agent", model: "agent", tools: "agent",
  handoff: "desk", studio: "desk", function: "desk", records: "desk",
  memory: "library", conversations: "library",
};

export function zoneFor(c: ComponentId): ZoneId | null {
  return ZONES[c] ?? null;
}
