import type { DiagramConfig } from "@/components/diagram";
import type { BoardFlow } from "@/components/whiteboard";
import type { LensArrow, LensConfig } from "@/lib/lenses";
import { systemsZone } from "@/lib/tool-column";
import { blandLens } from "./lens-content";

// The "Web client" whiteboard tab: the patient portal's chat bubble and Call us button, through Bland's web products.
// Chat runs over our own API into the Pathway Chat API (the web SDK has no documented text chat); voice uses the web SDK.
// Every claim matches backend/app/bland/web.py, ticket.py and pathway_def.py; anything not confirmed live is marked as such.

const H = 560;
const CLOUD_X = 830;
const SYS_X = CLOUD_X + 350;
const systems = systemsZone(SYS_X, H, "scheduling-api");
const SYS_Y = 340; // the systems zone sits beside Lakeshore service so both arrows into it run level

// One Lakeshore area, left to right: browser, Bland (BAA), then one Lakeshore cloud zone that holds the two stacked
// boxes (Sign-in & tokens above, Lakeshore service below) with the systems of record beside the service.
// Every arrow is level or plumb and none crosses another: the three browser lines run through the open top of the Bland
// zone (above Web agent · authorize), Pathway Chat API sits right of the authorize to pathway drop, and Sign-in & tokens
// is tall enough to meet every line.
export const blandWebDiagram: DiagramConfig = {
  zones: [
    { id: "browser", label: "Patient browser (portal)", short: "Patient browser", x: 0, y: 0, w: 250, h: 240 },
    { id: "bland", label: "Bland (BAA)", x: 320, y: 0, w: 450, h: H, tone: "baa" },
    { id: "cloud", label: "Lakeshore cloud (PHI)", x: CLOUD_X, y: 0, w: SYS_X + 230 - CLOUD_X, h: H, tone: "phi" },
    { ...systems.zone, y: SYS_Y, h: H - SYS_Y },
  ],
  nodes: [
    { id: "chat-ui", label: "Portal chat", sub: "our API, no SDK", x: 25, y: 40, w: 200, h: 64, status: "built" },
    { id: "sdk-web", label: "Bland web SDK", sub: "@blandsdk/client 1.0.1", x: 25, y: 114, w: 200, h: 100, status: "built" },
    { id: "authorize", label: "Web agent · authorize", sub: "single-use token", x: 340, y: 190, w: 210, h: 64, status: "built" },
    { id: "chat-api", label: "Pathway Chat API", sub: "text sessions", x: 520, y: 270, w: 230, h: 70, status: "built" },
    { id: "pathway", label: "Agent pathway", sub: "conversation graph", x: 340, y: 400, w: 260, h: 64, status: "built" },
    { id: "api", label: "Sign-in & tokens", sub: "httpx REST client", x: CLOUD_X + 20, y: 40, w: 220, h: 290, status: "built" },
    { id: "scheduling-api", label: "Lakeshore service", sub: "consent · idempotency · audit", x: CLOUD_X + 20, y: 372, w: 220, h: 168, status: "built" },
    ...systems.nodes.map((n) => ({ ...n, y: n.id === "ehr" ? SYS_Y + 38 : SYS_Y + 126 })),
  ],
  edges: [],
  notes: {},
};

const kept = (id: string) => blandLens.arrows.find((a) => a.id === id) as LensArrow;

const arrows: LensArrow[] = [
  {
    id: "web-chat", from: "chat-ui", to: "api", bidirectional: true,
    tag: { interfaces: "POST /bland/web/chat", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Portal chat and Sign-in & tokens", rows: [
        { k: "Calls", v: "POST /bland/web/chat opens the chat and returns Ava's greeting; POST /bland/web/message sends each line." },
        { k: "Why our server", v: "Bland's web SDK documents no text chat, so the portal chat talks to Lakeshore sign-in, which uses the Pathway Chat API." },
        { k: "Direction", v: "Request and response, synchronous." },
        { k: "Gate", v: "INTERACTIVE_ENABLED and the shared per-session message caps." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Portal chat and Sign-in & tokens", rows: [
        { k: "Sign-in", v: "The portal's patient picker is the sign-in. The server records the patient as verified for the chat before the first message; the model never decides it." },
        { k: "Carries", v: "The patient's words, Ava's replies and the upcoming visits. No date of birth or phone." },
        { k: "Encryption", v: "HTTPS." },
      ] },
    },
  },
  {
    id: "web-pathway-chat", from: "api", to: "chat-api", bidirectional: true,
    tag: { interfaces: "pathway/chat", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Sign-in & tokens and Pathway Chat API", rows: [
        { k: "Calls", v: "POST /v1/pathway/chat/create with the pathway id and request_data, then POST /v1/pathway/chat/{chat_id} for each message." },
        { k: "request_data", v: "patient_id, first_name, the next visits and the sign-in ticket." },
        { k: "Client", v: "Lakeshore's httpx REST client. Auth is the API key, held on the server." },
        { k: "Direction", v: "Lakeshore to Bland, synchronous." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Sign-in & tokens and Pathway Chat API", rows: [
        { k: "Carries", v: "The patient's first name, visit day and time, and the conversation text." },
        { k: "Encryption", v: "HTTPS." },
        { k: "BAA", v: "Covered by the BAA with Bland.", future: true },
      ] },
    },
  },
  {
    id: "web-chat-run", from: "chat-api", to: "pathway",
    tag: { interfaces: "inside Bland", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Chat session to pathway", rows: [
        { k: "What", v: "A chat session runs the same pathway as a call: Greet, Help, then the tool nodes." },
        { k: "Owner", v: "Bland." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Chat session to pathway", rows: [
        { k: "Encryption", v: "Inside Bland's platform, under the BAA." },
        { k: "Retention", v: "Set by the Bland account and BAA.", future: true },
      ] },
    },
  },
  {
    id: "web-token", from: "sdk-web", to: "api", bidirectional: true,
    tag: { interfaces: "POST /bland/web/call-token", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Web SDK and Sign-in & tokens", rows: [
        { k: "Call", v: "POST /bland/web/call-token with the patient picked in the portal. Returns the web agent id and a single-use token." },
        { k: "Direction", v: "Request and response, synchronous." },
        { k: "Events", v: "Lakeshore records call.started (web) and the audited record read under a portal conversation id." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Web SDK and Sign-in & tokens", rows: [
        { k: "Sign-in", v: "The server chooses the patient and signs the ticket. The browser sends only the picker choice." },
        { k: "Token", v: "Single use. The API key never leaves the server." },
      ] },
    },
  },
  {
    id: "web-authorize", from: "api", to: "authorize",
    tag: { interfaces: "POST /v1/agents/{id}/authorize", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Authorize a web agent call", rows: [
        { k: "Call", v: "POST https://api.bland.ai/v1/agents/{agent_id}/authorize. The path is inferred from the docs slug and is not confirmed live yet." },
        { k: "Body", v: "request_data: patient variables and signin_ticket. Whether these reach the pathway as variables is not confirmed live yet." },
        { k: "Response", v: "A single-use token." },
        { k: "Agent", v: "A web agent on the existing pathway, capped at 5 minutes." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Authorize a web agent call", rows: [
        { k: "Ticket", v: "signin_ticket is an expiring HMAC over the patient id, keyed with the tool secret. It proves this patient was signed in by the server." },
        { k: "Carries", v: "The patient's first name and visit day and time." },
        { k: "Encryption", v: "HTTPS." },
      ] },
    },
  },
  {
    id: "web-socket", from: "sdk-web", to: "authorize", bidirectional: true,
    tag: { interfaces: "WebSocket · session token", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Web SDK and Bland", rows: [
        { k: "Library", v: "@blandsdk/client 1.0.1, loaded on the portal page only. start({agentId, sessionId: token})." },
        { k: "Events", v: "open, message, update, closed. The SDK exposes no audio stream and no call id." },
        { k: "Direction", v: "Both ways, live audio, browser to Bland directly." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Web SDK and Bland", rows: [
        { k: "Carries", v: "Call audio." },
        { k: "Auth", v: "The single-use session token. No API key in the browser." },
        { k: "Limits", v: "5 minute web agent cap, and the page hangs up at 5 minutes." },
      ] },
    },
  },
  {
    id: "web-call-run", from: "authorize", to: "pathway", views: ["security"],
    tag: { security: "PHI" },
    card: {
      security: { kicker: "Arrow, PHI", title: "Web agent to pathway", rows: [
        { k: "Encryption", v: "Inside Bland's platform, under the BAA." },
        { k: "What", v: "The web agent is created with the pathway id, which replaces a prompt." },
      ] },
    },
  },
  {
    id: "web-tools", from: "pathway", to: "scheduling-api", async: true, lock: true,
    tag: { interfaces: "webhook · X-Tool-Secret", security: "PHI" },
    card: {
      interfaces: { kicker: "Arrow", title: "Pathway tool webhooks", rows: [
        { k: "Calls", v: "POST /bland/tools/<tool> from a Webhook node, with call_id and, for patient tools, signin_ticket." },
        { k: "Auth", v: "X-Tool-Secret header. A patient tool also needs a verified chat row or a valid ticket for that patient." },
        { k: "Events", v: "A web call reports Bland's call id, which the app links to the portal conversation on the first ticket request." },
      ] },
      security: { kicker: "Arrow, PHI", title: "Pathway tool webhooks", rows: [
        { k: "Check", v: "The tool secret is compared in constant time. The ticket must match the patient being acted on, or the tool refuses." },
        { k: "Carries", v: "Ids and short speakable results, never a date of birth or phone." },
        { k: "Logging", v: "The ticket is never written to events or idempotency keys." },
      ] },
    },
  },
  kept("ehr"),
  kept("eligibility"),
];

export const blandWebLens: LensConfig = {
  extraNodes: [],
  arrows,
  badges: [
    ...blandLens.badges.filter((b) => b.id !== "min-data").map((b) => (b.id === "audit" ? { ...b, place: "bottom-right" as const } : b)),
    {
      id: "web-ticket", target: "api", text: "ticket", place: "bottom-right", views: ["security"],
      card: { kicker: "Badge", title: "Sign-in ticket", rows: [
        { k: "Why", v: "A web call's id is unknown until it starts, so a verified row cannot be written ahead of it." },
        { k: "What", v: "An expiring HMAC over the patient id, made with the tool secret and echoed in every patient-scoped webhook." },
        { k: "Refused", v: "A ticket for another patient, a tampered one or an expired one." },
      ] },
    },
  ],
  tools: {},
  serves: {
    "no-shows": ["chat-ui", "sdk-web", "pathway", "scheduling-api", "ehr"],
    answer: ["sdk-web", "authorize", "pathway"],
    automation: ["pathway", "scheduling-api", "ehr", "eligibility", "api"],
  },
};

/** One flow: the chat path (1 to 6), then the call path (7 to 10). */
export const blandWebFlow: BoardFlow = {
  id: "web-client",
  title: "Web client",
  goal: "Chat and a browser call reach the same signed-in pathway.",
  board: { diagram: blandWebDiagram, lens: blandWebLens, tweaks: {} },
  hops: [
    { n: "1", label: "Open chat", from: "chat-ui", to: "api" },
    { n: "2", label: "Start chat", from: "api", to: "chat-api" },
    { n: "3", label: "Run pathway", from: "chat-api", to: "pathway" },
    { n: "4", label: "Tool webhook", from: "pathway", to: "scheduling-api", style: "async", then: ["ehr"] },
    { n: "5", label: "Reply text", from: "chat-api", to: "api" },
    { n: "6", label: "Reply shown", from: "api", to: "chat-ui" },
    { n: "7", label: "Ask for token", from: "sdk-web", to: "api" },
    { n: "8", label: "Authorize", from: "api", to: "authorize" },
    { n: "9", label: "Connect, token", from: "sdk-web", to: "authorize" },
    { n: "10", label: "Run pathway", from: "authorize", to: "pathway" },
  ],
};
