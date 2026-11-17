// Tests the health app's pure parts: steps.ts (the three-step guide), bridge.ts (front desk phase), diagram.ts
// (recorded run), flow.ts (event to lit arrows), codemap.ts (event to pseudocode step), pseudo.ts (each step names its
// Twilio API), latency.ts (per-hop timings), suggest.ts (suggested replies), voice.ts (placeCall). Compiles with tsc into a temp dir. Run: node scripts/test-health-app.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const app = join(root, "app", "twilio", "(visitor)", "app");
const out = mkdtempSync(join(tmpdir(), "health-app-test-"));
execFileSync(join(root, "node_modules", ".bin", "tsc"), [
  join(app, "bridge.ts"), join(app, "steps.ts"), join(app, "diagram.ts"), join(app, "voice.ts"), join(root, "components", "tour", "tour.ts"),
  join(app, "flow.ts"), join(app, "codemap.ts"), join(app, "pseudo.ts"), join(app, "latency.ts"), join(app, "suggest.ts"),
  "--outDir", out, "--rootDir", root, "--module", "esnext", "--moduleResolution", "bundler", "--target", "es2020", "--skipLibCheck",
  "--lib", "es2020,dom",
], { stdio: "inherit" });
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
for (const f of walk(out).filter((n) => n.endsWith(".js"))) {
  const src = readFileSync(f, "utf8");
  writeFileSync(f, src.replace(/(from\s+")(\.{1,2}\/[^"]+?)(?<!\.js)(")/g, "$1$2.js$3"));
}
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const base = join(out, "app", "twilio", "(visitor)", "app");
const { deskPhase } = await import(pathToFileURL(join(base, "bridge.js")).href);
const { STEPS, asksToConfirm, stepVisible } = await import(pathToFileURL(join(base, "steps.js")).href);
const flow = await import(pathToFileURL(join(base, "flow.js")).href);
const codemap = await import(pathToFileURL(join(base, "codemap.js")).href);
const pseudo = await import(pathToFileURL(join(base, "pseudo.js")).href);
const lat = await import(pathToFileURL(join(base, "latency.js")).href);
const sug = await import(pathToFileURL(join(base, "suggest.js")).href);
const BANNED = /\b(just|simply|easy|easily|straightforward)\b/i;
const { litFor, recordedState } = await import(pathToFileURL(join(base, "diagram.js")).href);
const { placeCall } = await import(pathToFileURL(join(base, "voice.js")).href);
const { tourReducer, initialTour } = await import(pathToFileURL(join(out, "components", "tour", "tour.js")).href);

// ---- steps: three short steps, none needs Next to move on ----
assert.deepEqual(STEPS.map((s) => s.id), ["first", "diagram", "voice"]);
assert.deepEqual(STEPS.map((s) => s.target), ["suggest", "flow-head", "convo-head"]);
for (const s of STEPS) {
  assert.ok(s.advance.event?.length, `${s.id}: moves on by itself when the visitor acts`);
  assert.ok(!s.advance.manual, `${s.id}: never waits on Next`);
  const text = `${s.title} ${s.body} ${s.hint ?? ""}`;
  assert.ok(!/\u2014/.test(text), `${s.id}: no em dash`);
  assert.ok(!BANNED.test(text), `${s.id}: banned word`);
  assert.ok(!/\btext (you|me)\b|\bSMS\b/i.test(text), `${s.id}: no texting promised`);
}
{
  const base = { avaReplies: 1, waiting: false, confirmed: false, handoff: false, mode: "chat" };
  assert.ok(stepVisible("first", base));
  assert.ok(!stepVisible("first", { ...base, mode: "voice" }));
  assert.ok(!stepVisible("diagram", base), "diagram waits for Ava's first answer (the greeting is reply 1)");
  assert.ok(stepVisible("diagram", { ...base, avaReplies: 2 }));
  assert.ok(!stepVisible("diagram", { ...base, avaReplies: 2, waiting: true }), "never over a pending reply");
  assert.ok(!stepVisible("voice", base));
  assert.ok(stepVisible("voice", { ...base, confirmed: true }) && stepVisible("voice", { ...base, handoff: true }));
  assert.ok(!stepVisible("voice", { ...base, confirmed: true, voiceOk: false }), "no voice step when calls are paused");
  assert.ok(!stepVisible(null, base));
  // A run: the first send ends step 1, the next send (or a click on the diagram) ends step 2, opening Voice ends step 3.
  let t = initialTour();
  const ev = (type) => (t = tourReducer(STEPS, t, { kind: "event", type }));
  ev("visitor.sent");
  assert.equal(STEPS[t.index].id, "diagram");
  t = tourReducer(STEPS, t, { kind: "click", target: "flow-head" });
  assert.equal(STEPS[t.index].id, "voice");
  ev("mode.voice");
  assert.equal(t.index, STEPS.length, "guide finished without one Next");
  t = initialTour();
  ev("visitor.sent");
  ev("visitor.sent");
  assert.equal(STEPS[t.index].id, "voice", "a second message also moves past the diagram step");
}

// ---- litFor ----
assert.deepEqual(litFor({ type: "chat.message", label: "Ava reply" }).sort(), ["agent", "conversations", "model"]);
assert.deepEqual(litFor({ type: "chat.message", label: "Visitor message" }).sort(), ["browser", "conversations"]);
assert.deepEqual(litFor({ type: "tool.called", label: "find_slots" }).sort(), ["agent", "tools"]);
assert.deepEqual(litFor({ type: "voice.turn" }).sort(), ["agent", "browser", "relay"]);
assert.deepEqual(litFor({ type: "crm.lookup" }).sort(), ["function", "records"]);
assert.deepEqual(litFor({ type: "intent.classified", component: "agent-llm" }).sort(), ["agent", "model"]);
assert.deepEqual(litFor({ type: "audit.written", component: "audit" }), []);
assert.deepEqual(litFor({ type: "sms.sent", component: "messaging" }), []);

// ---- the confirm question (real replies from a live run) ----
assert.ok(asksToConfirm("I'm holding Monday, November 16 at 12:00 PM with Dr. Okafor. Should I go ahead and move your visit to that time? Reply yes to confirm."));
assert.ok(asksToConfirm("I'm holding that time for you for two minutes. Should I go ahead and move your visit?"));
assert.ok(!asksToConfirm("Which one works for you? Or I can look at a different day."));

// ---- ChatPanel: Ava's reply wait is about 20 s, with Send again beside Start a new chat (I3) ----
{
  const src = readFileSync(join(app, "ChatPanel.tsx"), "utf8");
  assert.match(src, /REPLY_WAIT_MS = 20_000/);
  assert.match(src, />\s*Send again\s*</);
  assert.match(src, />\s*Start a new chat\s*</);
}

// ---- placeCall: never dials once the panel has gone (mic prompt still open when the visitor left) ----
{
  const fakeCall = () => {
    const c = { hung: 0, disconnect() { c.hung++; }, sendDigits() {}, mute() {}, callSid: () => null };
    return c;
  };
  let dialled = 0;
  let alive = true;
  const connect = () => { dialled++; return fakeCall(); };
  // left during the microphone prompt
  let r = await placeCall({ alive: () => alive, check: async () => { alive = false; return "ok"; }, connect });
  assert.deepEqual([r.cancelled, r.call, dialled], [true, null, 0], "left during the prompt: no call");
  // still here: dials once
  alive = true;
  r = await placeCall({ alive: () => alive, check: async () => "ok", connect });
  assert.equal(r.cancelled, false);
  assert.ok(r.call && dialled === 1);
  // no microphone: never dials
  r = await placeCall({ alive: () => true, check: async () => "denied", connect });
  assert.deepEqual([r.cancelled, r.mic, r.call, dialled], [false, "denied", null, 1]);
  // gone during connect(): hung up at once
  let n = 0;
  const made = [];
  r = await placeCall({ alive: () => n++ === 0, check: async () => "ok", connect: () => { const c = fakeCall(); made.push(c); return c; } });
  assert.equal(r.cancelled, true);
  assert.equal(made[0].hung, 1, "a call made as the panel left is disconnected");
}

// Front desk phase on a voice call: the Gather runs from the flow start until ask_account is left.
{
  const seq = (evs) => evs.reduce((d, e) => deskPhase(d, e), "none");
  assert.equal(seq([{ type: "handoff.requested" }]), "none");
  assert.equal(seq([{ type: "studio.started" }]), "gather");
  assert.equal(seq([{ type: "studio.started" }, { type: "studio.step", label: "Trigger -> ask_account" }]), "gather");
  assert.equal(seq([{ type: "studio.started" }, { type: "studio.step", label: "ask_account -> front_desk" }]), "speaking");
  assert.equal(seq([{ type: "studio.started" }, { type: "crm.lookup" }]), "speaking");
  assert.equal(seq([{ type: "studio.started" }, { type: "frontdesk.answered" }, { type: "studio.step", label: "front_desk -> say_summary" }]), "speaking");
  assert.equal(seq([{ type: "frontdesk.answered" }, { type: "studio.started" }]), "speaking", "a late flow start does not reopen the keypad");
  assert.equal(seq([{ type: "frontdesk.answered" }, { type: "studio.step", label: "retry -> ask_account" }]), "gather", "a retry reopens it");
}

// The recorded run (resting view): lines, lights and the latest step at a point in time.
{
  const items = [
    { at: 0, event: { type: "call.started", component: "voice-agent" } },
    { at: 900, line: { speaker: "patient", text: "I need to move my appointment." } },
    { at: 1500, event: { type: "verify.simulated", component: "verify" } },
    { at: 2000, line: { speaker: "agent", text: " " } },
    { at: 9000, event: { type: "handoff.requested", component: "handoff" } },
  ];
  const at = (t) => recordedState(items, t);
  assert.deepEqual(at(-1), { lines: [], litAt: {}, lastLine: null });
  assert.equal(at(1600).lines.length, 1, "blank lines are skipped and later lines are hidden");
  assert.equal(at(1600).litAt.verify, 1500);
  assert.equal(at(1600).lastLine, "Identity check (simulated Verify)");
  assert.equal(at(1600).litAt.handoff, undefined);
  assert.equal(at(9000).litAt.handoff, 9000);
  // The real capture: every line carries a time and both players can read it.
  const dir = join(root, "public", "replays", "twilio", "visitor-capture");
  const ev = JSON.parse(readFileSync(join(dir, "events.json"), "utf8"));
  const tr = JSON.parse(readFileSync(join(dir, "transcript.json"), "utf8"));
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  assert.equal(meta.title, "A recorded run of this demo");
  assert.ok(meta.duration_ms > 0);
  for (const x of [...ev, ...tr]) assert.ok(Number.isFinite(Date.parse(x.t)) && Number.isFinite(x.t_ms), "t and t_ms on every item");
  for (const want of ["verify.simulated", "booking.confirmed", "handoff.requested", "studio.started", "crm.lookup", "frontdesk.answered"]) {
    assert.ok(ev.some((e) => e.type === want), `capture has ${want}`);
  }
  assert.ok(!/\+?1?\d{10}|sent a (one-time )?code/i.test(JSON.stringify(tr)), "no phone numbers or texted codes in the transcript");
}

// ---- flow.ts: every arrow names its API, and each event lights the arrows it used ----
{
  const { EDGES, NODES, EDGE_BY_ID, edgesFor, captionFor, nodesOf, edgePath } = flow;
  const labels = EDGES.map((e) => e.label).join(" | ");
  for (const want of ["Access token", "sendMessage", "onMessageAdded", "messages.create", "device.connect", "TwiML webhook", "<Connect><ConversationRelay>",
    "WS setup, prompt, interrupt, end", "Memory recall", "Verify gate", "<Redirect>", "Gather digits", "Run Function", "tool calls"]) {
    assert.ok(labels.includes(want), `an arrow is labelled ${want}`);
  }
  assert.match(EDGE_BY_ID["e-verify"].detail, /simulated/, "Verify is labelled simulated");
  assert.match(EDGE_BY_ID["e-ws"].detail, /on_message_ready/);
  assert.match(EDGE_BY_ID["e-twiml"].detail, /status callbacks/);
  assert.match(EDGE_BY_ID["e-twiml"].detail, /Calls update/);
  assert.equal(NODES.agent.sub, "Agent Connect");
  for (const e of EDGES) {
    assert.ok(NODES[e.from] && NODES[e.to], `${e.id} joins two boxes`);
    const { pts, mid } = edgePath(e);
    assert.ok(pts.length >= 2 && Number.isFinite(mid.x) && Number.isFinite(mid.y), `${e.id} has a path`);
    for (const t of [e.label, e.detail]) assert.ok(!/—/.test(t) && !BANNED.test(t), `${e.id}: copy rules`);
  }
  const lit = (ev) => edgesFor(ev).sort();
  assert.deepEqual(lit({ type: "chat.message", label: "Visitor message" }), ["e-chat", "e-webhook"]);
  assert.deepEqual(lit({ type: "chat.message", label: "Ava reply" }), ["e-chat", "e-post"]);
  assert.deepEqual(lit({ type: "intent.classified" }), ["e-chat-turn"]);
  assert.deepEqual(lit({ type: "llm.first_token" }), ["e-model"]);
  assert.deepEqual(lit({ type: "tool.called", label: "find_slots" }), ["e-tools"]);
  assert.deepEqual(lit({ type: "tool.called", label: "send_verification_code" }), ["e-verify"]);
  assert.deepEqual(lit({ type: "verify.simulated" }), ["e-verify"]);
  assert.deepEqual(lit({ type: "call.started" }), ["e-call", "e-twiml"]);
  assert.deepEqual(lit({ type: "relay.message", payload: { kind: "setup" } }), ["e-connect", "e-ws"]);
  assert.deepEqual(lit({ type: "relay.message", payload: { kind: "prompt" } }), ["e-ws"]);
  assert.deepEqual(lit({ type: "voice.turn" }), ["e-model", "e-ws"]);
  assert.deepEqual(lit({ type: "memory.recalled" }), ["e-memory"]);
  assert.deepEqual(lit({ type: "call.limited" }), ["e-twiml"]);
  assert.deepEqual(lit({ type: "call.status", payload: { status: "completed" } }), ["e-twiml"]);
  assert.deepEqual(lit({ type: "call.ended", payload: { outcome: "handoff" } }), ["e-twiml", "e-ws"]);
  assert.deepEqual(lit({ type: "studio.redirect" }), ["e-redirect"]);
  assert.deepEqual(lit({ type: "studio.step", label: "Trigger -> ask_account" }), ["e-gather"]);
  assert.deepEqual(lit({ type: "studio.step", label: "ask_account -> front_desk" }), ["e-fn"]);
  assert.deepEqual(lit({ type: "crm.lookup" }), ["e-crm", "e-fn"]);
  assert.deepEqual(lit({ type: "turn.hop", payload: { kind: "total" } }), [], "timings light nothing");
  assert.deepEqual(lit({ type: "sms.sent" }), []);
  assert.deepEqual(nodesOf(["e-webhook"]).sort(), ["api", "conversations"]);
  // ---- one path at a time: chat or voice, shared boxes in the same place ----
  const { nodesIn, edgesIn, endsOf, VIEW } = flow;
  const ids = (xs) => xs.map((x) => x.id).sort();
  assert.deepEqual(ids(nodesIn("chat")), ["agent", "api", "chat", "conversations", "model", "tools", "verify"]);
  assert.deepEqual(ids(nodesIn("voice")), ["agent", "api", "function", "model", "orchestrator", "records", "relay", "studio", "tools", "verify", "voice", "voiceapp"]);
  assert.deepEqual(ids(edgesIn("chat")), ["e-chat", "e-chat-turn", "e-model", "e-post", "e-token", "e-tools", "e-verify", "e-webhook"]);
  assert.ok(!edgesIn("chat").some((e) => ["e-call", "e-ws", "e-redirect", "e-gather", "e-memory"].includes(e.id)), "no voice arrows on the chat path");
  assert.ok(!edgesIn("voice").some((e) => ["e-chat", "e-webhook", "e-post", "e-chat-turn"].includes(e.id)), "no chat arrows on the voice path");
  for (const m of ["chat", "voice", "voice-connect", "voice-talk", "voice-desk"]) {
    const here = new Set(nodesIn(m).map((n) => n.id));
    for (const e of edgesIn(m)) for (const n of endsOf(e, m)) assert.ok(here.has(n), `${m}: ${e.id} ends at a drawn box (${n})`);
    const ns = nodesIn(m);
    for (let i = 0; i < ns.length; i++) {
      const a = ns[i];
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= VIEW.w && a.y + a.h <= VIEW.h, `${m}: ${a.id} inside the view`);
      for (const b of ns.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        assert.ok(apart, `${m}: ${a.id} and ${b.id} do not overlap`);
      }
    }
  }
  const shared = nodesIn("chat").filter((n) => nodesIn("voice").includes(n)).map((n) => n.id).sort();
  assert.deepEqual(shared.length, 0, "chat draws its own compact grid, so boxes are per-path copies");
  assert.deepEqual(ids(nodesIn("chat")).filter((i) => ids(nodesIn("voice")).includes(i)), ["agent", "api", "model", "tools", "verify"]);
  assert.deepEqual(endsOf(EDGE_BY_ID["e-token"], "voice"), ["voice", "api"], "the token starts at Voice on the voice path");
  assert.deepEqual(nodesOf(["e-token"], "voice").sort(), ["api", "voice"]);
  assert.ok(NODES.chat.x === NODES.voice.x && NODES.chat.y === NODES.voice.y, "the browser box keeps its slot");
  assert.equal(captionFor({ type: "verify.simulated" }), "Verify gate passed (simulated: no code was sent)");
  for (const type of ["chat.message", "relay.message", "call.limited", "studio.redirect", "crm.lookup", "memory.saved"]) {
    const c = captionFor({ type, payload: {} });
    assert.ok(c && !/—/.test(c) && !BANNED.test(c), `${type}: caption`);
  }
}

// ---- code: short pseudocode per step; each step names the Twilio API it claims on a highlighted line ----
{
  const { PSEUDO, PSEUDO_BY_ID } = pseudo;
  for (const st of PSEUDO) {
    assert.ok(st.lines.length >= 3 && st.lines.length <= 12, `${st.id}: 3 to 12 lines`);
    for (const l of st.lines) {
      assert.ok(l.t.length <= 66, `${st.id}: line fits the panel: ${l.t}`);
      assert.ok(!/\u2014/.test(l.t) && !BANNED.test(l.t), `${st.id}: copy rules`);
      assert.equal(codemap.tokenize(l.t, "python").map((t) => t[1]).join(""), l.t, "tokenizes back to itself");
    }
    const hot = st.lines.filter((l) => l.tw).map((l) => l.t).join("\n");
    for (const api of st.apis) assert.ok(hot.includes(api), `${st.id}: a highlighted line names ${api}`);
    if (!st.apis.length) assert.equal(hot, "", `${st.id}: no Twilio API claimed, nothing highlighted`);
    assert.ok(!BANNED.test(st.title) && !/\u2014/.test(st.title));
  }
  for (const [id, want] of [["chat-webhook", "onMessageAdded"], ["chat-reply", "messages.create"], ["twiml", "<ConversationRelay>"],
    ["agent-connect", "on_message_ready"], ["relay", "interrupt"], ["relay-end", "handoffData"], ["redirect", "<Redirect>"]]) {
    assert.ok(PSEUDO_BY_ID[id].apis.includes(want), `${id} claims ${want}`);
  }
  const events = [
    { type: "chat.message", label: "Visitor message" }, { type: "chat.message", label: "Ava reply" }, { type: "intent.classified" },
    { type: "llm.first_token", payload: { channel: "chat" } }, { type: "llm.first_token", payload: { channel: "voice" } },
    { type: "tool.called", label: "find_slots" }, { type: "tool.called", label: "send_verification_code" }, { type: "tool.called", label: "send_confirmation" },
    { type: "verify.simulated" }, { type: "booking.confirmed" }, { type: "handoff.requested" }, { type: "call.started" }, { type: "tac.session" },
    { type: "relay.message", payload: { kind: "setup" } }, { type: "relay.message", payload: { kind: "end" } }, { type: "call.limited" },
    { type: "memory.recalled" }, { type: "voice.turn" }, { type: "voice.interrupt" }, { type: "call.ended", payload: { outcome: "handoff" } },
    { type: "studio.redirect" }, { type: "studio.started" }, { type: "studio.step", label: "Trigger -> ask_account" },
    { type: "studio.step", label: "ask_account -> front_desk" }, { type: "studio.step", label: "front_desk -> route_by_tier" },
    { type: "studio.step", label: "route_by_tier -> say_summary" }, { type: "crm.lookup" }, { type: "frontdesk.answered" },
  ];
  for (const e of events) {
    const ids = codemap.codeFor(e);
    assert.ok(ids.length > 0, `${e.type} ${e.label ?? ""} shows a step`);
    for (const id of ids) assert.ok(PSEUDO_BY_ID[id], `${e.type}: step ${id} exists`);
  }
  assert.deepEqual(codemap.codeFor({ type: "chat.message", label: "Visitor message" }), ["chat-webhook"]);
  assert.deepEqual(codemap.codeFor({ type: "verify.simulated" }), ["verify"]);
  assert.deepEqual(codemap.codeFor({ type: "studio.redirect" }), ["redirect"]);
  assert.deepEqual(codemap.codeFor({ type: "turn.hop" }), []);
  assert.deepEqual(codemap.codeFor({ type: "call.ended", payload: { outcome: "completed" } }), []);
  // the reducer keeps only the latest turn's steps, newest shown
  let c = codemap.initialCode();
  assert.deepEqual(c.steps, ["token"]);
  c = codemap.codeReducer(c, { type: "chat.message", label: "Visitor message" }, 1);
  c = codemap.codeReducer(c, { type: "tool.called", label: "find_slots" }, 2);
  c = codemap.codeReducer(c, { type: "tool.called", label: "hold_slot" }, 3);
  c = codemap.codeReducer(c, { type: "chat.message", label: "Ava reply" }, 4);
  assert.deepEqual(c, { steps: ["chat-webhook", "tools", "chat-reply"], cur: "chat-reply", at: 4 });
  assert.equal(codemap.codeReducer(c, { type: "turn.hop" }, 5), c, "an event with no step changes nothing");
  c = codemap.codeReducer(c, { type: "chat.message", label: "Visitor message" }, 6);
  assert.deepEqual(c.steps, ["chat-webhook"], "a new message starts a new turn");
  assert.ok(codemap.startsTurn({ type: "relay.message", payload: { kind: "prompt" } }));
  assert.ok(!codemap.startsTurn({ type: "relay.message", payload: { kind: "setup" } }));
  assert.ok(!codemap.startsTurn({ type: "chat.message", label: "Ava reply" }));
}

// ---- latency: measured numbers only, per turn ----
{
  const { initialLatency, latencyReducer, turnSummary, fmtMs } = lat;
  assert.equal(fmtMs(4.04), "4.0 ms");
  assert.equal(fmtMs(812.4), "812 ms");
  assert.equal(fmtMs(2412), "2.4 s");
  const hop = (kind, ms, channel = "chat", count) => ({ type: "turn.hop", label: kind, payload: { kind, latency_ms: ms, channel, ...(count ? { count } : {}) } });
  const run = (evs, s = initialLatency()) => evs.reduce((acc, e) => latencyReducer(acc, e), s);
  let s = run([
    { type: "chat.message", label: "Visitor message" },
    hop("agent_start", 12.3), hop("first_token", 812), hop("model", 4100, "chat", 3), hop("tools", 45.2, "chat", 12), hop("post", 210), hop("total", 5230),
  ]);
  assert.equal(s.cur.n, 1);
  assert.deepEqual(Object.fromEntries(Object.entries(s.cur.hops).map(([k, v]) => [k, v.text])), {
    "e-webhook": "to agent 12 ms", "e-model": "first token 812 ms", "e-tools": "12 calls, 45 ms", "e-post": "post 210 ms",
  });
  assert.equal(turnSummary(s.cur), "Turn 1: 5.2 s on the server (webhook to reply posted; model 4.1 s in 3 rounds; tools 45 ms)");
  s = latencyReducer(s, { type: "browser.roundtrip", ms: 6020 });
  assert.equal(s.cur.browser, 6020);
  assert.match(turnSummary(s.cur), /, 6\.0 s in your browser$/);
  // the next message starts a new turn; the last one is kept for display until hops arrive
  s = latencyReducer(s, { type: "chat.message", label: "Visitor message" });
  assert.equal(s.cur.n, 2);
  assert.deepEqual(s.cur.hops, {});
  assert.equal(s.last.n, 1);
  // a reply seen before the poll saw its turn start waits for that turn
  s = latencyReducer(s, { type: "browser.roundtrip", ms: 900 });
  assert.equal(s.cur.browser, 900);
  s = latencyReducer(s, { type: "browser.roundtrip", ms: 700 });
  assert.equal(s.pending, 700);
  s = latencyReducer(s, { type: "chat.message", label: "Visitor message" });
  assert.equal(s.cur.browser, 700);
  assert.equal(s.pending, null);
  // a call turn: prompt to agent on the WebSocket arrow, no invented speech numbers
  s = run([{ type: "relay.message", payload: { kind: "prompt" } }, hop("agent_start", 6, "voice"), hop("first_token", 990, "voice"), hop("total", 3100, "voice"),
    { type: "crm.lookup", payload: { latency_ms: 3.2 } }]);
  assert.equal(s.cur.channel, "voice");
  assert.equal(s.cur.hops["e-ws"].text, "prompt to agent 6.0 ms");
  assert.equal(s.cur.hops["e-crm"].text, "lookup 3.2 ms");
  assert.equal(Object.keys(s.cur.hops).sort().join(), "e-crm,e-model,e-ws");
  assert.match(turnSummary(s.cur), /prompt to last token/);
  // nothing measured: nothing shown; a hop without a number is ignored
  assert.equal(turnSummary(initialLatency().cur), null);
  assert.equal(run([{ type: "turn.hop", payload: { kind: "total", channel: "chat" } }]).cur.server, null);
  assert.equal(run([{ type: "crm.lookup", payload: { status: 401 } }]).cur.hops["e-crm"], undefined);
  for (const t of [turnSummary(run([hop("total", 10)]).cur)]) assert.ok(!/—/.test(t) && !BANNED.test(t));

  // the calculator: one row per hop, measured rows add up to the total, Twilio's own hops shown as not measured
  const { turnBreakdown } = lat;
  assert.equal(turnBreakdown(initialLatency().cur), null);
  let b = turnBreakdown(latencyReducer(run([
    { type: "chat.message", label: "Visitor message" },
    hop("agent_start", 12), hop("first_token", 812), hop("model", 4100, "chat", 3), hop("tools", 45, "chat", 12), hop("post", 210), hop("total", 5230),
  ]), { type: "browser.roundtrip", ms: 6000 }).cur);
  assert.deepEqual(b.rows.map((r) => [r.label, r.ms]), [
    ["Twilio and network, both ways (browser total minus server)", 770],
    ["Webhook to agent", 12], ["Model, first output", 800], ["Tool calls (12)", 45],
    ["Model, rest of reply, 2 more rounds", 3300], ["Reply posted (messages.create)", 210], ["Other server work", 863],
  ]);
  assert.equal(b.total, 6000);
  assert.equal(b.rows.reduce((a, r) => a + r.ms, 0), 6000);
  b = turnBreakdown(run([{ type: "relay.message", payload: { kind: "prompt" } },
    hop("agent_start", 12, "voice"), hop("first_token", 420, "voice"), hop("model", 1100, "voice", 1), hop("tools", 265, "voice", 3), hop("total", 1400, "voice")]).cur);
  assert.equal(b.rows[0].ms, null);
  assert.equal(b.rows.at(-1).ms, null);
  assert.equal(b.rows.filter((r) => r.ms !== null).reduce((a, r) => a + r.ms, 0), 1400);
  assert.equal(b.totalLabel, "On the server, prompt to last token");
  for (const r of b.rows) assert.ok(!/—/.test(r.label) && !BANNED.test(r.label));
}

// ---- suggested replies follow the conversation ----
{
  const real1 = "Sure, Maria. I checked Dr. X at Lakeshore North for early next week, and these morning times are open on Monday, November 16:\n1. 8:00 AM\n2. 8:20 AM\n3. 9:00 AM\n\nWhich one works for you? Your $25 copay stays the same.";
  const real2 = "Tuesday has openings at 8:00 AM or 8:20 AM with Dr. X at Lakeshore North. Which one works for you?";
  assert.deepEqual(sug.offeredTimes(real1), ["Monday at 8:00 AM", "Monday at 8:20 AM", "Monday at 9:00 AM"]);
  assert.deepEqual(sug.offeredTimes(real2), ["Tuesday at 8:00 AM", "Tuesday at 8:20 AM"]);
  assert.deepEqual(sug.offeredTimes("Monday at 9 a.m. or Wednesday at 2:40 PM, which works best?"), ["Monday at 9 AM", "Wednesday at 2:40 PM"]);
  // live run 2026-11-15: the current visit is named first; only the listed openings are offers
  const real3 = "Your follow-up is Wednesday, November 18 at 3:40 PM with Dr. X at Lakeshore North. I checked and Dr. X has these morning openings on Monday, November 16 at Lakeshore North:\n1. 10:40 AM\n2. 11:00 AM\n3. 11:40 AM\n\nWhich one works for you? Your $25 copay stays the same.";
  assert.deepEqual(sug.offeredTimes(real3), ["Monday at 10:40 AM", "Monday at 11:00 AM", "Monday at 11:40 AM"]);
  assert.deepEqual(sug.offeredTimes("Your visit is Wednesday at 3:40 PM. I can do Monday at 9:00 AM or Tuesday at 1:20 PM. Which works?"), ["Monday at 9:00 AM", "Tuesday at 1:20 PM"]);
  const greet = "Hi Maria, it's Ava at Lakeshore Family Health. See you Thursday at 2:40 PM with Dr. X. Need to move it? I can help right here.";
  const texts = (o) => sug.chatSuggestions({ confirmed: false, handoff: false, voiceOk: true, ...o }).map((x) => x.text);
  assert.equal(sug.chatStage({ lastAva: greet, confirmed: false, handoff: false }), "start", "the greeting names a time but offers none");
  assert.deepEqual(texts({ lastAva: greet }), [sug.MOVE, sug.WHEN, sug.MEDICAL]);
  assert.deepEqual(texts({ lastAva: real1 }), ["Monday at 8:00 AM works", "Monday at 8:20 AM works", sug.OTHER_DAY]);
  assert.deepEqual(texts({ lastAva: "Should I go ahead and move your visit?" }), [sug.YES, sug.NO]);
  const after = sug.chatSuggestions({ lastAva: "You're all set for Monday at 8:20 AM. Anything else?", confirmed: true, handoff: false, voiceOk: true });
  assert.deepEqual(after.map((x) => x.text), [sug.WHEN, sug.MEDICAL, "Try it by voice"]);
  assert.equal(after[2].kind, "voice");
  assert.ok(!texts({ lastAva: "x", confirmed: true, voiceOk: false }).includes("Try it by voice"), "no voice bubble when calls are paused");
  assert.deepEqual(texts({ lastAva: "I've passed your question to the front desk.", confirmed: true, handoff: true }), [sug.WHEN, "Try it by voice"]);
  // calls: from events only
  assert.equal(sug.callStage({ offered: true, held: false, confirmed: false, handoff: false }), "offered");
  assert.equal(sug.callStage({ offered: true, held: true, confirmed: false, handoff: false }), "confirm");
  assert.equal(sug.callStage({ offered: true, held: true, confirmed: true, handoff: true }), "handedoff");
  for (const st of ["start", "offered", "confirm", "booked", "handedoff"]) {
    const all = [...sug.spokenSuggestions(st), ...sug.chatSuggestions({ lastAva: "", confirmed: st === "booked", handoff: st === "handedoff", voiceOk: true }).map((x) => x.text)];
    assert.ok(all.length > 0);
    for (const t of all) assert.ok(!/—/.test(t) && !BANNED.test(t), `copy: ${t}`);
  }
}

console.log("health app: steps, front desk, recorded run, flow, code excerpts, latency and suggestion cases passed");

// ---- call stage: forward only, one step at a time, each held STAGE_HOLD_MS; a new call starts over ----
{
  const H = flow.STAGE_HOLD_MS;
  let s = flow.stepStage(flow.initialStageTrack, { "e-model": 5 }, 10);
  assert.equal(s.shown, "voice-connect", "before any call the voice view stays on stage 1");
  s = flow.stepStage(s, { "e-call": 100, "e-twiml": 100 }, 100);
  assert.equal(s.shown, "voice-connect");
  s = flow.stepStage(s, { "e-ws": 300, "e-connect": 300 }, 300);
  assert.equal(s.shown, "voice-connect", "stage 2 waits for stage 1's hold");
  assert.equal(s.target, "voice-talk");
  s = flow.stepStage(s, {}, 100 + H); // a new turn cleared the arrows: still moves on, never back
  assert.equal(s.shown, "voice-talk");
  s = flow.stepStage(s, { "e-twiml": 100 + H + 50 }, 100 + H + 50); // a status callback (stage 1 arrow)
  assert.equal(s.shown, "voice-talk", "a stage 1 arrow mid-call never pulls the picture back");
  s = flow.stepStage(s, { "e-redirect": 100 + H + 60, "e-ws": 100 + H + 60 }, 100 + H + 60);
  assert.equal(s.shown, "voice-talk", "stage 3 waits for stage 2's hold");
  s = flow.stepStage(s, {}, 100 + 2 * H);
  assert.equal(s.shown, "voice-desk");
  // Jumping from stage 1 straight to stage 3 still shows stage 2 for its hold.
  let j = flow.stepStage(flow.initialStageTrack, { "e-call": 0 }, 0);
  j = flow.stepStage(j, { "e-redirect": 10 }, H);
  assert.equal(j.shown, "voice-talk");
  j = flow.stepStage(j, {}, 2 * H);
  assert.equal(j.shown, "voice-desk");
  const n = flow.stepStage(s, { "e-call": 9e9 }, 9e9);
  assert.equal(n.shown, "voice-connect", "a new call starts over at stage 1");
  assert.equal(flow.stepStage(n, {}, 9e9 + 1), n, "no change returns the same track");
  // A stage still drawing its own arrows waits for them, up to STAGE_MAX_HOLD_MS.
  let b = flow.stepStage(flow.initialStageTrack, { "e-call": 0 }, 0);
  b = flow.stepStage(b, { "e-call": 0, "e-connect": 3000, "e-ws": 3000 }, H);
  assert.equal(b.shown, "voice-connect", "stage 1 arrows still glowing hold the picture");
  b = flow.stepStage(b, { "e-call": 0, "e-connect": 3000, "e-ws": 3000 }, 3000 + flow.LIT_MS);
  assert.equal(b.shown, "voice-talk", "moves once they finish");
  let c = flow.stepStage(flow.initialStageTrack, { "e-call": 0 }, 0);
  c = flow.stepStage(c, { "e-call": 0, "e-twiml": flow.STAGE_MAX_HOLD_MS - 100, "e-ws": 10 }, flow.STAGE_MAX_HOLD_MS);
  assert.equal(c.shown, "voice-talk", "never held past STAGE_MAX_HOLD_MS");
  console.log("call stage pacing ok");
}

// ---- Ava asks which day before offering times: the bubbles answer that question ----
{
  const ask = "Yes, I can help you move it. Your visit is today at 4:40 PM.\n\nDo you want a time later today, tomorrow afternoon, or another day this week?";
  assert.deepEqual(sug.chatSuggestions({ lastAva: ask, confirmed: false, handoff: false, voiceOk: true }).map((x) => x.text), [sug.TOMORROW, sug.OTHER_DAY]);
  console.log("asks-when bubbles ok");
}
