// Tests components/tour/tour.ts (pure reducer + persistence helpers). Compiles with tsc into a temp dir.
// Run: node scripts/test-tour.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const out = mkdtempSync(join(tmpdir(), "tour-test-"));
execFileSync(join(root, "node_modules", ".bin", "tsc"), [
  join(root, "components", "tour", "tour.ts"),
  "--outDir", out, "--module", "esnext", "--target", "es2020", "--skipLibCheck",
], { stdio: "inherit" });
for (const f of readdirSync(out).filter((n) => n.endsWith(".js"))) {
  const src = readFileSync(join(out, f), "utf8");
  writeFileSync(join(out, f), src.replace(/(from\s+")(\.\/[^".]+)(")/g, "$1$2.js$3"));
}
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const T = await import(pathToFileURL(join(out, "tour.js")).href);
const { tourReducer, initialTour, isFinished, loadTour, saveTour, TOUR_KEY } = T;

const steps = [
  { id: "chat", target: "chat-box", title: "t", body: "b", advance: { event: ["chat.message"] } },
  { id: "book", target: "slots", title: "t", body: "b", advance: { event: ["booking.confirmed"] } },
  { id: "resched", target: "appts", title: "t", body: "b", advance: { event: ["booking.rescheduled"] }, optional: true },
  { id: "look", target: "diagram", title: "t", body: "b", advance: { manual: true } },
  { id: "go", target: "cta", title: "t", body: "b", advance: { click: true } },
];
const ev = (type) => ({ kind: "event", type });
let s = initialTour();
assert.deepEqual(s, { index: 0, done: [], skipped: false });

// event advances only the current step
assert.equal(tourReducer(steps, s, ev("booking.confirmed")).index, 0, "later event does not move index");
s = tourReducer(steps, s, ev("chat.message"));
assert.equal(s.index, 1);
assert.deepEqual(s.done, ["chat"]);
assert.equal(tourReducer(steps, s, ev("nonsense")).index, 1, "unrelated event ignored");

// off script: event for a later step marks it done, skipped when reached
let o = tourReducer(steps, initialTour(), ev("booking.confirmed"));
assert.equal(o.index, 0);
assert.ok(o.done.includes("book"));
o = tourReducer(steps, o, ev("chat.message"));
assert.equal(o.index, 2, "book step skipped because already done");
assert.deepEqual(o.done.sort(), ["book", "chat"]);

// off script: optional step event then everything auto-skips through to the manual step
let p = tourReducer(steps, initialTour(), ev("booking.rescheduled"));
p = tourReducer(steps, p, ev("chat.message"));
p = tourReducer(steps, p, ev("booking.confirmed"));
assert.equal(p.index, 3, "lands on the first undone step");

// next advances manual and optional steps
let n = { index: 3, done: [], skipped: false };
n = tourReducer(steps, n, { kind: "next" });
assert.equal(n.index, 4);
assert.ok(n.done.includes("look"));
// click advance
assert.equal(tourReducer(steps, n, { kind: "click", target: "other" }).index, 4);
n = tourReducer(steps, n, { kind: "click", target: "cta" });
assert.equal(n.index, 5);
assert.ok(isFinished(steps, n));

// finished state never throws or moves
assert.equal(tourReducer(steps, n, { kind: "next" }).index, 5);
assert.equal(tourReducer(steps, n, ev("chat.message")).index, 5);

// skip ends the tour and is sticky
const k = tourReducer(steps, initialTour(), { kind: "skip" });
assert.equal(k.skipped, true);
assert.ok(isFinished(steps, k));
assert.equal(tourReducer(steps, k, ev("chat.message")).index, k.index);

// restore resumes at the saved index, clamps bad input
assert.deepEqual(tourReducer(steps, initialTour(), { kind: "restore", state: { index: 2, done: ["chat", "book"], skipped: false } }),
  { index: 2, done: ["chat", "book"], skipped: false });
assert.equal(tourReducer(steps, initialTour(), { kind: "restore", state: { index: 99, done: [], skipped: false } }).index, 5);
assert.equal(tourReducer(steps, initialTour(), { kind: "restore", state: { index: -3, done: [], skipped: false } }).index, 0);
assert.equal(tourReducer(steps, initialTour(), { kind: "restore", state: null }).index, 0);

// unknown target / empty steps never throw
assert.doesNotThrow(() => tourReducer(steps, initialTour(), { kind: "click", target: "does-not-exist" }));
assert.doesNotThrow(() => tourReducer([], initialTour(), ev("x")));
assert.doesNotThrow(() => tourReducer([], initialTour(), { kind: "next" }));
assert.ok(isFinished([], initialTour()));

// persistence: key, round trip, broken storage
assert.equal(TOUR_KEY, "lakeshore.tour");
const mem = {};
globalThis.window = { localStorage: { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } } };
saveTour({ index: 2, done: ["chat"], skipped: false });
assert.deepEqual(loadTour(), { index: 2, done: ["chat"], skipped: false });
mem[TOUR_KEY] = "{not json";
assert.equal(loadTour(), null);
mem[TOUR_KEY] = JSON.stringify({ index: "x" });
assert.equal(loadTour(), null);
globalThis.window = { localStorage: { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } } };
assert.equal(loadTour(), null);
assert.doesNotThrow(() => saveTour(initialTour()));
delete globalThis.window;
assert.equal(loadTour(), null);
assert.doesNotThrow(() => saveTour(initialTour()));
console.log("tour: all reducer and persistence cases passed");
