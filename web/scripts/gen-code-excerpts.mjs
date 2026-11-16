#!/usr/bin/env node
// Copies the code the health app's "See the code" panel shows out of this repo's real source into
// app/twilio/(visitor)/app/code.generated.ts, so the panel always matches what runs.
//
//   node scripts/gen-code-excerpts.mjs          write the module (run by `npm run build`)
//   node scripts/gen-code-excerpts.mjs --check  exit 1 if the module is stale (run by test:visitor)
//
// Each block is found by an anchor, never by line number: a Python def or class runs to the next
// top-level line, a Studio state runs to its closing brace, a JavaScript file is taken whole.
// When the sources are not next to the web app (a web-only checkout) the committed module is kept.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(web, "..");
const OUT = join(web, "app", "twilio", "(visitor)", "app", "code.generated.ts");

/** tab: one file (or one part of a file) with its blocks, in source order. */
export const SPEC = [
  {
    id: "web",
    tab: "web.py",
    path: "backend/app/twilio/web.py",
    lang: "python",
    blocks: [
      { id: "token", label: "Access token: Chat and Voice grants", py: "def mint_token(" },
      { id: "chat-answer", label: "Run the agent, post the reply", py: "async def _answer(" },
      { id: "chat-webhook", label: "Conversations onMessageAdded webhook", py: "def conversations_webhook(" },
    ],
  },
  {
    id: "agent",
    tab: "agent.py",
    path: "backend/app/twilio/agent.py",
    lang: "python",
    blocks: [
      { id: "tools", label: "Tool calls against the clinic services", py: "def run_agent_tool(" },
      { id: "verify", label: "Verify gate (simulated for visitors)", py: "def _simulate_verify(" },
      { id: "confirm", label: "On-screen confirmation", py: "def _visitor_confirmation(" },
      { id: "text-turn", label: "Chat turn: model and tools", py: "async def run_text_turn(" },
    ],
  },
  {
    id: "call",
    tab: "tac_agent.py",
    path: "backend/app/twilio/tac_agent.py",
    lang: "python",
    blocks: [
      { id: "execute", label: "Tool gate on calls", py: "def _execute(" },
      { id: "agent-turn", label: "Call turn: stream tokens to ConversationRelay", py: "async def agent_turn(" },
      { id: "memory", label: "Memory recall into the prompt", py: "async def _with_memory(" },
      { id: "twiml", label: "TwiML App webhook: Connect ConversationRelay", py: "async def inbound_twiml(" },
      { id: "on-message", label: "Agent Connect on_message_ready", py: "async def on_message(" },
      { id: "interrupt", label: "ConversationRelay interrupt", py: "async def on_interrupt(" },
      { id: "cap", label: "REST call update: 300 s time limit", py: "def _cap_call(" },
      { id: "socket", label: "ConversationRelay WebSocket messages", py: "class _TimedSocket" },
      { id: "after-relay", label: "end with handoffData: action URL", py: "def after_relay(" },
      { id: "redirect", label: "Redirect into the Studio flow", py: "def _visitor_front_desk(" },
    ],
  },
  {
    id: "flow",
    tab: "front-desk flow",
    path: "twilio/studio/lakeshore-front-desk.json",
    lang: "json",
    blocks: [
      { id: "flow-gather", label: "Gather the account number (keypad)", state: "ask_account" },
      { id: "flow-function", label: "Run Function", state: "front_desk" },
      { id: "flow-route", label: "Split on the tier", state: "route_by_tier" },
      { id: "flow-say", label: "Front desk speaks the summary", state: "say_summary" },
    ],
  },
  {
    id: "function",
    tab: "front-desk Function",
    path: "twilio/functions/functions/front-desk.protected.js",
    lang: "javascript",
    blocks: [{ id: "function", label: "Function: ask the backend for the handoff", whole: true }],
  },
  {
    id: "crm",
    tab: "crm.py",
    path: "backend/app/twilio/crm.py",
    lang: "python",
    blocks: [
      { id: "lookup", label: "Records lookup", py: "def lookup_account(" },
      { id: "crm-front-desk", label: "Front desk answer for the Function", py: "def front_desk(" },
    ],
  },
];

/** [start, end] (0-based, inclusive) of a top-level Python def or class, with its decorators. */
export function pyRange(lines, anchor) {
  const at = lines.findIndex((l) => l.startsWith(anchor));
  if (at < 0) throw new Error(`anchor not found: ${anchor}`);
  let start = at;
  while (start > 0 && lines[start - 1].startsWith("@")) start--;
  let end = at;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === "") continue;
    if (/^[^\s)\]}]/.test(l)) break; // the next top-level statement
    end = i;
  }
  return [start, end];
}

/** [start, end] of one state object in a Studio flow file, found by its "name". */
export function stateRange(lines, name) {
  const at = lines.findIndex((l) => l.trim() === `"name": "${name}",`);
  if (at < 0) throw new Error(`state not found: ${name}`);
  const start = at - 1;
  if (lines[start].trim() !== "{") throw new Error(`state ${name} is not formatted one key per line`);
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    if (depth === 0) return [start, i];
  }
  throw new Error(`state ${name} never closes`);
}

/** One tab: the blocks in source order, a gap marker between blocks that are not adjacent. */
export function buildFile(spec, source) {
  const lines = source.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const ranges = spec.blocks.map((b) => {
    const [s, e] = b.whole ? [0, lines.length - 1] : b.py ? pyRange(lines, b.py) : stateRange(lines, b.state);
    return { b, s, e };
  });
  ranges.sort((x, y) => x.s - y.s);
  const out = { id: spec.id, tab: spec.tab, path: spec.path, lang: spec.lang, lines: [], nums: [], blocks: [] };
  let prev = -1;
  for (const { b, s, e } of ranges) {
    if (s <= prev) throw new Error(`${spec.path}: block ${b.id} overlaps the one before`);
    if (out.lines.length && s > prev + 1) {
      out.lines.push("");
      out.nums.push(0); // 0 = a gap between excerpts
    }
    const from = out.lines.length;
    for (let i = s; i <= e; i++) {
      out.lines.push(lines[i]);
      out.nums.push(i + 1);
    }
    out.blocks.push({ id: b.id, label: b.label, from, to: out.lines.length - 1 });
    prev = e;
  }
  return out;
}

export function render(files) {
  return `// GENERATED by scripts/gen-code-excerpts.mjs from this repo's source. Do not edit by hand.
// Run \`node scripts/gen-code-excerpts.mjs\` after changing any file listed below.
import type { CodeFile } from "./codemap";

export const CODE_FILES: CodeFile[] = ${JSON.stringify(files, null, 1)};
`;
}

function main() {
  const check = process.argv.includes("--check");
  const missing = SPEC.filter((f) => !existsSync(join(repo, f.path)));
  if (missing.length) {
    if (check) {
      console.error(`code excerpts: sources missing (${missing.map((m) => m.path).join(", ")})`);
      process.exit(1);
    }
    console.log("code excerpts: sources not found next to the web app, keeping the committed module");
    return;
  }
  const files = SPEC.map((f) => buildFile(f, readFileSync(join(repo, f.path), "utf8")));
  const text = render(files);
  const now = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
  if (check) {
    if (now !== text) {
      console.error("code excerpts are stale: run node scripts/gen-code-excerpts.mjs");
      process.exit(1);
    }
    console.log(`code excerpts: up to date (${files.length} files, ${files.reduce((n, f) => n + f.blocks.length, 0)} blocks)`);
    return;
  }
  if (now !== text) writeFileSync(OUT, text);
  console.log(`code excerpts: ${files.length} files, ${files.reduce((n, f) => n + f.blocks.length, 0)} blocks written`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
