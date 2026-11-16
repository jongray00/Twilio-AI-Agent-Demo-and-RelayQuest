// Tests lib/visitor-id.ts by compiling it with tsc into a temp dir. Run: node scripts/test-visitor-id.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const out = mkdtempSync(join(tmpdir(), "visitor-id-test-"));
execFileSync(join(root, "node_modules", ".bin", "tsc"), [
  join(root, "lib", "visitor-id.ts"),
  "--outDir", out, "--module", "esnext", "--target", "es2020", "--skipLibCheck", "--lib", "es2020,dom",
], { stdio: "inherit" });
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const { getVisitorId } = await import(pathToFileURL(join(out, "visitor-id.js")).href);

const FORMAT = /^[a-f0-9]{32}$/;
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), m };
};

const s = mem();
const a = getVisitorId(s);
assert.match(a, FORMAT);
assert.equal(getVisitorId(s), a, "stable across calls");
assert.equal(s.m.get("lakeshore.visitor"), a, "persisted under lakeshore.visitor");

const s2 = mem();
assert.notEqual(getVisitorId(s2), a, "different storage, different id");

const pre = mem();
pre.setItem("lakeshore.visitor", "b".repeat(32));
assert.equal(getVisitorId(pre), "b".repeat(32), "reuses a valid stored id");
const bad = mem();
bad.setItem("lakeshore.visitor", "not-an-id");
assert.match(getVisitorId(bad), FORMAT, "replaces a malformed stored id");

const boom = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
let id1;
assert.doesNotThrow(() => { id1 = getVisitorId(boom); });
assert.match(id1, FORMAT);
assert.equal(getVisitorId(boom), id1, "in-memory fallback is stable");
assert.match(getVisitorId(null), FORMAT);
console.log("visitor-id: all cases passed");
