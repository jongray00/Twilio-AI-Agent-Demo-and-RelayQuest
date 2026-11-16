import type { LensConfig } from "@/lib/lenses";
import { toolArrowPairs, toolCards } from "@/lib/lenses";
import { toolColumn } from "@/lib/tool-column";

// Lens content for the Bland route. Every claim matches backend/app/bland/** (tools_spec.json, tools.py, webhook.py, pathway_def.py)
// and the core tool services; anything not built is marked future. Short on purpose: one tag per arrow, one badge per box.

const H = toolColumn(790, 34).bottom + 14; // same zone height as diagram-config.ts

/** What a Bland webhook node sends each tool (backend/app/bland/tools_spec.json). Every body also carries call_id, the conversation id. */
const inputs: Record<string, string> = {
  "tool-verify": "call_id, name, dob (YYYY-MM-DD)",
  "tool-list": "call_id, patient_id",
  "tool-insurance": "call_id, patient_id; optional visit_type",
  "tool-prefs": "call_id, patient_id",
  "tool-rules": "call_id, visit_type",
  "tool-clinic": "call_id, clinic",
  "tool-find": "call_id, visit_type; optional clinic, provider, after, before, part_of_day",
  "tool-hold": "call_id, slot_id",
  "tool-book": "call_id, patient_id, slot_id, visit_type",
  "tool-reschedule": "call_id, appointment_id, new_slot_id",
  "tool-cancel": "call_id, appointment_id; optional reason",
  "tool-confirm": "call_id, appointment_id; optional channel (sms or voice)",
  "tool-calendar": "call_id, appointment_id",
  "tool-care-team": "call_id, appointment_id, note (short, no medical detail)",
  "tool-ehr": "call_id, appointment_id",
  "tool-handoff": "call_id, reason, summary (one line)",
};

export const blandLens: LensConfig = {
  extraNodes: [
    { id: "staff-dashboard", label: "Staff dashboard", sub: "Operations page", x: 930, y: H + 84, w: 190, h: 56, status: "built" },
  ],
  arrows: [
    {
      id: "call", from: "patient", to: "bland-number", bidirectional: true,
      tag: { interfaces: "PSTN voice", security: "PHI" },
      card: {
        interfaces: { kicker: "Arrow", title: "Patient and Bland number", rows: [
          { k: "Protocol", v: "A phone call to the Bland inbound number." },
          { k: "Direction", v: "Both ways, live audio." },
          { k: "Auth", v: "None needed from the caller: the app has already signed them in and records that on the server before the chat starts. Record tools wait for that." },
          { k: "Payload", v: "Speech in, speech out." },
          { k: "Owner", v: "Bland." },
        ] },
        security: { kicker: "Arrow, PHI", title: "Patient and Bland number", rows: [
          { k: "Encryption", v: "Phone network audio." },
          { k: "Consent", v: "Inbound calls are patient initiated. Outbound contact needs a consent check first." },
          { k: "Retention", v: "Call recording and transcript retention are a production decision.", future: true },
          { k: "Secrets", v: "The Bland API key lives in the server environment." },
        ] },
      },
    },
    {
      id: "voice", from: "bland-number", to: "llm-pathways", bidirectional: true,
      tag: { interfaces: "inside Bland", security: "PHI" },
      card: {
        interfaces: { kicker: "Arrow", title: "Voice to pathway", rows: [
          { k: "What", v: "Both run on Bland: speech to text, the pathway, text to speech." },
          { k: "Pathway", v: "Three loose stages (Greet, Help, Wrap-up) plus End call and Transfer nodes." },
          { k: "Owner", v: "Bland." },
        ] },
        security: { kicker: "Arrow, PHI", title: "Voice to pathway", rows: [
          { k: "Encryption", v: "Inside Bland's platform, covered by the BAA with Bland." },
          { k: "Consent", v: "The caller is on a call they started." },
          { k: "Retention", v: "Set by the Bland account and BAA.", future: true },
          { k: "Secrets", v: "None on this leg." },
        ] },
      },
    },
    {
      id: "callend", from: "llm-pathways", to: "post-call", async: true, lock: true,
      tag: { interfaces: "webhook · signed", security: "PHI · signed" },
      card: {
        interfaces: { kicker: "Arrow", title: "Post-call webhook", rows: [
          { k: "Protocol", v: "HTTPS POST, JSON, to /bland/webhook/post-call when the call ends." },
          { k: "Direction", v: "Bland to Lakeshore, asynchronous." },
          { k: "Auth", v: "X-Webhook-Signature (HMAC-SHA256 of the body), or the shared secret as a token. Anything else gets 401." },
          { k: "Payload", v: "Call details and transcript. Lakeshore classifies the outcome from its own events first." },
          { k: "Owner", v: "Lakeshore." },
        ] },
        security: { kicker: "Arrow, PHI, signed", title: "Post-call webhook", rows: [
          { k: "Encryption", v: "HTTPS." },
          { k: "Consent", v: "Nothing is sent to the patient from this leg." },
          { k: "Retention", v: "Summaries are kept as events in the demo database. Production retention is undecided.", future: true },
          { k: "Secrets", v: "The webhook secret and tool secret live in the server environment." },
        ] },
      },
    },
    {
      id: "tools", from: "llm-pathways", to: "tool-find", lock: true, also: toolArrowPairs("llm-pathways", "scheduling-api").filter((p) => !(p.from === "llm-pathways" && p.to === "tool-find")),
      tag: { interfaces: "webhook · secret", security: "PHI · secret" },
      card: {
        interfaces: { kicker: "Arrows", title: "Pathway to tools to Lakeshore service", rows: [
          { k: "Protocol", v: "Bland webhook nodes: HTTPS POST, JSON, to /bland/tools/<name>." },
          { k: "Direction", v: "Pathway to Lakeshore and back, synchronous." },
          { k: "Auth", v: "X-Tool-Secret header, compared in constant time. Wrong secret gets 401." },
          { k: "Payload", v: "call_id (the conversation id) plus the tool fields. Click a tool box for In and Out." },
          { k: "Timeouts", v: "10 s per tool call. Business failures return HTTP 200 with success false, because Bland drops the body of a failed call." },
          { k: "Retries", v: "Writes use an idempotency key built from call_id, tool and arguments. Record tools are denied unless the app has marked that patient as signed in for the same chat." },
          { k: "Owner", v: "Lakeshore." },
        ] },
        security: { kicker: "Arrows, PHI, secret", title: "Pathway to tools to Lakeshore service", rows: [
          { k: "Encryption", v: "HTTPS." },
          { k: "Consent", v: "send_confirmation answers 403 consent_not_granted without consent. Outbound contact checks consent first." },
          { k: "Retention", v: "Audit rows and events stay in the demo database. Production retention is undecided.", future: true },
          { k: "Secrets", v: "The tool secret sits in Bland's secret store and is sent as X-Tool-Secret. dob and phone are masked as *** in events." },
        ] },
      },
    },
    {
      id: "dial", from: "tool-handoff", to: "front-desk",
      tag: { interfaces: "PSTN transfer", security: "PHI" },
      card: {
        interfaces: { kicker: "Arrow", title: "Transfer to front desk", rows: [
          { k: "Protocol", v: "A Bland Transfer Call node dials the front desk number from server configuration." },
          { k: "Direction", v: "One way, live call." },
          { k: "Timeouts", v: "With no desk number set, the agent promises a callback once and ends the call." },
          { k: "Payload", v: "The call. The handoff tool records a reason and a one line summary first." },
          { k: "Owner", v: "Bland and the clinic." },
        ] },
        security: { kicker: "Arrow, PHI", title: "Transfer to front desk", rows: [
          { k: "Encryption", v: "Phone network audio." },
          { k: "Consent", v: "The patient asked for a person, or the case is urgent. Urgent symptoms always end here." },
          { k: "Retention", v: "The handoff reason and summary are kept as an event. Anything beyond that is a production decision.", future: true },
          { k: "Secrets", v: "The desk number comes from server configuration." },
        ] },
      },
    },
    {
      id: "ehr", from: "scheduling-api", to: "ehr", bidirectional: true,
      tag: { interfaces: "FHIR R4 · mock today", security: "PHI" },
      card: {
        interfaces: { kicker: "Arrow", title: "Lakeshore service and EHR", rows: [
          { k: "Today", v: "The EHR is mock SQLite tables in the demo database: patients, schedules, appointments, the care-team inbox and visit notes. The service reads and writes them directly." },
          { k: "Protocol", v: "FHIR R4 REST against the customer's EHR or practice management system.", future: true },
          { k: "Direction", v: "Both ways. Reads for the record lookup and open times; writes for hold, book, reschedule, cancel and notes.", future: true },
          { k: "Auth", v: "To be agreed with whoever owns the EHR.", future: true },
        ] },
        security: { kicker: "Arrow, PHI", title: "Lakeshore service and EHR", rows: [
          { k: "Today", v: "Synthetic patients in the demo database. Nothing leaves it." },
          { k: "Encryption", v: "In transit and at rest to be set with the EHR owner.", future: true },
          { k: "Consent", v: "Consent is checked in the Lakeshore service, before any outbound touch." },
          { k: "Retention", v: "Set by the EHR owner.", future: true },
        ] },
      },
    },
    {
      id: "eligibility", from: "scheduling-api", to: "eligibility", bidirectional: true,
      tag: { interfaces: "X12 270/271 · mock today", security: "PHI" },
      card: {
        interfaces: { kicker: "Arrow", title: "Lakeshore service and eligibility", rows: [
          { k: "Today", v: "Coverage comes from a mock table in the demo database. check_insurance reads it." },
          { k: "Protocol", v: "X12 270 request and 271 response through an insurance eligibility clearinghouse.", future: true },
          { k: "Direction", v: "Request out, response back, synchronous.", future: true },
          { k: "Auth", v: "To be agreed with the clearinghouse.", future: true },
        ] },
        security: { kicker: "Arrow, PHI", title: "Lakeshore service and eligibility", rows: [
          { k: "Today", v: "Synthetic coverage rows in the demo database. Nothing leaves it." },
          { k: "Encryption", v: "To be set with the clearinghouse.", future: true },
          { k: "Retention", v: "Set by the clearinghouse agreement.", future: true },
        ] },
      },
    },
    {
      id: "ops", from: "scheduling-api", to: "staff-dashboard", views: ["interfaces"],
      tag: { interfaces: "SSE stream" },
      card: {
        interfaces: { kicker: "Arrow", title: "Staff dashboard", rows: [
          { k: "What", v: "This app's Operations page. Staff watch conversations and the schedule change live." },
          { k: "Protocol", v: "HTTPS GET, Server-Sent Events from the ops stream." },
          { k: "Direction", v: "Lakeshore to the browser, read only." },
          { k: "Auth", v: "Live-trigger endpoints need X-Admin-Token and are never called from the web app." },
          { k: "Payload", v: "Tool and call events for synthetic patients." },
        ] },
      },
    },
  ],
  badges: [
    {
      id: "baa-systems", target: "systems", text: "BAA", place: "bottom-right", views: ["security"],
      card: { kicker: "Badge", title: "Each system of record needs a BAA", rows: [
        { k: "Why", v: "The EHR vendor and the eligibility clearinghouse each handle PHI, so each needs its own BAA." },
        { k: "Production step", v: "Sign both before real PHI flows. Both are mock tables in this build.", future: true },
      ] },
    },
    {
      id: "baa-bland", target: "bland", text: "BAA", place: "bottom-right", views: ["security"],
      card: { kicker: "Badge", title: "BAA with Bland", rows: [
        { k: "Why", v: "Call audio, speech to text, the pathway model and text to speech all run at Bland, so one BAA covers the call path." },
        { k: "Production step", v: "Sign the BAA before real PHI. This demo uses synthetic patients.", future: true },
      ] },
    },
    {
      id: "audit", target: "scheduling-api", text: "audit", place: "top-right", views: ["security"],
      card: { kicker: "Badge", title: "Audit on every tool call", rows: [
        { k: "What", v: "Each tool call writes an audit row (actor, action, resource, call id) plus tool events." },
        { k: "Masking", v: "dob and phone are masked as *** in the events." },
        { k: "Consent", v: "The Lakeshore service checks consent before any outbound touch." },
      ] },
    },
    {
      id: "min-data", target: "tool-column", text: "minimum data", place: "above-right", views: ["security"],
      card: { kicker: "Badge", title: "Minimum necessary data", rows: [
        { k: "Rule", v: "No tool returns a date of birth or phone." },
        { k: "Free text", v: "The care team note is capped at 500 characters and carries no medical detail." },
        { k: "Replies", v: "The tools answer with short speakable messages, not records." },
      ] },
    },
  ],
  tools: toolCards(inputs),
  serves: {
    "no-shows": ["patient", "bland-number", "llm-pathways", "tool-find", "tool-hold", "tool-reschedule", "tool-cancel", "tool-confirm", "tool-calendar", "scheduling-api", "ehr"],
    answer: ["patient", "bland-number", "llm-pathways"],
    automation: ["llm-pathways", "tool-list", "tool-insurance", "tool-prefs", "tool-rules", "tool-clinic", "tool-find", "tool-hold", "tool-book", "tool-reschedule", "tool-cancel", "tool-confirm", "tool-calendar", "tool-care-team", "tool-ehr", "scheduling-api", "ehr", "eligibility"],
  },
};
