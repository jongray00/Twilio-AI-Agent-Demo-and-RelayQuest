// Tests app/twilio/(visitor)/game/progress.ts (pure game progress + persistence). Compiles with tsc into a temp dir.
// Run: node scripts/test-game-progress.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const out = mkdtempSync(join(tmpdir(), "game-test-"));
execFileSync(join(root, "node_modules", ".bin", "tsc"), [
  join(root, "app", "twilio", "(visitor)", "game", "progress.ts"),
  join(root, "app", "twilio", "(visitor)", "game", "FinalePrompts.ts"),
  join(root, "app", "twilio", "(visitor)", "game", "keys.ts"),
  join(root, "app", "twilio", "(visitor)", "call-controls", "devices.ts"),
  join(root, "app", "twilio", "(visitor)", "app", "voice.ts"),
  "--outDir", out, "--rootDir", root, "--module", "esnext", "--moduleResolution", "bundler", "--target", "es2020", "--skipLibCheck",
], { stdio: "inherit" });

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
for (const f of walk(out).filter((n) => n.endsWith(".js"))) {
  const src = readFileSync(f, "utf8");
  writeFileSync(f, src.replace(/(from\s+")(\.{1,2}\/[^"]+?)(")/g, (m, a, p, c) => (p.endsWith(".js") ? m : `${a}${p}.js${c}`)));
}
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const gameDir = join(out, "app", "twilio", "(visitor)", "game");
const P = await import(pathToFileURL(join(gameDir, "progress.js")).href);
const C = await import(pathToFileURL(join(gameDir, "content.js")).href);
const F = await import(pathToFileURL(join(gameDir, "FinalePrompts.js")).href);
const V = await import(pathToFileURL(join(out, "app", "twilio", "(visitor)", "app", "voice.js")).href);
const K = await import(pathToFileURL(join(gameDir, "keys.js")).href);
const CC = await import(pathToFileURL(join(out, "app", "twilio", "(visitor)", "call-controls", "devices.js")).href);
const { initialGame, answer, progressLabel, milestone, ackMilestone, completeExtra, loadGame, saveGame, GAME_KEY, ZONE_ORDER } = P;

assert.equal(GAME_KEY, "lakeshore.game");
assert.deepEqual(ZONE_ORDER, ["relay", "agent", "desk", "library"]);
assert.equal(C.ZONES.length, 4);
C.ZONES.forEach((z, i) => assert.equal(z.id, ZONE_ORDER[i], "content zones follow the town order"));

const s0 = initialGame();
assert.equal(s0.zone, 0);
assert.deepEqual(s0.answered, {});
assert.deepEqual(s0.badges, []);
assert.deepEqual(s0.extras, []);
assert.equal(s0.finale, "locked");
assert.equal(progressLabel(s0), "Zone 1 of 4");

const qs = (zone) => C.ZONES.find((z) => z.id === zone).questions.map((q) => q.id);
const clear = (s, zone) => qs(zone).reduce((acc, id) => answer(acc, zone, id, true), s);

// 1. Wrong answers never advance (and change nothing at all).
{
  let s = initialGame();
  for (const id of qs("relay")) {
    const next = answer(s, "relay", id, false);
    assert.deepEqual(next, s, "wrong answer changes nothing");
    s = next;
  }
  assert.equal(s.zone, 0);
}

// 2. A zone opens after its one main question is correct.
{
  const [q1] = qs("relay");
  assert.equal(qs("relay").length, 1);
  let s = answer(initialGame(), "relay", q1, false);
  assert.equal(s.zone, 0, "a wrong answer keeps the gate shut");
  s = answer(s, "relay", q1, true);
  assert.equal(s.zone, 1, "the one main question opens the zone");
  assert.equal(s.answered[q1], true);
  s = answer(s, "relay", q1, true);
  assert.equal(s.zone, 1, "answering the same question twice does not count twice");
  assert.equal(progressLabel(s), "Zone 2 of 4");
  assert.deepEqual(s.badges, [C.ZONES[0].badge], "zone badge awarded");
  // answering a later zone's questions does not skip the current one
  let t = clear(initialGame(), "agent");
  assert.equal(t.zone, 0, "later zone cannot open before the current one");
  t = clear(t, "relay");
  assert.equal(t.zone, 2, "earlier answers count once the path reaches them");
}

// 3. Extras never change zone, and are not counted in progress.
{
  let s = clear(initialGame(), "relay");
  const before = s.zone;
  for (const ex of C.EXTRAS) {
    if (ex.question) s = answer(s, ex.zone, ex.question.id, true);
    s = completeExtra(s, ex.id);
  }
  assert.equal(s.zone, before, "extras never change zone");
  assert.equal(progressLabel(s), "Zone 2 of 4");
  assert.equal(s.extras.length, C.EXTRAS.length);
  const again = completeExtra(s, C.EXTRAS[0].id);
  assert.equal(again.extras.length, C.EXTRAS.length, "extra counted once");
  // an extra question answered for the current zone does not open it
  let u = initialGame();
  const exRelay = C.EXTRAS.find((e) => e.zone === "relay" && e.question);
  if (exRelay) {
    u = answer(u, "relay", exRelay.question.id, true);
    assert.equal(u.zone, 0, "extra question is not a main question");
    for (const m of exRelay.more ?? []) u = answer(u, "relay", m.id, true);
    assert.equal(u.zone, 0, "deeper extra questions are not main questions either");
  }
}

// 4. Halfway fires once, right after zone 2 opens; recap when zone 4 opens.
{
  let s = initialGame();
  s = clear(s, "relay");
  assert.equal(milestone(s), null);
  s = clear(s, "agent");
  assert.equal(s.zone, 2);
  assert.equal(milestone(s), "halfway");
  s = ackMilestone(s, "halfway");
  assert.equal(milestone(s), null, "halfway fires once");
  s = completeExtra(s, C.EXTRAS[0].id);
  assert.equal(milestone(s), null, "still once after other changes");
  s = clear(s, "desk");
  assert.equal(milestone(s), null);
  assert.equal(s.finale, "locked");
  s = clear(s, "library");
  assert.equal(s.zone, 4);
  assert.equal(progressLabel(s), "All zones open");
  assert.equal(s.finale, "ready", "finale opens with zone 4");
  assert.equal(milestone(s), "recap");
  s = ackMilestone(s, "recap");
  assert.equal(milestone(s), null);
  for (const z of C.ZONES) assert.ok(s.badges.includes(z.badge), "every zone badge awarded");
  assert.ok(s.badges.includes(C.EXTRAS[0].badge), "extra badge awarded");
  // the zone cannot go past 4
  assert.equal(answer(s, "library", qs("library")[0], true).zone, 4);
}

// 4b. Halfway is not skipped when zone 3 opens before the banner is acknowledged.
{
  let s = ["relay", "agent", "desk"].reduce((acc, z) => clear(acc, z), initialGame());
  assert.equal(s.zone, 3);
  assert.equal(milestone(s), "halfway", "halfway still fires at zone 3 if never shown");
  s = ackMilestone(s, "halfway");
  assert.equal(milestone(s), null);
  s = clear(s, "library");
  assert.equal(milestone(s), "recap");
  let t = ["relay", "agent", "desk", "library"].reduce((acc, z) => clear(acc, z), initialGame());
  assert.equal(milestone(t), "halfway", "both pending: halfway first");
  t = ackMilestone(t, "halfway");
  assert.equal(milestone(t), "recap", "then recap");
}

// 5. Restore from saved state (and survive junk or missing storage).
{
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  let s = clear(clear(initialGame(), "relay"), "agent");
  s = completeExtra(s, C.EXTRAS[0].id);
  saveGame(s, store);
  assert.ok(mem.has("lakeshore.game"));
  const back = loadGame(store);
  assert.deepEqual(back, s, "round trip");
  assert.equal(progressLabel(back), "Zone 3 of 4");

  mem.set("lakeshore.game", "{not json");
  assert.equal(loadGame(store), null, "junk is ignored");
  mem.set("lakeshore.game", JSON.stringify({ zone: 9, answered: [], badges: "x" }));
  const fixed = loadGame(store);
  assert.ok(fixed === null || (fixed.zone >= 0 && fixed.zone <= 4), "out of range zone is not trusted");
  mem.set("lakeshore.game", JSON.stringify({ zone: 2, answered: {}, badges: [], extras: [], finale: "weird" }));
  assert.equal(loadGame(store).finale, "locked", "unknown finale falls back");

  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.equal(loadGame(broken), null, "throwing storage does not throw");
  assert.doesNotThrow(() => saveGame(s, broken));
  assert.equal(loadGame(), null, "no window in node: null");
}

// 6. Content (Task 14): counts, valid answers, copy rules, credit.
{
  const allQuestions = [
    ...C.ZONES.flatMap((z) => z.questions),
    ...C.EXTRAS.flatMap((e) => [e.question, ...(e.more ?? [])].filter(Boolean)),
  ];
  for (const z of C.ZONES) {
    assert.equal(z.questions.length, 1, `${z.id} has exactly 1 main question`);
    assert.ok(z.character && z.building && z.component && z.unlockLine && z.badge, `${z.id} has its labels`);
    assert.ok(z.intro.length >= 2 && z.intro.length <= 3, `${z.id} intro is 2 or 3 lines`);
    assert.ok(
      C.EXTRAS.some((e) => e.zone === z.id && e.question),
      `${z.id} has one deeper extra question`,
    );
  }
  const studio = C.EXTRAS.find((e) => e.id === "studio");
  assert.ok(studio && studio.question, "Studio Workshop extra with a question");
  assert.ok(studio.lines.join(" ").includes("run-conversation-relay"), "Studio Workshop names the widget type");
  const ids = allQuestions.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, "question ids are unique");
  for (const x of allQuestions) {
    for (const t of [x.prompt, ...x.choices, x.hint]) {
      assert.ok(!/the (tower|house|gate|library)/i.test(t), `${x.id} names a component by metaphor: ${t}`);
    }
  }
  for (const x of allQuestions) {
    assert.ok(x.prompt.trim().length > 0, `${x.id} prompt`);
    assert.ok(x.choices.length >= 3 && x.choices.length <= 4, `${x.id} has 3 or 4 choices`);
    assert.ok(x.choices.every((c) => c.trim().length > 0), `${x.id} choices non-empty`);
    assert.ok(Number.isInteger(x.correct) && x.correct >= 0 && x.correct < x.choices.length, `${x.id} correct index valid`);
    assert.ok(x.hint.trim().length > 0, `${x.id} hint`);
    assert.ok(x.explain.trim().length > 0, `${x.id} explanation`);
    assert.ok(!/placeholder/i.test(JSON.stringify(x)), `${x.id} is real content`);
  }
  // Two layers per concept: plain words for anyone, then Twilio's own terms.
  for (const z of C.ZONES) {
    assert.ok(z.lesson?.plain?.trim() && z.lesson?.technical?.trim(), `${z.id} intro has plain and technical lines`);
    for (const x of z.questions) {
      assert.ok(x.plain?.trim().length > 0, `${x.id} has a plain-words explanation`);
      assert.ok(x.explain?.trim().length > 0, `${x.id} has a technical explanation`);
      assert.notEqual(x.plain, x.explain, `${x.id} plain and technical differ`);
    }
  }
  for (const x of allQuestions) assert.ok(x.plain?.trim().length > 0, `${x.id} plain line`);
  assert.ok(new Set(allQuestions.map((x) => x.correct)).size >= 3, "right answers are not always in the same slot");
  // Choice length must not give the answer away.
  const longestRight = allQuestions.filter((x) =>
    x.choices.every((c, i) => i === x.correct || c.length < x.choices[x.correct].length));
  assert.ok(
    longestRight.length <= allQuestions.length / 3,
    `right answer is the strictly longest choice in ${longestRight.length} of ${allQuestions.length}: ${longestRight.map((x) => x.id).join(", ")}`,
  );
  // Fix round 1: these explanations stay one short sentence.
  for (const id of ["relay-x", "relay-2", "desk-x"]) {
    const x = allQuestions.find((qq) => qq.id === id);
    assert.equal((x.explain.match(/[.!?](\s|$)/g) ?? []).length, 1, `${id} explanation is one sentence`);
    assert.ok(x.explain.split(/\s+/).length <= 22, `${id} explanation is short`);
  }

  assert.ok(C.RECAP, "RECAP exported");
  for (const z of C.ZONES) assert.ok((C.RECAP[z.id] ?? "").trim().length > 0, `recap line for ${z.id}`);
  assert.equal(Object.keys(C.RECAP).length, C.ZONES.length, "one recap line per zone");
  assert.ok(C.MILESTONES?.halfway?.title && C.MILESTONES?.recap?.title, "milestone copy exported");
  assert.equal(C.CREDIT, "Inspired by TwilioQuest.", "credit line");

  const strings = [];
  const collect = (v) => {
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") Object.values(v).forEach(collect);
  };
  for (const [name, v] of Object.entries(C)) if (name !== "CREDIT") collect(v);
  assert.ok(strings.length > 100, "collected the content strings");
  for (const s of strings) {
    assert.ok(!s.includes("—"), `no em dash: ${s}`);
    assert.ok(!/\b(just|simply|easy|easily|straightforward)\b/i.test(s), `no banned word: ${s}`);
    assert.ok(!/twilio\s*quest/i.test(s), `TwilioQuest only in the credit: ${s}`);
    assert.ok(!/Conversation Relay widget/.test(s), `one spelling, "ConversationRelay widget": ${s}`);
  }
  for (const s of strings) assert.ok(!/AI Agent's server/i.test(s), `ambiguous "AI Agent's server": ${s}`);
  // Teaching content is general: no demo-specific wording in any visitor-visible content string.
  for (const s of strings) assert.ok(!/demo|lakeshore|maria|clinic|simulated/i.test(s), `demo-specific wording: ${s}`);
  // Across the game's source files, the name appears once: the CREDIT constant.
  const gameSrc = join(root, "app", "twilio", "(visitor)", "game");
  const hits = walk(gameSrc)
    .filter((f) => /\.(ts|tsx|css)$/.test(f))
    .flatMap((f) => (readFileSync(f, "utf8").match(/TwilioQuest/g) ?? []).map(() => f));
  assert.equal(hits.length, 1, `"TwilioQuest" appears once in the game source: ${hits.join(", ")}`);
  // The game teaches any AI agent build: Verify (the clinic demo's identity check) is not part of it anywhere.
  const verifyHits = walk(gameSrc).filter((f) => /\.(ts|tsx|css)$/.test(f) && /verif/i.test(readFileSync(f, "utf8")));
  assert.deepEqual(verifyHits, [], "no Verify in the game source");
}

// 7. Finale (Task 15): persistence, prompts, lights, recorded call schedule, keys.
{
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const cleared = { zone: 4, answered: {}, badges: [], extras: [], finale: "calling" };
  mem.set("lakeshore.game", JSON.stringify(cleared));
  assert.equal(loadGame(store).finale, "ready", "calling without an active call restores to ready");
  mem.set("lakeshore.game", JSON.stringify({ ...cleared, finale: "done" }));
  assert.equal(loadGame(store).finale, "done", "done is kept");
  assert.equal(P.settleFinale({ ...cleared }, false).finale, "ready", "settleFinale: no live call");
  assert.equal(P.settleFinale({ ...cleared }, true).finale, "calling", "settleFinale: live call kept");
  assert.equal(P.settleFinale({ ...cleared, finale: "done" }, false).finale, "done");
  assert.equal(P.setFinale({ ...cleared, finale: "ready" }, "calling").finale, "calling");
  assert.equal(P.setFinale(initialGame(), "calling").finale, "locked", "a locked phone box cannot call");

  assert.deepEqual(F.FINALE_PROMPTS.map((p) => p.text), [
    "Ask the AI Agent to change something for you, like moving your appointment.",
    "Pick a time.",
    "Now ask something only a person should answer, like a medical question.",
    "Enter your account number for the Human Agent's desk.",
  ], "prompt copy and order are exact");

  let f = F.initialPrompts();
  assert.equal(F.currentPrompt(f), 0);
  const step = (type, label) => (f = F.promptReducer(f, { type, label }));
  step("voice.turn");
  assert.equal(F.currentPrompt(f), 0, "a greeting does not advance");
  step("tool.called", "list_appointments");
  assert.equal(F.currentPrompt(f), 0, "a lookup does not advance");
  step("tool.called", "find_slots");
  assert.equal(F.currentPrompt(f), 1, "asking to move it advances");
  step("verify.simulated");
  assert.equal(F.currentPrompt(f), 1, "the backend's simulated check is invisible to the game");
  step("booking.confirmed");
  assert.equal(F.currentPrompt(f), 2);
  step("handoff.requested");
  assert.equal(F.currentPrompt(f), 3);
  assert.equal(f.keypad, false);
  step("studio.started");
  assert.equal(f.keypad, true, "the front desk flow opens on the account number Gather: keypad at once");
  f = { ...f, keypad: false };
  step("studio.step", "ask_account -> ask_account_retry");
  assert.equal(f.keypad, true, "the Gather shows the keypad");
  step("frontdesk.answered");
  assert.equal(f.keypad, false);
  assert.equal(F.currentPrompt(f), -1, "all prompts done");

  // Off script: the medical question first. The first prompt waits; the later one is still marked.
  let g = F.initialPrompts();
  g = F.promptReducer(g, { type: "handoff.requested" });
  assert.equal(F.currentPrompt(g), 0, "waits on the first prompt");
  assert.ok(g.done.includes("medical"));
  assert.doesNotThrow(() => F.promptReducer(g, { type: "nonsense" }));
  assert.equal(F.promptReducer(g, { type: "nonsense" }), g, "unknown events change nothing");

  assert.deepEqual(F.zonesFor({ type: "voice.turn" }), ["relay", "agent"]);
  assert.deepEqual(F.zonesFor({ type: "verify.simulated" }), [], "no town zone lights for the identity check");
  assert.deepEqual(F.zonesFor({ type: "crm.lookup" }), ["desk"], "two components, one zone");
  assert.deepEqual(F.zonesFor({ type: "memory.recalled" }), ["library"]);
  assert.deepEqual(F.zonesFor({ type: "audit.written" }), []);

  const sched = F.replaySchedule(
    [
      { t: "2026-11-14T22:51:10.000Z", type: "call.started" },
      { t: "2026-11-14T22:51:11.000Z", type: "voice.turn" },
      { t: "2026-11-14T22:52:11.000Z", type: "verify.checked" },
    ],
    [{ t: "2026-11-14T22:51:10.500Z", speaker: "patient", text: "Hi" }],
    3000,
  );
  assert.deepEqual(sched.map((x) => x.at), [0, 500, 1000, 4000], "gaps are capped, order kept");
  assert.equal(sched[1].line?.text, "Hi");
  assert.equal(sched[3].event?.type, "verify.checked");
  assert.deepEqual(F.promptReducer(F.initialPrompts(), { type: "verify.checked" }).done, [], "a recorded identity check advances no prompt");

  const strs = [...F.FINALE_PROMPTS.map((p) => p.text), ...Object.values(F.FINALE_COPY)];
  for (const s of strs) {
    assert.ok(!s.includes("\u2014"), `no em dash: ${s}`);
    assert.ok(!/\b(just|simply|easy|easily|straightforward)\b/i.test(s), `no banned word: ${s}`);
  }
  assert.equal(F.FINALE_COPY.noMic, "The finale is a voice call. Without a microphone, watch a recorded call instead.");
  assert.ok(/about a minute and a half/.test(F.FINALE_COPY.memory), "memory timing");

  // Keys: movement still works from a focused HUD button; Space and Enter stay with the button; fields keep every key.
  const el = (sel) => ({ closest: (q) => (q.split(",").map((x) => x.trim()).some((x) => x.startsWith(sel)) ? {} : null), isContentEditable: false });
  const btn = el("button");
  const input = el("input");
  assert.equal(K.gameKeyBlocked(btn, "ArrowLeft"), false, "arrows move from a focused button");
  assert.equal(K.gameKeyBlocked(btn, "KeyD"), false, "WASD moves from a focused button");
  assert.equal(K.gameKeyBlocked(btn, "Space"), true);
  assert.equal(K.gameKeyBlocked(btn, "Enter"), true);
  assert.equal(K.gameKeyBlocked(input, "KeyA"), true, "typing in a field never moves the player");
  assert.equal(K.gameKeyBlocked(input, "ArrowLeft"), true);
  assert.equal(K.gameKeyBlocked(null, "Space"), false);
}

// 8. Fix round 1: one call at a time. Hang up during the mic prompt, then call again: only the second attempt dials.
{
  const g = F.attemptGuard();
  const a1 = g.begin();
  assert.equal(g.isCurrent(a1), true);
  let release1;
  const check1 = new Promise((r) => (release1 = r));
  let dialled = [];
  const fakeCall = (n) => ({ n, hung: false, disconnect() { this.hung = true; }, sendDigits() {}, mute() {}, callSid: () => null });
  const p1 = V.placeCall({ alive: () => g.isCurrent(a1), check: () => check1, connect: () => { const c = fakeCall(1); dialled.push(c); return c; } });
  g.cancel(); // Hang up while the browser asks for the microphone
  assert.equal(g.isCurrent(a1), false);
  const a2 = g.begin();
  const p2 = V.placeCall({ alive: () => g.isCurrent(a2), check: async () => "ok", connect: () => { const c = fakeCall(2); dialled.push(c); return c; } });
  release1("ok"); // attempt 1's microphone prompt resolves late
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.cancelled, true, "the stale attempt does not dial");
  assert.equal(r2.cancelled, false);
  assert.deepEqual(dialled.map((c) => c.n), [2], "exactly one call placed");
  // A stale attempt that dialled before it went stale is hung up by placeCall's second alive check.
  const a3 = g.begin();
  const r3 = await V.placeCall({ alive: () => g.isCurrent(a3), check: async () => "ok", connect: () => { g.cancel(); const c = fakeCall(3); dialled.push(c); return c; } });
  assert.equal(r3.cancelled, true);
  assert.equal(dialled.at(-1).hung, true, "a call from a stale attempt is hung up at once");
  // Polling window after a call: about 120 s, then it stops.
  assert.equal(F.POLL_AFTER_CALL_MS, 120_000);
  assert.equal(F.keepPolling(Infinity, 0), true, "polls during the call");
  assert.equal(F.keepPolling(1000, 999), true);
  assert.equal(F.keepPolling(1000, 1001), false, "stops after the window");
}

// 9. Call bar: timer, device menus, menu keys, copy.
{
  assert.equal(CC.callClock(42, 300), "0:42 of 5:00");
  assert.equal(CC.callClock(0, 300), "0:00 of 5:00");
  assert.equal(CC.callClock(301, 300), "5:00 of 5:00", "never shows more than the limit");
  const mics = [
    { deviceId: "default", label: "Default - MacBook Pro Microphone" },
    { deviceId: "communications", label: "Communications - Headset" },
    { deviceId: "a1", label: "MacBook Pro Microphone" },
    { deviceId: "b2", label: "" },
  ];
  const o = CC.deviceOptions(mics, [], "mic");
  assert.deepEqual(o.map((x) => x.id), ["default", "a1", "b2"], "communications duplicate dropped");
  assert.equal(o[0].label, "System default (MacBook Pro Microphone)");
  assert.equal(o[2].label, "Microphone 1", "unlabelled device gets a numbered name");
  assert.deepEqual(o.map((x) => x.selected), [true, false, false], "no choice yet: the system default is in use");
  assert.deepEqual(CC.deviceOptions(mics, ["a1"], "mic").map((x) => x.selected), [false, true, false]);
  assert.deepEqual(CC.deviceOptions(mics, ["gone"], "mic").map((x) => x.selected), [true, false, false], "a vanished device falls back to default");
  const spk = CC.deviceOptions(new Map([["x", { deviceId: "x", label: "" }], ["y", { deviceId: "y", label: "Desk speakers" }]]).values(), [], "speaker");
  assert.deepEqual(spk, [{ id: "x", label: "Speaker 1", selected: true }, { id: "y", label: "Desk speakers", selected: false }]);
  assert.deepEqual(CC.deviceOptions([], [], "speaker"), []);
  assert.equal(CC.deviceOptions([{ deviceId: "default", label: "" }], [], "mic")[0].label, "System default");
  assert.equal(CC.menuMove(0, "ArrowDown", 3), 1);
  assert.equal(CC.menuMove(2, "ArrowDown", 3), 0, "wraps");
  assert.equal(CC.menuMove(0, "ArrowUp", 3), 2);
  assert.equal(CC.menuMove(-1, "ArrowDown", 3), 0, "from no focus to the first row");
  assert.equal(CC.menuMove(1, "End", 3), 2);
  assert.equal(CC.menuMove(1, "Home", 3), 0);
  assert.equal(CC.menuMove(1, "Escape", 3), null, "Escape is not a move");
  assert.equal(CC.menuMove(0, "ArrowDown", 0), null);
  for (const t of Object.values(CC.CALLBAR_COPY)) {
    assert.ok(!t.includes("\u2014") && !/\b(just|simply|easy|easily|straightforward)\b/i.test(t), `copy rules: ${t}`);
  }
}

console.log("test-game-progress: all assertions passed");
