// The front desk phase of a visitor's call, from the visitor's own events. Pure, so it is tested in node
// (scripts/test-health-app.mjs).

/**
 * The front desk part of a voice call. "gather": the Studio flow is asking for the account number (keypad shown);
 * "speaking": the number is in and the front desk is reading the summary. Studio reports a step when it is left, so
 * "Trigger -> ask_account" means the Gather is running and "ask_account -> ..." means it is done.
 */
export type DeskPhase = "none" | "gather" | "speaking";

export function deskPhase(s: DeskPhase, e: { type: string; label?: string }): DeskPhase {
  if (e.type === "studio.started") return s === "speaking" ? s : "gather";
  if (e.type === "studio.step") {
    const [from = "", to = ""] = (e.label ?? "").split("->").map((x) => x.trim());
    if (to === "ask_account") return "gather";
    if (from === "ask_account") return "speaking";
    return s;
  }
  if (e.type === "crm.lookup" || e.type === "frontdesk.answered" || e.type === "frontdesk.callback") return "speaking";
  return s;
}
