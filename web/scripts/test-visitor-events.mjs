// Runs lib/visitor-events.ts over a table of real backend event types. Compiles the real module with tsc
// into a temp dir (same approach as test-replay-state.mjs). Run: node scripts/test-visitor-events.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const out = mkdtempSync(join(tmpdir(), "visitor-test-"));
execFileSync(join(root, "node_modules", ".bin", "tsc"), [
  join(root, "lib", "visitor-events.ts"),
  "--outDir", out, "--module", "esnext", "--target", "es2020", "--skipLibCheck",
], { stdio: "inherit" });
for (const f of readdirSync(out).filter((n) => n.endsWith(".js"))) {
  const src = readFileSync(join(out, f), "utf8");
  writeFileSync(join(out, f), src.replace(/(from\s+")(\.\/[^".]+)(")/g, "$1$2.js$3"));
}
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const { componentsFor, zoneFor } = await import(pathToFileURL(join(out, "visitor-events.js")).href);

const table = [
  [{ type: "voice.turn", component: "voice-agent" }, ["relay", "agent"]],
  [{ type: "llm.first_token", component: "agent-llm" }, ["model"]],
  [{ type: "tool.called", component: "scheduling-api" }, ["tools"]],
  [{ type: "tool.result", component: "ehr" }, ["tools"]],
  [{ type: "booking.confirmed", component: "tools" }, ["tools"]],
  [{ type: "verify.simulated", component: "verify" }, ["verify"]],
  [{ type: "verify.sent", component: "verify" }, ["verify"]],
  [{ type: "verify.checked", component: "verify" }, ["verify"]],
  [{ type: "handoff.requested", component: "handoff" }, ["handoff"]],
  [{ type: "studio.step", component: "studio" }, ["studio"]],
  [{ type: "crm.lookup", component: "crm" }, ["function", "records"]],
  [{ type: "frontdesk.answered", component: "studio" }, ["studio"]],
  [{ type: "frontdesk.callback", component: "studio" }, ["studio"]],
  [{ type: "memory.recalled", component: "memory" }, ["memory"]],
  [{ type: "memory.saved", component: "memory" }, ["memory"]],
  [{ type: "chat.message", component: "conversations" }, ["conversations"]],
  [{ type: "call.started", component: "voice-agent" }, ["relay"]],
  [{ type: "call.limited", component: "voice-agent" }, ["relay"]],
  [{ type: "something.unknown" }, []],
  [{ type: "something.unknown", component: "nowhere" }, []],
  [{ type: "something.unknown", component: "memory" }, ["memory"]], // component fallback
];
for (const [e, want] of table) assert.deepEqual(componentsFor(e), want, `${e.type}/${e.component ?? "-"}`);

const zones = {
  relay: "relay", agent: "agent", model: "agent", tools: "agent", verify: null,
  handoff: "desk", studio: "desk", function: "desk", records: "desk", memory: "library", conversations: "library",
};
for (const [c, z] of Object.entries(zones)) assert.equal(zoneFor(c), z, c);
assert.equal(zoneFor("bogus"), null);
console.log(`visitor-events: ${table.length} event cases, ${Object.keys(zones).length} zone cases passed`);
