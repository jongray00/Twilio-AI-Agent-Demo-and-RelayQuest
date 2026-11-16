// Lens framework types (vendor-neutral). A lens is a thin layer on the whiteboard's own boxes and arrows:
// one short tag per arrow, one small badge per box, and a click-open card for the detail. Content lives per route.
import type { DiagramNode } from "@/components/diagram/types";
import { TOOLS } from "@/lib/tool-column";

export type LensId = "flow" | "interfaces" | "security";
export type LensView = Exclude<LensId, "flow">;
export const LENS_LABEL: Record<LensId, string> = { flow: "Flow", interfaces: "Interfaces", security: "Security" };

/** One line of a card. `future` marks something that is not built yet. */
export type CardRow = { k: string; v: string; future?: boolean };
export type LensCard = { kicker: string; title: string; rows: CardRow[]; future?: boolean };

/** An arrow of the lens layer. `tag` is the one short label per lens; `card` opens on click. */
export type LensArrow = {
  id: string;
  from: string;
  to: string;
  bidirectional?: boolean;
  async?: boolean;
  /** Not built: drawn faint and dashed, Interfaces lens only. */
  future?: boolean;
  /** Lenses the arrow shows in (default both). */
  views?: LensView[];
  tag: Partial<Record<LensView, string>>;
  /** Draw a lock on the arrow in the Security lens (a signed or secret-protected call). */
  lock?: boolean;
  card: Partial<Record<LensView, LensCard>>;
  /** Further faint arrows that share this arrow's card (the tool arrows). */
  also?: Array<{ from: string; to: string }>;
  /** Sideways bow of the arrow, svg units. */
  bulge?: number;
};

export type BadgePlace = "bottom-right" | "top-right" | "above-right";
/** One small badge on a zone or box (`target` is a zone id, node id or `tool-column`). */
export type LensBadge = { id: string; target: string; text: string; place: BadgePlace; views: LensView[]; card: LensCard };

export type LensConfig = {
  /** Boxes that exist only in the lens (the staff dashboard), drawn faint. */
  extraNodes: DiagramNode[];
  arrows: LensArrow[];
  badges: LensBadge[];
  /** Tool interface cards keyed by tool box id (Interfaces lens). */
  tools: Record<string, LensCard>;
  /** Box ids each discovery goal lights up, keyed by goal id. */
  serves: Record<string, string[]>;
};

/** Core tool output fields (backend/app/services, the same for every route); `write` = needs an Idempotency-Key. */
const TOOL_OUT: Record<string, { out: string; write?: boolean }> = {
  "tool-verify": { out: "verified, patient_id, first_name. Never the date of birth or phone." },
  "tool-list": { out: "count, appointments (appointment_id, status, visit_type, slot_id, start, display)" },
  "tool-insurance": { out: "plan_name, status, copay_usd, message" },
  "tool-prefs": { out: "preferred_provider, preferred_clinic, preferred_part_of_day, preferred_contact_channel" },
  "tool-rules": { out: "specialty, duration_minutes, eligible_providers, prep_notes" },
  "tool-clinic": { out: "clinic, hours, address, parking" },
  "tool-find": { out: "count, up to 3 slots (slot_id, start, provider, clinic, display)" },
  "tool-hold": { out: "held, slot_id, expires_at, hold_seconds, display", write: true },
  "tool-book": { out: "booked, appointment_id, status, display, message", write: true },
  "tool-reschedule": { out: "rescheduled, appointment_id, previous_appointment_id, display, message", write: true },
  "tool-cancel": { out: "cancelled, appointment_id, display, message", write: true },
  "tool-confirm": { out: "channel, status (recorded, never really sent), display. 403 consent_not_granted without consent.", write: true },
  "tool-calendar": { out: "calendar_link (an .ics file), display" },
  "tool-care-team": { out: "notified, team, message", write: true },
  "tool-ehr": { out: "synced, ehr_ref. Writes a mock record in this demo.", write: true },
  "tool-handoff": { out: "handoff_id, message", write: true },
};

/** Tool cards: `inputs` is what the route's AI sends (per route), the output is the core tool's response. */
export function toolCards(inputs: Record<string, string>): Record<string, LensCard> {
  return Object.fromEntries(
    TOOLS.map((t) => {
      const o = TOOL_OUT[t.id];
      return [
        t.id,
        {
          kicker: `Tool, ${t.stage}`,
          title: t.label,
          rows: [
            { k: "In", v: inputs[t.id] },
            { k: "Out", v: o.out },
            { k: "Call", v: o.write ? "Write: Idempotency-Key, audit row" : "Read: audit row" },
          ],
        } satisfies LensCard,
      ];
    }),
  );
}

/** One faint arrow pair per tool: agent to tool, and tool to the Lakeshore service. */
export const toolArrowPairs = (agent: string, api: string) => TOOLS.flatMap((t) => [{ from: agent, to: t.id }, { from: t.id, to: api }]);

/** The one-line caption shown where a flow's goal line sits. */
export const LENS_CAPTION: Record<LensView, string> = {
  interfaces: "How each piece connects. Click a tag, a tool or a box.",
  security: "Where patient data goes and what guards it. Click a tag or badge.",
};
