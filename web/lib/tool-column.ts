// The shared tool column (vendor-neutral): the 16 scheduling tools the agent calls, laid out under 6 stage headers.
// A `tool.called` event whose label starts with a tool's `tool` name lights that tool's box (see the flow hops).

export type ToolStage = "Identify" | "Understand" | "Find" | "Act" | "Follow up" | "Escalate";
/** The system of record a tool reaches through the Lakeshore service. Tools without one stay in the service. */
export type SystemId = "ehr" | "eligibility";
export type ToolDef = { id: string; tool: string; label: string; stage: ToolStage; system?: SystemId; what: string; why: string };

export const TOOLS: readonly ToolDef[] = [
  { id: "tool-verify", tool: "verify_patient", label: "Verify patient", stage: "Identify", system: "ehr", what: "Checks name and date of birth before anything else.", why: "No record is read or changed for an unverified caller." },
  { id: "tool-list", tool: "list_appointments", label: "Look up appointments", stage: "Identify", system: "ehr", what: "Lists the patient's upcoming visits.", why: "The agent works from the real schedule, not from memory." },
  { id: "tool-insurance", tool: "check_insurance", label: "Check insurance", stage: "Understand", system: "eligibility", what: "Checks the patient's coverage for the visit type.", why: "The patient hears about coverage before booking, not after." },
  { id: "tool-prefs", tool: "get_patient_preferences", label: "Patient preferences", stage: "Understand", system: "ehr", what: "Reads preferred clinic, provider and time of day.", why: "The first options offered already fit the patient." },
  { id: "tool-rules", tool: "get_visit_type_rules", label: "Visit-type rules", stage: "Understand", what: "Reads duration, lead time and prep rules for a visit type.", why: "The agent never offers a time the clinic cannot honor." },
  { id: "tool-clinic", tool: "get_clinic_info", label: "Clinic info", stage: "Understand", what: "Reads hours, address and parking for a clinic.", why: "Questions about the clinic get the clinic's own answer." },
  { id: "tool-find", tool: "find_slots", label: "Find open times", stage: "Find", system: "ehr", what: "Searches open slots by visit type, clinic and time of day.", why: "The patient hears two or three real options." },
  { id: "tool-hold", tool: "hold_slot", label: "Hold a time", stage: "Find", system: "ehr", what: "Reserves the chosen slot while the patient confirms.", why: "Nobody else can take it while the patient confirms." },
  { id: "tool-book", tool: "book", label: "Book appointment", stage: "Act", system: "ehr", what: "Books the held slot with an Idempotency-Key.", why: "A retried request can never double-book." },
  { id: "tool-reschedule", tool: "reschedule", label: "Reschedule", stage: "Act", system: "ehr", what: "Moves an existing visit to the held slot.", why: "One step frees the old time and takes the new one." },
  { id: "tool-cancel", tool: "cancel", label: "Cancel", stage: "Act", system: "ehr", what: "Cancels a visit at the patient's request.", why: "The freed time goes back on the schedule at once." },
  { id: "tool-confirm", tool: "send_confirmation", label: "Send confirmation", stage: "Follow up", what: "Texts the patient the new visit details.", why: "The patient has the time in writing." },
  { id: "tool-calendar", tool: "add_to_calendar", label: "Add to calendar", stage: "Follow up", what: "Sends a calendar invite for the visit.", why: "The visit lands where the patient already looks." },
  { id: "tool-care-team", tool: "notify_care_team", label: "Notify care team", stage: "Follow up", system: "ehr", what: "Tells the clinic team about the change.", why: "Staff see the change without a phone call." },
  { id: "tool-ehr", tool: "update_ehr", label: "Update EHR", stage: "Follow up", system: "ehr", what: "Writes the change to the record.", why: "The schedule and the chart stay in step." },
  { id: "tool-handoff", tool: "handoff", label: "Transfer to front desk", stage: "Escalate", what: "Records the reason and a one line summary, then hands the patient to staff.", why: "Staff pick up informed. Urgent symptoms always end here." },
] as const;

export const TOOL_STAGES: ToolStage[] = ["Identify", "Understand", "Find", "Act", "Follow up", "Escalate"];

/** Diagram node id for a tool name or event label (prefix match, so "handoff_to_front_desk" finds "handoff"). */
export const toolNodeFor = (label: string | undefined): string | undefined => TOOLS.find((t) => (label ?? "").startsWith(t.tool))?.id;

const BOX = { w: 214, h: 22, gap: 11, padX: 12, top: 26, bottom: 5, stageGap: 4 };

/** Zones (one per stage, its label is the stage header) and nodes of the column, top-left at (x, y). `bottom` is the y of its lower edge. */
export function toolColumn(x: number, y: number) {
  const zones: Array<{ id: string; label: string; x: number; y: number; w: number; h: number; tone: "plain" }> = [];
  const nodes: Array<{ id: string; label: string; x: number; y: number; w: number; h: number; status: "built" }> = [];
  let cy = y;
  for (const stage of TOOL_STAGES) {
    const tools = TOOLS.filter((t) => t.stage === stage);
    const h = BOX.top + tools.length * BOX.h + (tools.length - 1) * BOX.gap + BOX.bottom;
    zones.push({ id: `stage-${stage.toLowerCase().replace(" ", "-")}`, label: stage, x, y: cy, w: BOX.w + 2 * BOX.padX, h, tone: "plain" });
    tools.forEach((t, i) => nodes.push({ id: t.id, label: t.label, x: x + BOX.padX, y: cy + BOX.top + i * (BOX.h + BOX.gap), w: BOX.w, h: BOX.h, status: "built" }));
    cy += h + BOX.stageGap;
  }
  return { zones, nodes, bottom: cy - BOX.stageGap };
}

/** The nodes a tool hop carries on into, in order: the service, then the system of record when the tool has one. */
export const toolThen = (toolId: string, api: string): string[] => {
  const sys = TOOLS.find((t) => t.id === toolId)?.system;
  return sys ? [api, sys] : [api];
};

/** Sets `then` on every hop that ends at a tool box, from the tool's system of record. Other hops pass through. */
export const withToolThen = <H extends { to: string; then?: string | string[] }>(hops: H[], api: string): H[] =>
  hops.map((h) => (TOOLS.some((t) => t.id === h.to) ? { ...h, then: toolThen(h.to, api) } : h));

/** One arrow from the agent to every tool and one from every tool to the scheduling API. */
export const toolEdges = (agent: string, api: string) => TOOLS.flatMap((t) => [{ from: agent, to: t.id }, { from: t.id, to: api }]);

export const toolNotes = Object.fromEntries(TOOLS.map((t) => [t.id, { what: t.what, why: t.why }]));

/**
 * The "Systems of record (mock)" zone to the right of the Lakeshore service: the EHR and the eligibility clearinghouse,
 * stacked, zone top-left at (x, 34), `h` tall. Both are mock tables in this build.
 */
export function systemsZone(x: number, h: number, service: string) {
  const W = 210, N = 180, nodeH = 64;
  const top = 34 + (h - 48) * 0.18;
  const bottom = 34 + (h - 48) * 0.72;
  return {
    zone: { id: "systems", label: "Systems of record (mock)", short: "Systems (mock)", x, y: 0, w: W, h, tone: "phi" as const },
    nodes: [
      { id: "ehr", label: "EHR / practice mgmt", sub: "FHIR R4 · mock", x: x + (W - N) / 2, y: top, w: N, h: nodeH, status: "built" as const },
      { id: "eligibility", label: "Eligibility", sub: "X12 270/271 · mock", x: x + (W - N) / 2, y: bottom, w: N, h: nodeH, status: "built" as const },
    ],
    edges: [
      { from: service, to: "ehr", label: "FHIR", bidirectional: true },
      { from: service, to: "eligibility", label: "270/271", bidirectional: true },
    ],
    width: W,
  };
}

export const systemNotes = {
  ehr: { what: "The EHR and practice management system: patient records, schedules, appointments, the care-team inbox and visit notes. Mock tables in the demo database today.", why: "The record stays in the system the clinic already runs. Real FHIR R4 is future." },
  eligibility: { what: "The insurance eligibility clearinghouse, which answers coverage checks. A mock table in the demo database today.", why: "Coverage is checked before booking. Real X12 270/271 is future." },
};
