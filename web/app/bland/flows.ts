import type { Flow } from "@/lib/flows";
import { withToolThen } from "@/lib/tool-column";

/**
 * One flow per whiteboard tab, hops numbered in the order they happen. Hop n/label/from/to draw the board; `match`
 * groups replay events into hops (an event joins the first not-yet-passed hop it matches). Hops without `match`
 * are narrative only. A tool box lights (with the Lakeshore service and, from the tool-column mapping, its system of record behind it: `then`, set by withToolThen) from the `tool.called` event whose label is its tool name.
 * async = dashed.
 */
export const flows: Flow[] = [
  {
    id: "inbound",
    title: "Inbound",
    goal: "Signed-in caller, record read first, then book. Safety nodes hand off to a person.",
    hops: withToolThen([
      { n: "1", label: "Call connects", from: "patient", to: "bland-number", match: [{ type: "call.started" }] },
      { n: "2", label: "Read record", from: "llm-pathways", to: "tool-list", once: true, match: [{ type: "tool.called", label: "list_appointments" }] },
      { n: "3", label: "Pathway starts", from: "bland-number", to: "llm-pathways", match: [{ type: "pathway.node", label: "Greet" }] },
      { n: "4", label: "Insurance", from: "llm-pathways", to: "tool-insurance", match: [{ type: "tool.requested", label: "Bland requested check_insurance" }, { type: "tool.called", label: "check_insurance" }] },
      { n: "5", label: "Preferences", from: "llm-pathways", to: "tool-prefs", match: [{ type: "tool.requested", label: "Bland requested get_patient_preferences" }, { type: "tool.called", label: "get_patient_preferences" }] },
      { n: "6", label: "Visit rules", from: "llm-pathways", to: "tool-rules", match: [{ type: "tool.requested", label: "Bland requested get_visit_type_rules" }, { type: "tool.called", label: "get_visit_type_rules" }] },
      { n: "7", label: "Clinic info", from: "llm-pathways", to: "tool-clinic", match: [{ type: "tool.requested", label: "Bland requested get_clinic_info" }, { type: "tool.called", label: "get_clinic_info" }] },
      { n: "8", label: "Find times", from: "llm-pathways", to: "tool-find", match: [{ type: "pathway.node", label: "Book: details" }, { type: "tool.requested", label: "Bland requested find_slots" }, { type: "tool.called", label: "find_slots" }] },
      { n: "9", label: "Hold", from: "llm-pathways", to: "tool-hold", match: [{ type: "pathway.node", label: "Book: hold" }, { type: "tool.requested", label: "Bland requested hold_slot" }, { type: "tool.called", label: "hold_slot" }, { type: "slot.held" }] },
      { n: "10", label: "Reschedule", from: "llm-pathways", to: "tool-reschedule", match: [{ type: "pathway.node", label: "Reschedule" }, { type: "tool.requested", label: "Bland requested reschedule" }, { type: "tool.called", label: "reschedule" }, { type: "appointment.rescheduled" }] },
      { n: "11", label: "Book", from: "llm-pathways", to: "tool-book", match: [{ type: "pathway.node", label: "Book: confirm" }, { type: "tool.requested", label: "Bland requested book" }, { type: "tool.called", label: "book" }, { type: "appointment.booked" }] },
      { n: "12", label: "Cancel", from: "llm-pathways", to: "tool-cancel", match: [{ type: "tool.requested", label: "Bland requested cancel" }, { type: "tool.called", label: "cancel" }, { type: "appointment.cancelled" }] },
      { n: "13", label: "Send confirm", from: "llm-pathways", to: "tool-confirm", match: [{ type: "tool.requested", label: "Bland requested send_confirmation" }, { type: "tool.called", label: "send_confirmation" }] },
      { n: "14", label: "Calendar", from: "llm-pathways", to: "tool-calendar", match: [{ type: "tool.requested", label: "Bland requested add_to_calendar" }, { type: "tool.called", label: "add_to_calendar" }] },
      { n: "15", label: "Care team", from: "llm-pathways", to: "tool-care-team", match: [{ type: "tool.requested", label: "Bland requested notify_care_team" }, { type: "tool.called", label: "notify_care_team" }] },
      { n: "16", label: "Update EHR", from: "llm-pathways", to: "tool-ehr", match: [{ type: "tool.requested", label: "Bland requested update_ehr" }, { type: "tool.called", label: "update_ehr" }] },
      { n: "17", label: "Spoken reply", from: "llm-pathways", to: "bland-number", match: [{ type: "pathway.node", label: "Wrap-up" }] },
      { n: "18", label: "Transfer", from: "llm-pathways", to: "tool-handoff", match: [{ type: "pathway.node", label: "Urgent symptoms" }, { type: "tool.requested", label: "Bland requested handoff" }, { type: "tool.called", label: "handoff" }, { type: "handoff.requested" }] },
      { n: "19", label: "Dial staff", from: "tool-handoff", to: "front-desk", match: [{ type: "pathway.node", label: "Transfer" }, { type: "call.transferred" }] },
      { n: "20", label: "Call ends", from: "llm-pathways", to: "post-call", style: "async", match: [{ type: "audit.written", label: "post_call" }, { type: "call.completed" }] },
    ], "scheduling-api"),
  },
];

export const scenarioFlow: Record<string, string> = {
  "inbound-booking": "inbound",
  "urgent-escalation": "inbound",
};
