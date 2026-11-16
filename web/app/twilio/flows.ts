import type { Flow } from "@/lib/flows";
import { withToolThen } from "@/lib/tool-column";

/**
 * One flow per whiteboard tab, hops numbered in the order they happen. Hop n/label/from/to draw the board; `match`
 * groups replay events into hops (an event joins the first not-yet-passed hop it matches). Hops without `match`
 * are narrative only. A tool box lights (with the Lakeshore service and, from the tool-column mapping, its system of record behind it: `then`, set by withToolThen) from the `tool.called` event whose label is its tool name.
 * async = dashed, implied = lights right after the hop before it in live views.
 */
export const flows: Flow[] = [
  {
    id: "text",
    title: "Text",
    goal: "The agent reads the record, a reminder goes out, and one reply moves the visit.",
    hops: withToolThen([
      { n: "1", label: "Read record", from: "agent-llm", to: "tool-list", once: true, match: [{ type: "tool.called", label: "list_appointments" }] },
      {
        n: "2", label: "Reminder sent", from: "messaging", to: "patient",
        match: [{ type: "tool.called", label: "consent_check" }, { type: "consent." }, { type: "sms.sent", label: "SMS sent" }, { type: "sms.sent", label: "SMS reminder" }, { type: "sms.status" }],
      },
      { n: "3", label: "Patient replies", from: "patient", to: "messaging", match: [{ type: "sms.received" }] },
      { n: "4", label: "Signed webhook", from: "messaging", to: "agent-llm", style: "async", implied: true },
      { n: "5", label: "Ask Claude", from: "agent-llm", to: "model-api", implied: true, match: [{ type: "intent.classified" }] },
      { n: "6", label: "Verify", from: "agent-llm", to: "tool-verify", match: [{ type: "tool.called", label: "verify_patient" }] },
      { n: "7", label: "Insurance", from: "agent-llm", to: "tool-insurance", match: [{ type: "tool.called", label: "check_insurance" }] },
      { n: "8", label: "Preferences", from: "agent-llm", to: "tool-prefs", match: [{ type: "tool.called", label: "get_patient_preferences" }] },
      { n: "9", label: "Visit rules", from: "agent-llm", to: "tool-rules", match: [{ type: "tool.called", label: "get_visit_type_rules" }] },
      { n: "10", label: "Clinic info", from: "agent-llm", to: "tool-clinic", match: [{ type: "tool.called", label: "get_clinic_info" }] },
      { n: "11", label: "Find times", from: "agent-llm", to: "tool-find", match: [{ type: "tool.called", label: "find_slots" }] },
      { n: "12", label: "Offer times", from: "agent-llm", to: "messaging", match: [{ type: "sms.sent", label: "SMS reply" }] },
      { n: "13", label: "Hold", from: "agent-llm", to: "tool-hold", match: [{ type: "tool.called", label: "hold_slot" }, { type: "slot.held" }] },
      { n: "13a", label: "Ask to confirm", from: "agent-llm", to: "messaging", match: [{ type: "sms.sent", label: "SMS reply" }] },
      { n: "14", label: "Reschedule", from: "agent-llm", to: "tool-reschedule", match: [{ type: "tool.called", label: "reschedule" }, { type: "appointment.rescheduled" }] },
      { n: "15", label: "Book", from: "agent-llm", to: "tool-book", match: [{ type: "tool.called", label: "book" }, { type: "appointment.booked" }] },
      { n: "16", label: "Cancel", from: "agent-llm", to: "tool-cancel", match: [{ type: "tool.called", label: "cancel" }, { type: "appointment.cancelled" }] },
      { n: "17", label: "Send confirm", from: "agent-llm", to: "tool-confirm", match: [{ type: "tool.called", label: "send_confirmation" }] },
      { n: "18", label: "Calendar", from: "agent-llm", to: "tool-calendar", match: [{ type: "tool.called", label: "add_to_calendar" }] },
      { n: "19", label: "Care team", from: "agent-llm", to: "tool-care-team", match: [{ type: "tool.called", label: "notify_care_team" }] },
      { n: "20", label: "Update EHR", from: "agent-llm", to: "tool-ehr", match: [{ type: "tool.called", label: "update_ehr" }] },
      { n: "21", label: "Confirm text", from: "agent-llm", to: "messaging", match: [{ type: "sms.sent", label: "SMS reply" }] },
    ], "scheduling-api"),
  },
  {
    id: "voice",
    title: "Voice",
    goal: "A call is answered, the caller is already signed in and the record is read, then the visit moves or the call goes to staff.",
    hops: withToolThen([
      {
        n: "1", label: "Call connects", from: "patient", to: "voice-relay",
        match: [
          { type: "call.started" }, { type: "call.outbound" }, { type: "sms." }, { type: "consent." }, { type: "handoff." },
          { type: "tool.called", label: "consent_check" }, { type: "tool.called", label: "list_appointments" }, { type: "tool.called", label: "check_insurance" }, { type: "tool.called", label: "get_patient_preferences" }, { type: "tool.called", label: "get_visit_type_rules" }, { type: "tool.called", label: "get_clinic_info" }, { type: "tool.called", label: "find_slots" }, { type: "tool.called", label: "handoff" },
        ],
      },
      { n: "2", label: "Read record", from: "agent-llm", to: "tool-list", once: true, match: [{ type: "caller.identified" }, { type: "tool.called", label: "list_appointments" }] },
      { n: "3", label: "Relay to agent", from: "voice-relay", to: "agent-llm", match: [{ type: "voice.turn" }] },
      { n: "4", label: "Ask Claude", from: "agent-llm", to: "model-api" },
      { n: "5", label: "Insurance", from: "agent-llm", to: "tool-insurance", match: [{ type: "tool.called", label: "check_insurance" }] },
      { n: "6", label: "Preferences", from: "agent-llm", to: "tool-prefs", match: [{ type: "tool.called", label: "get_patient_preferences" }] },
      { n: "7", label: "Visit rules", from: "agent-llm", to: "tool-rules", match: [{ type: "tool.called", label: "get_visit_type_rules" }] },
      { n: "8", label: "Clinic info", from: "agent-llm", to: "tool-clinic", match: [{ type: "tool.called", label: "get_clinic_info" }] },
      { n: "9", label: "Find times", from: "agent-llm", to: "tool-find", match: [{ type: "tool.called", label: "find_slots" }] },
      { n: "10", label: "Hold", from: "agent-llm", to: "tool-hold", match: [{ type: "tool.called", label: "hold_slot" }, { type: "slot.held" }] },
      { n: "11", label: "Reschedule", from: "agent-llm", to: "tool-reschedule", match: [{ type: "tool.called", label: "reschedule" }, { type: "appointment.rescheduled" }] },
      { n: "12", label: "Book", from: "agent-llm", to: "tool-book", match: [{ type: "tool.called", label: "book" }, { type: "appointment.booked" }] },
      { n: "13", label: "Cancel", from: "agent-llm", to: "tool-cancel", match: [{ type: "tool.called", label: "cancel" }, { type: "appointment.cancelled" }] },
      { n: "14", label: "Send confirm", from: "agent-llm", to: "tool-confirm", match: [{ type: "tool.called", label: "send_confirmation" }] },
      { n: "15", label: "Calendar", from: "agent-llm", to: "tool-calendar", match: [{ type: "tool.called", label: "add_to_calendar" }] },
      { n: "16", label: "Care team", from: "agent-llm", to: "tool-care-team", match: [{ type: "tool.called", label: "notify_care_team" }] },
      { n: "17", label: "Update EHR", from: "agent-llm", to: "tool-ehr", match: [{ type: "tool.called", label: "update_ehr" }] },
      { n: "18", label: "Spoken reply", from: "agent-llm", to: "voice-relay" },
      { n: "19", label: "Transfer", from: "agent-llm", to: "tool-handoff", match: [{ type: "tool.called", label: "handoff" }, { type: "handoff." }] },
      { n: "20", label: "Dial staff", from: "voice-relay", to: "front-desk" },
    ], "scheduling-api"),
  },
];

export const scenarioFlow: Record<string, string> = {
  "sms-reschedule": "text",
  "call-me-continuity": "voice",
};
