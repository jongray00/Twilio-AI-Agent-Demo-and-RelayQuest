// A schedule built from live events alone (the display-safe feed carries no slot ids): one row per visit time that changed.
import type { OpsEvent } from "./ops";

import type { ScheduleData, ScheduleRow, SlotStatus } from "./replay";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** "Thursday, November 12 at 2:40 PM with ..." -> "Thu Nov 12, 2:40 PM". */
const whenOf = (d: string) => {
  const m = d.match(/^(\w{3})\w*,\s+(\w{3})\w*\s+(\d+)\s+at\s+(\d{1,2}:\d{2}\s?[AP]M)/);
  return m ? `${m[1]} ${m[2]} ${m[3]}, ${m[4]}` : d;
};
const providerOf = (display: string) => display.match(/with (.+?)(?: at Lakeshore|$)/)?.[1] ?? "";

export type LiveSchedule = { schedule: ScheduleData; status: Map<string, SlotStatus>; labels: Map<string, string>; touched: Set<string> };

export function scheduleFromEvents(events: OpsEvent[]): LiveSchedule {
  const rows = new Map<string, ScheduleRow>();
  const status = new Map<string, SlotStatus>();
  const labels = new Map<string, string>();
  let touched: string[] = [];
  const set = (display: string | undefined, s: SlotStatus, label: string) => {
    if (!display) return [];
    if (!rows.has(display)) rows.set(display, { slot_id: display, time: whenOf(display), provider: providerOf(display), status: "open" });
    status.set(display, s);
    labels.set(display, label);
    return [display];
  };
  for (const e of events) {
    const who = str(e.payload.patient_label) ?? "Booked";
    const d = str(e.payload.display);
    switch (e.type) {
      case "slot.held": touched = set(d, "held", "On hold"); break;
      case "tool.result":
        if (e.payload.tool === "hold_slot" && e.payload.ok === true) touched = set(d, "held", "On hold");
        break;
      case "appointment.booked": touched = set(d, "booked", who); break;
      case "appointment.cancelled": touched = set(d ?? str(e.payload.old_display), "open", "Open"); break;
      case "appointment.rescheduled": touched = [...set(str(e.payload.old_display), "open", "Open"), ...set(d, "booked", who)]; break;
      case "waitlist.offered": touched = set(d, "offered", "Offered to waitlist"); break;
      case "waitlist.claimed": touched = set(d, "booked", who); break;
    }
  }
  return { schedule: { rows: [...rows.values()] }, status, labels, touched: new Set(touched) };
}
