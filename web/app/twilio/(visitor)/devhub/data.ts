import links from "./docs-links.json";

/** Minutes from clone to the first call, from a real timed run. null until one is measured: the page then says nothing about it. */
export const MEASURED_SETUP: number | null = null;

export const REPO = "https://github.com/jongray00/Twilio-AI-Agent-Demo-and-RelayQuest";
export const QUICKSTART_URL = `${REPO}/blob/main/QUICKSTART.md`;

export type DocLink = { label: string; url: string };

/** Looks a link up by topic in docs-links.json, the verified list. Throws at load if a topic is missing. */
function doc(topic: string, label: string): DocLink {
  const l = links.find((x) => x.topic === topic && x.verified);
  if (!l) throw new Error(`docs-links.json has no verified topic: ${topic}`);
  return { label, url: l.url };
}

export const DOCS = {
  accessTokens: doc("Access Tokens", "Access Tokens"),
  apiKeys: doc("API keys", "API keys"),
  voiceSdk: doc("Voice JavaScript SDK", "Voice JavaScript SDK"),
  relay: doc("ConversationRelay overview", "ConversationRelay overview"),
  relayNoun: doc("TwiML <ConversationRelay> noun", "<ConversationRelay>"),
  tac: doc("Twilio Agent Connect (TAC)", "Twilio Agent Connect"),
  toolBlog: doc("ConversationRelay tool calling / LLM tutorial", "Twilio blog: tool calling"),
  verify: doc("Verify API overview", "Verify API"),
  dial: doc("TwiML <Dial> verb", "<Dial>"),
  number: doc("TwiML <Number> noun (call whisper)", "<Number> (whisper url)"),
  webhookSecurity: doc("Webhook security", "Webhook security"),
  a2p: doc("A2P 10DLC registration", "A2P 10DLC"),
  buyNumber: doc("Buying a phone number", "Buying a number"),
  cli: doc("Twilio CLI", "Twilio CLI"),
  authToken: doc("Account SID and Auth Token", "Account SID and Auth Token"),
};

export const NEEDS: { name: string; note: string; link?: DocLink }[] = [
  { name: "Twilio account", note: "A free trial works" },
  { name: "Voice number", note: "One voice-capable number", link: DOCS.buyNumber },
  { name: "Anthropic API key", note: "For Ava's model" },
  { name: "Docker Desktop", note: "Installed and running" },
];

export const CLONE_CMD = `git clone ${REPO}.git ava\ncd ava`;
export const SETUP_CMD = "docker compose run --rm setup";
export const START_CMD = "docker compose up";

/** Recipes in page order. `id` matches RECIPE_CODE in recipes.generated.ts. `board` and `step` are the arrow the link opens on the architecture page. */
export const RECIPES = [
  {
    id: "token",
    title: "Mint a browser access token",
    tag: "access token for browser voice and chat",
    blurb: "A signed credential so the browser can chat and place calls. An API key signs it, not the Auth Token.",
    why: "The browser needs a credential to chat and place calls. An API key signs it, never the Auth Token, so the Auth Token stays on the server. The token expires after TOKEN_TTL, 3600 seconds (one hour). Called from start() in visitor.py.",
    fn: "mint_token",
    board: "chat",
    step: 1,
    docs: [DOCS.accessTokens, DOCS.apiKeys, DOCS.voiceSdk],
  },
  {
    id: "relay",
    title: "Connect a call to ConversationRelay",
    tag: "conversationrelay twiml",
    blurb: "TwiML that turns the caller's speech into text and Ava's text back into speech.",
    why: "This TwiML tells Twilio to turn the caller's speech into text and Ava's text back into speech. Shown from voice.py because it reads as plain TwiML; the Agent Connect build wraps the same step in inbound_twiml in tac_agent.py.",
    fn: "relay_twiml",
    board: "voice",
    step: 3,
    docs: [DOCS.relay, DOCS.relayNoun],
  },
  {
    id: "turn",
    title: "Send each caller turn to the LLM",
    tag: "agent connect on_message_ready",
    blurb: "ConversationRelay delivers what the caller said as text. The handler passes it to the model and streams the reply.",
    why: "ConversationRelay delivers what the caller said as text. on_message hands it to the model and streams the reply back as it is generated. The last line registers it.",
    fn: "on_message",
    board: "voice",
    step: 6,
    docs: [DOCS.tac, DOCS.relay],
  },
  {
    id: "tool",
    title: "Give Ava a tool: book a slot",
    tag: "tool calling for voice ai",
    blurb: "A name, a description and a schema the model can call. The dispatch branch books the slot.",
    why: "A tool is a name, a description and a schema the model can call. When it does, the dispatch branch runs the booking against the clinic records. The tool is called book.",
    fn: "execute_tool",
    board: "voice",
    step: 8,
    docs: [DOCS.toolBlog, DOCS.verify],
  },
  {
    id: "handoff",
    title: "Hand the caller to a human",
    tag: "warm handoff with whisper",
    blurb: "When the AI session ends, dial the front desk. A whisper plays the summary to staff first.",
    why: "When the AI session ends, after_relay dials the front desk. whisper plays the summary to staff before the caller is connected.",
    fn: "after_relay, whisper",
    board: "voice",
    step: 10,
    docs: [DOCS.dial, DOCS.number],
  },
] as const;

export const PLANNED = [
  "One-click Codespaces dev container",
  "A Twilio CLI template that creates the project",
  "RelayQuest missions that unlock each recipe",
];

/** From QUICKSTART.md, "If something goes wrong". */
export const TROUBLE: { q: string; a: string; mono: boolean }[] = [
  { q: "Cannot connect to the Docker daemon", a: "Docker Desktop is not running. Open it and wait until it says it is running.", mono: true },
  { q: "env file .env not found", a: "You skipped setup. Run docker compose run --rm setup.", mono: true },
  { q: "Twilio did not accept those credentials", a: "The Account SID or Auth Token is wrong. Copy them again from the Console home page. Use the Auth Token, not an API key.", mono: false },
  { q: "Anthropic did not accept that key", a: "Copy the key again from console.anthropic.com. It starts with sk-ant-.", mono: false },
  { q: "port is already allocated (3000 or 8000)", a: "Another program is using that port. Close it, or stop an older run with docker compose down.", mono: true },
  { q: "The call rings but nobody answers", a: "Wait for the Ava is ready box, then call again.", mono: false },
  { q: "The call says trial account, then ends", a: "Trial accounts can only call verified numbers. Verify your phone under Phone Numbers > Manage > Verified Caller IDs.", mono: false },
  { q: "WARNING: Ava could not be connected", a: "Your Twilio credentials changed. Run docker compose run --rm setup again.", mono: false },
  { q: "Ava stopped working after a restart", a: "The web address changes each time. Ava re-points your number when she starts. Wait for the Ava is ready box.", mono: false },
];

/** From QUICKSTART.md, "Step 7. Put your number back". */
export const RESTORE = [
  "Open the Twilio Console > Phone Numbers > Manage > Active numbers.",
  "Click your number.",
  "Under Voice Configuration, set A call comes in back to what it was. Setup printed the old value on the line that begins \"Today it points at\".",
  "Click Save configuration.",
];

/** Example of the setup prompts with fake values, worded as in backend/app/quickstart.py and QUICKSTART.md. Not a recording. k: p prompt, a answer, o output, d dim, g ok line. */
export const WIZARD_MOCK: { k: "p" | "a" | "o" | "d" | "g"; t: string }[] = [
  { k: "o", t: "Step 1 of 4: your Twilio account" },
  { k: "d", t: "Open https://console.twilio.com. On the home page, find the box called 'Account Info'." },
  { k: "d", t: "It shows your Account SID. Click the eye icon to show your Auth Token." },
  { k: "o", t: "" },
  { k: "p", t: "Account SID (starts with AC): ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" },
  { k: "p", t: "Auth Token (hidden as you type): " },
  { k: "o", t: "Connected to \"My first Twilio account\" (Trial account)." },
  { k: "o", t: "" },
  { k: "o", t: "Step 2 of 4: your Anthropic API key" },
  { k: "p", t: "Anthropic API key (hidden as you type): " },
  { k: "o", t: "" },
  { k: "o", t: "Step 3 of 4: the phone number Ava will answer" },
  { k: "d", t: "  1. +1 555 0101  (555) 010-0101" },
  { k: "p", t: "Type the list number of the phone number to use: 1" },
  { k: "o", t: "" },
  { k: "o", t: "WARNING: this changes the Voice webhook of +1 555 0101." },
  { k: "o", t: "Today it points at: https://demo.twilio.com/welcome/voice/" },
  { k: "o", t: "Every time you run `docker compose up`, it will point at this app instead." },
  { k: "p", t: "Type yes to use this number: yes" },
  { k: "o", t: "" },
  { k: "o", t: "Step 4 of 4 (optional): a phone number for the human front desk" },
  { k: "p", t: "Front desk number like +15551234567, or press Enter to skip: " },
  { k: "o", t: "" },
  { k: "o", t: "Creating what Ava needs in your Twilio account (all named 'Ava quickstart ...')" },
  { k: "d", t: "API key: created SKxxxx..." },
  { k: "d", t: "TwiML App: created APxxxx..." },
  { k: "d", t: "Conversations service: created ISxxxx..." },
  { k: "d", t: "Verify service: created VAxxxx..." },
  { k: "o", t: "" },
  { k: "o", t: "Saved to .env (kept private to you; secrets are not shown here)." },
  { k: "o", t: "Next: docker compose up" },
];

export const READY_MOCK = [
  "Ava is ready. Call +1 555 0101, or open http://localhost:3000/twilio",
  "Public address (changes each time): https://some-words.trycloudflare.com",
];
