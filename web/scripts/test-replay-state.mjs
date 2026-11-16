// Runs lib/replay.ts deriveState over every shipped replay. Compiles the real module with tsc
// (already a devDependency) into a temp dir, so the test exercises the production logic, not a copy.
// Run: node scripts/test-replay-state.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const out = mkdtempSync(join(tmpdir(), "replay-test-"));
execFileSync(join(root, "node_modules", ".bin", "tsc"), [
  join(root, "lib", "replay.ts"), join(root, "lib", "hops.ts"), join(root, "lib", "threads.ts"), join(root, "lib", "recorded.ts"), join(root, "lib", "flows.ts"), join(root, "lib", "pacing.ts"), join(root, "lib", "tool-column.ts"),
  "--outDir", out, "--module", "esnext", "--target", "es2020", "--skipLibCheck",
], { stdio: "inherit" });
// Node ESM needs file extensions on relative imports; tsc leaves them off.
for (const f of readdirSync(out).filter((n) => n.endsWith(".js"))) {
  const src = readFileSync(join(out, f), "utf8");
  writeFileSync(join(out, f), src.replace(/(from\s+")(\.\/[^".]+)(")/g, "$1$2.js$3"));
}
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const { deriveState, stepForEvent } = await import(pathToFileURL(join(out, "replay.js")).href);
const { groupHops, spreadMarkers, hopSequence } = await import(pathToFileURL(join(out, "hops.js")).href);
const { buildThreads, threadOf, offerRoster, buildCalls } = await import(pathToFileURL(join(out, "threads.js")).href);
const { planPace, liveWait, MIN_HOP_GAP_MS } = await import(pathToFileURL(join(out, "pacing.js")).href);
const ts = createRequire(import.meta.url)("typescript");
// Route flow data (app/<route>/flows.ts) is TypeScript with type-only imports: transpile it without resolving them.
async function loadFlows(route) {
  const f = join(root, "app", route, "flows.ts");
  if (!existsSync(f)) return null;
  const js = ts.transpileModule(readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace('"@/lib/tool-column"', JSON.stringify(pathToFileURL(join(out, "tool-column.js")).href));
  const dest = join(out, `flows-${route}.mjs`);
  writeFileSync(dest, js);
  return import(pathToFileURL(dest).href);
}

const read = (p) => JSON.parse(readFileSync(p, "utf8"));
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"} ${msg}`); if (!ok) failed++; };
const snap = (st, sched) => sched.rows.map((r) => `${r.slot_id}:${st.slotStatus.get(String(r.slot_id))}:${st.slotLabel.get(String(r.slot_id)) ?? r.label ?? ""}`);

const base = join(root, "public", "replays");
// Only the scenarios a route lists are shipped (recordings of removed scenarios may stay on disk but are never linked).
const listedIds = (route) => {
  if (route === "twilio") return []; // the visitor revamp removed the replay scenario list; /twilio/live loads its own captures
  const src = readFileSync(join(root, "app", route, route === "twilio" ? "scenarios.ts" : "diagram-config.ts"), "utf8");
  const list = src.includes("_SCENARIOS") ? src.slice(src.indexOf("_SCENARIOS")) : src;
  return [...list.matchAll(/^\s+id: "([^"]+)",/gm)].map((m) => m[1]).filter((id) => existsSync(join(base, route, id)));
};
for (const route of ["twilio", "bland"]) {
  for (const sc of listedIds(route)) {
    const d = join(base, route, sc);
    if (!existsSync(join(d, "events.json")) || !existsSync(join(d, "schedule.json"))) continue;
    const events = read(join(d, "events.json")).sort((a, b) => a.t_ms - b.t_ms);
    const sched = read(join(d, "schedule.json"));
    const dur = read(join(d, "meta.json")).duration_ms;
    const first = deriveState(events, sched, 0, dur);
    const last = deriveState(events, sched, dur, dur);
    const a = snap(first, sched), b = snap(last, sched);
    const changed = a.filter((x, i) => x !== b[i]);
    const touchesSlots = events.some((e) => e.payload && (e.payload.slot_id != null || e.payload.old_slot_id != null) &&
      /^(slot\.held|appointment\.|waitlist\.)/.test(e.type));
    if (touchesSlots) check(changed.length > 0, `${route}/${sc}: ${changed.length} schedule row(s) change start to end (${changed.slice(0, 2).join(" -> ")})`);
    else check(last.step === "transferring" || last.step === "done", `${route}/${sc}: no slot events by design; final step ${last.step}`);
    // No row may read "Open" next to a Booked/Held/Offered badge at the end state.
    const bad = sched.rows.filter((r) => {
      const id = String(r.slot_id), st = last.slotStatus.get(id), lb = last.slotLabel.get(id) ?? r.label;
      return ["booked", "held", "offered"].includes(st) && lb === "Open";
    });
    check(bad.length === 0, `${route}/${sc}: no "Open" label on a booked/held/offered row at the end (${bad.length} bad)`);
    // Status card never regresses after booking starts.
    const order = ["verifying", "finding", "holding", "booking", "transferring", "done"];
    let max = -1, regress = false;
    for (let i = 0; i < events.length; i++) {
      const s = deriveState(events, sched, events[i].t_ms, dur).step;
      const k = order.indexOf(s);
      if (max >= order.indexOf("booking") && k >= 0 && k < max) regress = true;
      max = Math.max(max, k);
    }
    check(!regress, `${route}/${sc}: status card never steps back after booking`);
  }
}

// Explicit row checks named in the fix request.
{
  const d = join(base, "bland", "inbound-booking");
  const events = read(join(d, "events.json")), sched = read(join(d, "schedule.json")), dur = read(join(d, "meta.json")).duration_ms;
  // The booked slot depends on the date the replay was simulated, so read it from the data.
  const id = String(events.find((e) => e.type === "appointment.booked").payload.slot_id);
  const a = deriveState(events, sched, 0, dur), b = deriveState(events, sched, dur, dur);
  check(a.slotStatus.get(id) === "open" && b.slotStatus.get(id) === "booked", `bland/inbound-booking booked row ${a.slotStatus.get(id)} -> ${b.slotStatus.get(id)}`);
}
{
  const d = join(base, "twilio", "call-me-continuity");
  const events = read(join(d, "events.json")), sched = read(join(d, "schedule.json")), dur = read(join(d, "meta.json")).duration_ms;
  const ho = events.find((e) => e.type === "handoff.requested");
  check(stepForEvent(ho) !== "transferring", `call-me-continuity: handoff.requested (${ho.payload.reason}) is not "transferring" (step ${stepForEvent(ho)})`);
  const mid = deriveState(events, sched, ho.t_ms + 1, dur).step;
  const end = deriveState(events, sched, dur, dur).step;
  check(end === "done", `call-me-continuity: final step ${end}`);
  const book = events.find((e) => e.type === "appointment.rescheduled");
  const atBook = deriveState(events, sched, book.t_ms + 1, dur).step;
  check(mid !== "transferring" && atBook === "booking", `call-me-continuity: card after handoff is ${mid}, after the reschedule ${atBook}`);
  check(stepForEvent({ t_ms: 0, type: "handoff.requested", payload: { reason: "urgent_symptoms" } }) === "transferring", "urgent_symptoms handoff maps to transferring");
  check(stepForEvent({ t_ms: 0, type: "handoff.requested", payload: { reason: "verification_failed" } }) === "transferring", "verification_failed handoff maps to transferring");
  check(stepForEvent({ t_ms: 0, type: "call.transferred" }) === "transferring", "call.transferred maps to transferring");
}
check(stepForEvent({ t_ms: 0, type: "consent.checked" }) === null && stepForEvent({ t_ms: 0, type: "audit.written" }) === null, "consent/audit events do not map to a step");
check(stepForEvent({ t_ms: 0, type: "totally.unknown" }) === null, "unknown event types are ignored");

// ---- Calls: a transcript never mixes two patients' calls ----
{
  for (const [route, sc] of [["twilio", "call-me-continuity"], ["bland", "inbound-booking"]]) {
    check(buildCalls(read(join(base, route, sc, "events.json"))).length === 0, `${route}/${sc}: a single call has no call threads`);
  }
}

// ---- Per-patient threads: no phone ever shows another patient's messages ----
for (const route of ["twilio", "bland"]) {
  for (const sc of listedIds(route)) {
    const f = join(base, route, sc, "messages.json");
    if (!existsSync(f)) continue;
    const msgs = read(f).sort((a, b) => a.t_ms - b.t_ms);
    const threads = buildThreads(msgs);
    const firstOut = msgs.find((m) => m.direction === "outbound");
    const leaks = threads.flatMap((th) => th.messages.filter((m) => (m.direction === "outbound" ? m.to_label : m.from_label) !== th.id));
    check(leaks.length === 0, `${route}/${sc}: ${threads.length} thread(s) (${threads.map((t) => `${t.id}:${t.messages.length}`).join(", ")}); ${leaks.length} message(s) in the wrong patient's thread`);
    check(msgs.every((m) => (m.direction === "outbound" ? m.to_label : m.from_label)), `${route}/${sc}: every message names its patient (to_label/from_label)`);
    check(threads.reduce((n, t) => n + t.messages.length, 0) === msgs.length, `${route}/${sc}: threads partition all ${msgs.length} messages`);
    check(threads[0].id === firstOut.to_label, `${route}/${sc}: default thread is the first outbound recipient (${threads[0].id})`);
    check(threads.every((th) => th.messages.every((m) => threadOf(m) === th.id)), `${route}/${sc}: threadOf agrees with grouping`);
  }
}
{
  const sms = buildThreads(read(join(base, "twilio", "sms-reschedule", "messages.json")).sort((a, b) => a.t_ms - b.t_ms));
  check(sms[0].id === "Maria L." && offerRoster(sms).length === sms.length - 1, `sms-reschedule: Maria's phone plus ${sms.length - 1} waitlist offer thread(s), none holding Maria's messages`);
}

// ---- Hop grouping ----
{
  const flow = { id: "f", title: "f", hops: [
    { n: "1", label: "a", from: "x", to: "y", match: [{ type: "sms." }] },
    { n: "2", label: "b", from: "y", to: "z", match: [{ type: "tool.", label: "find" }] },
    { n: "3", label: "c", from: "z", to: "y", match: [{ component: "ehr" }] },
    { n: "4", label: "d", from: "y", to: "x", match: [{ type: "sms.sent" }] },
  ] };
  const ev = [
    { t_ms: 0, type: "audit.written" }, { t_ms: 5, type: "sms.received" }, { t_ms: 6, type: "audit.written" },
    { t_ms: 9, type: "tool.called", label: "find_slots" }, { t_ms: 12, type: "x", component: "ehr" }, { t_ms: 14, type: "audit.written" }, { t_ms: 20, type: "sms.sent" },
  ];
  const g = groupHops(ev, flow);
  check(g && g.hopOfEvent.join() === "0,0,0,1,2,2,3", `groupHops: leading/unmatched events attach to the current hop (${g && g.hopOfEvent.join()})`);
  check(g && g.groups.map((x) => x.hop.n).join() === "1,2,3,4" && g.groups.map((x) => x.startMs).join() === "0,9,12,20", "groupHops: one group per used hop with its first event time");
  check(groupHops(ev, { id: "e", title: "e", hops: [] }) === null && groupHops(ev, null) === null && groupHops([], flow) === null, "groupHops: empty or missing flow falls back (null)");
  check(groupHops([{ t_ms: 0, type: "zzz" }], flow) === null, "groupHops: nothing matches falls back (null)");
  const tf = { id: "t", title: "t", hops: [
    { n: "1", label: "a", from: "x", to: "y", match: [{ type: "sms." }] },
    { n: "2", label: "b", from: "y", to: "t1", then: "api", match: [{ type: "tool.called", label: "one" }] },
    { n: "3", label: "c", from: "y", to: "t2", then: "api", match: [{ type: "tool.called", label: "two" }] },
    { n: "4", label: "d", from: "y", to: "x", match: [{ type: "sms.sent" }] },
  ] };
  const oo = groupHops([{ t_ms: 0, type: "sms.received" }, { t_ms: 1, type: "tool.called", label: "two" }, { t_ms: 2, type: "tool.called", label: "one" }, { t_ms: 3, type: "sms.sent" }], tf);
  check(oo && oo.groups.map((x) => x.hop.n).join() === "1,3,2,4", `groupHops: a tool called out of order still lights its own tool hop (${oo && oo.groups.map((x) => x.hop.n).join()})`);
  const sp = spreadMarkers([0, 1, 2, 500, 501, 1000], 24, 1000);
  check(sp.every((x, i) => i === 0 || x - sp[i - 1] >= 24 - 1e-9) && sp[sp.length - 1] <= 1000 && sp[0] >= 0, `spreadMarkers keeps order, 24 px gaps, inside the track (${sp.map(Math.round).join(",")})`);
  const sp2 = spreadMarkers([990, 995, 1000], 24, 1000);
  check(sp2[2] <= 1000 && sp2[1] - sp2[0] >= 24 - 1e-9 && sp2[2] - sp2[1] >= 24 - 1e-9, `spreadMarkers pushes a crowded right edge back inside (${sp2.join(",")})`);
}
for (const route of ["twilio", "bland"]) {
  const mod = await loadFlows(route);
  for (const sc of listedIds(route)) {
    const d = join(base, route, sc);
    if (!existsSync(join(d, "events.json"))) continue;
    const flowId = mod?.scenarioFlow?.[sc];
    const flow = mod?.flows?.find((f) => f.id === flowId);
    if (!flow) { console.log(`SKIP ${route}/${sc}: no flow data in app/${route}/flows.ts yet`); continue; }
    const events = read(join(d, "events.json")).sort((a, b) => a.t_ms - b.t_ms);
    const g = groupHops(events, flow);
    check(g !== null, `${route}/${sc}: flow "${flow.id}" groups the events`);
    if (!g) continue;
    const n = g.groups.length;
    // built:false hops are drawn on the whiteboard only and never become replay steps, so 7 is enough.
    check(n >= 7 && n <= 22, `${route}/${sc}: ${n} hops (want 7-22; ${flow.hops.length} defined)`);
    check(g.groups.every((x) => x.hop.built !== false), `${route}/${sc}: no built:false hop becomes a replay step`);
    check(g.groups.every((x, i) => i === 0 || (x.startMs > g.groups[i - 1].startMs && x.flowIndex > g.groups[i - 1].flowIndex)), `${route}/${sc}: hop start times strictly increase and follow flow order`);
    check(g.hopOfEvent.length === events.length && g.hopOfEvent.every((h, i) => i === 0 || h >= g.hopOfEvent[i - 1]), `${route}/${sc}: every event has a hop and hops never go backwards`);
  }
}


// ---- Tool column: each of the 16 tools has its own box, and a tool.called event lights exactly that box ----
{
  const { TOOLS, toolNodeFor, toolColumn } = await import(pathToFileURL(join(out, "tool-column.js")).href);
  check(TOOLS.length === 16 && new Set(TOOLS.map((t) => t.id)).size === 16, "tool column: 16 distinct tools");
  check(toolNodeFor("handoff") === "tool-handoff" && toolNodeFor("handoff_to_front_desk") === "tool-handoff" && toolNodeFor("consent_check") === undefined, "tool column: handoff and handoff_to_front_desk share a box; consent_check has none");
  const col = toolColumn(0, 0);
  const rects = [...col.zones, ...col.nodes];
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  check(col.nodes.every((n) => col.zones.some((z) => n.x >= z.x && n.y >= z.y && n.x + n.w <= z.x + z.w && n.y + n.h <= z.y + z.h)), "tool column: every box sits inside its stage zone");
  check(col.zones.every((z, i) => col.zones.every((o, j) => i === j || !overlap(z, o))) && col.nodes.every((n, i) => col.nodes.every((o, j) => i === j || !overlap(n, o))), `tool column: no two stage zones or boxes overlap (${rects.length} rects)`);
  const REMOVED = /waitlist|event-bus|^flex$|consent-audit|^stt$|^tts$|sms-batch|warm-transfer|lakeshore-phone/i;
  for (const route of ["bland"]) { // twilio has no diagram-config since the visitor revamp
    const mod = await loadFlows(route);
    const cfgSrc = ts.transpileModule(readFileSync(join(root, "app", route, "diagram-config.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText.replace('"@/lib/tool-column"', JSON.stringify(pathToFileURL(join(out, "tool-column.js")).href));
    const cfgFile = join(out, `diagram-${route}.mjs`);
    writeFileSync(cfgFile, cfgSrc);
    const cfg = await import(pathToFileURL(cfgFile).href);
    const dg = cfg[`${route}DiagramConfig`], ids = new Set(dg.nodes.map((n) => n.id));
    check(TOOLS.every((t) => ids.has(t.id)), `${route}: diagram has all 16 tool boxes`);
    check(![...ids].some((id) => REMOVED.test(id)) && dg.nodes.every((n) => n.status === "built"), `${route}: diagram has no removed or production-design boxes (${[...ids].join(", ")})`);
    const edgeOk = dg.edges.every((e) => ids.has(e.from) && ids.has(e.to));
    check(edgeOk, `${route}: every edge joins two drawn boxes`);
    const nodesOverlap = dg.nodes.some((n, i) => dg.nodes.some((o, j) => i < j && overlap(n, o)));
    check(!nodesOverlap, `${route}: no two boxes overlap`);
    // A box with a subtitle keeps its label on one line at the base size (16 px, ~0.55 em per character) and its subtitle inside the box (13 px, ~0.5 em).
    const tight = dg.nodes.filter((n) => n.sub && (Math.max(...n.sub.split(" · ").map((x) => x.length)) * 0.5 * 13 > n.w - 8));
    check(tight.length === 0, `${route}: no subtitle overflows its box (${tight.map((n) => n.id).join(", ") || "none"})`);
    const wrapsTall = dg.nodes.filter((n) => n.sub && n.label.length * 0.55 * 16 > n.w - 10 && n.h < 90);
    check(wrapsTall.length === 0, `${route}: a label that wraps onto two lines has a tall enough box to keep its subtitle apart (${wrapsTall.map((n) => n.id).join(", ") || "none"})`);
    const clipped = dg.nodes.filter((n) => !dg.zones.some((z) => !z.id.startsWith("stage-") && n.x >= z.x && n.y >= z.y && n.x + n.w <= z.x + z.w && n.y + n.h <= z.y + z.h));
    check(clipped.length === 0, `${route}: every box sits inside a zone (${clipped.map((n) => n.id).join(", ") || "none"})`);
    const toolHops = mod.flows.flatMap((f) => f.hops).filter((h) => TOOLS.some((t) => t.id === h.to));
    check(toolHops.length > 0 && toolHops.every((h) => { const t = TOOLS.find((x) => x.id === h.to); const chain = Array.isArray(h.then) ? h.then : [h.then]; return chain.join(">") === (t.system ? `scheduling-api>${t.system}` : "scheduling-api") && dg.edges.some((e) => e.from === h.to && e.to === "scheduling-api") && (!t.system || dg.edges.some((e) => e.from === "scheduling-api" && e.to === t.system)); }), `${route}: every tool hop carries on into the Lakeshore service (then the system of record from its mapping) along drawn arrows (${toolHops.length} hops)`);
    // Systems of record: the zone, the two boxes and their arrows, and which tool reaches which system (docs/SYSTEMS-OF-RECORD.md).
    check(dg.zones.some((z) => z.id === "systems" && /Systems of record \(mock\)/.test(z.label)) && ["ehr", "eligibility"].every((id) => ids.has(id)), `${route}: the Systems of record (mock) zone holds the ehr and eligibility boxes`);
    check(dg.edges.some((e) => e.from === "scheduling-api" && e.to === "ehr" && e.label === "FHIR" && e.bidirectional) && dg.edges.some((e) => e.from === "scheduling-api" && e.to === "eligibility" && e.label === "270/271" && e.bidirectional), `${route}: service to ehr (FHIR) and service to eligibility (270/271) arrows are bidirectional`);
    const svc = dg.nodes.find((n) => n.id === "scheduling-api");
    check(svc.label === "Lakeshore service" && svc.sub === "consent · idempotency · audit" && svc.w < 150, `${route}: scheduling-api reads "Lakeshore service" and is narrower than before (${svc.w})`);
    const cmap = cfg[`${route}ComponentMap`];
    check(cmap.ehr === "ehr" && cmap["scheduling-api"] === "scheduling-api", `${route}: replay component ehr maps to the ehr node`);
    {
      const byTool = (tool) => TOOLS.find((t) => t.tool === tool);
      const EHR = ["verify_patient", "list_appointments", "get_patient_preferences", "find_slots", "hold_slot", "book", "reschedule", "cancel", "notify_care_team", "update_ehr"];
      const SERVICE = ["get_visit_type_rules", "get_clinic_info", "send_confirmation", "add_to_calendar", "handoff"];
      check(EHR.every((t) => byTool(t).system === "ehr") && byTool("check_insurance").system === "eligibility" && SERVICE.every((t) => byTool(t).system === undefined), `tool column: system per tool (10 ehr, check_insurance eligibility, 5 service only)`);
      // A hop lights its chain: book and reschedule light the tool, the service and the ehr; check_insurance lights eligibility.
      const flow = mod.flows.find((f) => f.hops.some((h) => h.to === "tool-book" && h.match?.length));
      const lit = (tool) => {
        const evs = [{ t_ms: 1, type: "tool.called", label: tool }];
        const g = groupHops(evs, flow);
        const hop = g?.groups[0].hop;
        return hop ? [hop.from, hop.to, ...(Array.isArray(hop.then) ? hop.then : hop.then ? [hop.then] : [])] : [];
      };
      for (const tool of ["book", "reschedule"]) {
        const nodes = lit(tool);
        check(["scheduling-api", "ehr"].every((id) => nodes.includes(id)) && nodes.includes(byTool(tool).id), `${route}: a ${tool} hop lights the tool, the service and the ehr (${nodes.join(", ")})`);
      }
      const ins = lit("check_insurance");
      check(ins.includes("eligibility") && ins.includes("scheduling-api") && !ins.includes("ehr"), `${route}: a check_insurance hop lights the service and eligibility, not the ehr (${ins.join(", ")})`);
      const svcOnly = lit("send_confirmation");
      check(svcOnly.includes("scheduling-api") && !svcOnly.includes("ehr") && !svcOnly.includes("eligibility"), `${route}: a service-only tool (send_confirmation) lights the service and no system of record (${svcOnly.join(", ")})`);
    }
    check(Object.keys(dg.notes).every((id) => ids.has(id)) && [...ids].every((id) => dg.notes[id]), `${route}: every box has a note and every note has a box`);
    for (const f of mod.flows) {
      check(f.hops.every((h) => ids.has(h.from) && ids.has(h.to)), `${route}/${f.id}: every hop joins two drawn boxes`);
      check(!/waitlist/i.test(f.id + f.title + f.hops.map((h) => h.label).join(" ")), `${route}/${f.id}: no waitlist flow or hop`);
      const toolHops = f.hops.filter((h) => TOOLS.some((t) => t.id === h.to));
      check(new Set(toolHops.map((h) => h.to)).size === toolHops.length, `${route}/${f.id}: each tool box is the target of at most one hop (${toolHops.length})`);
    }
    check(!Object.keys(mod.scenarioFlow).some((k) => /waitlist/i.test(k)), `${route}: no waitlist scenario in scenarioFlow`);
    check(!listedIds(route).some((k) => /waitlist/i.test(k)) && !mod.flows.some((f) => /waitlist/i.test(f.id)), `${route}: Presentation list and whiteboard tabs hold no waitlist (${listedIds(route).join(", ")})`);
    for (const sc of listedIds(route)) {
      const flow = mod.flows.find((f) => f.id === mod.scenarioFlow[sc]);
      const events = read(join(base, route, sc, "events.json")).sort((a, b) => a.t_ms - b.t_ms);
      const g = groupHops(events, flow);
      const called = new Set(events.filter((e) => e.type === "tool.called" && toolNodeFor(e.label)).map((e) => toolNodeFor(e.label)));
      const lit = new Set(g.groups.map((x) => x.hop.to));
      const missing = [...called].filter((id) => !lit.has(id));
      // The pre-call text phase of a continuity run is drawn as the call connecting, so only a tool never reached in-call may go unlit.
      const inCall = new Set(events.filter((e) => e.type === "tool.called" && toolNodeFor(e.label) && e.t_ms >= (events.find((x) => x.type === "call.started")?.t_ms ?? 0)).map((e) => toolNodeFor(e.label)));
      check(missing.filter((id) => inCall.has(id) || !events.some((e) => e.type === "call.started")).length === 0, `${route}/${sc}: every tool called lights its own box (called ${[...called].join(", ")}; unlit ${missing.join(", ") || "none"})`);
      const wrong = events.map((e, i) => ({ e, h: g.groups[g.hopOfEvent[i]].hop })).filter(({ e, h }) => e.type === "tool.called" && toolNodeFor(e.label) && TOOLS.some((t) => t.id === h.to) && h.to !== toolNodeFor(e.label));
      check(wrong.length === 0, `${route}/${sc}: no tool call lights a different tool's box (${wrong.length} wrong)`);
    }
  }
}

// ---- path-lighting pacing: hops advance on the replay clock but never faster than one per MIN_HOP_GAP_MS ----
{
  check(MIN_HOP_GAP_MS === 1200, "pacing: minimum gap between hop starts is 1.2 s");
  check(planPace({ shown: 2, target: 2, playing: true, seeked: false, lastStartMs: 0, nowMs: 0 }).kind === "idle", "pacing: nothing to do when the target is shown");
  check(planPace({ shown: 0, target: 5, playing: false, seeked: false, lastStartMs: 0, nowMs: 10 }).kind === "snap", "pacing: a paused step lands on the target at once");
  check(planPace({ shown: 0, target: 5, playing: true, seeked: true, lastStartMs: 0, nowMs: 10 }).kind === "snap", "pacing: a seek lands on the target at once");
  check(planPace({ shown: 5, target: 1, playing: true, seeked: false, lastStartMs: 0, nowMs: 10 }).kind === "snap", "pacing: going back snaps");
  const w = planPace({ shown: 0, target: 3, playing: true, seeked: false, lastStartMs: 1000, nowMs: 1500 });
  check(w.kind === "wait" && w.ms === 700, `pacing: a hop too soon after the last waits the remainder (${JSON.stringify(w)})`);
  check(liveWait(1000, 1500) === 700 && liveWait(0, 5000) === 0, "pacing: live queue waits the remainder, never negative");

  for (const route of ["twilio", "bland"]) {
    const fl = await loadFlows(route);
    if (!fl) continue;
    for (const sc of listedIds(route)) {
      const d = join(base, route, sc);
      const fid = fl.scenarioFlow[sc];
      if (!fid || !existsSync(join(d, "events.json"))) continue;
      const flow = fl.flows.find((f) => f.id === fid);
      const events = read(join(d, "events.json")).sort((a, b) => a.t_ms - b.t_ms);
      const g = groupHops(events, flow);
      if (!g) continue;
      for (const rate of [0.75, 1, 2]) {
        // Replay clock in real ms: t_ms / rate. Drive the planner every 50 ms until it has shown the last hop.
        const last = g.groups.length - 1;
        let now = 0, shown = -1, lastStart = -1e9;
        const starts = [];
        const trails = [];
        let wrongStep = false;
        while (shown < last && now < 600000) {
          const clockMs = now * rate;
          let ei = -1;
          for (let i = 0; i < events.length && events[i].t_ms <= clockMs; i++) ei = i;
          const target = ei >= 0 ? g.hopOfEvent[ei] : -1;
          const plan = planPace({ shown, target, playing: true, seeked: false, lastStartMs: lastStart, nowMs: now });
          if (plan.kind === "advance") {
            if (target < shown + 1) wrongStep = true;
            shown += 1;
            lastStart = now;
            starts.push(now);
            trails.push(shown);
          } else if (plan.kind === "snap") { wrongStep = true; break; }
          now += 50;
        }
        const gaps = starts.slice(1).map((t, i) => t - starts[i]);
        const minGap = gaps.length ? Math.min(...gaps) : Infinity;
        check(!wrongStep && shown === last && minGap >= MIN_HOP_GAP_MS, `pacing ${route}/${sc} @${rate}x: ${starts.length} hops shown in order, min gap ${minGap === Infinity ? "n/a" : minGap + " ms"} (>= ${MIN_HOP_GAP_MS})`);
        // Trail persistence: while playing, the lit trail only grows (hops 0..shown-1 stay lit).
        check(trails.every((v, i) => v === i && g.groups.slice(0, v).every((x, k) => x.flowIndex === g.groups[k].flowIndex)), `pacing ${route}/${sc} @${rate}x: trail grows by one hop at a time and never loses a hop`);
      }
    }
  }
}


// ---- interactive (live) path: a recorded session replayed through lib/hops ----
{
  const fl = await loadFlows("twilio");
  const text = fl.flows.find((f) => f.id === "text");
  const fx = read(join(root, "scripts", "fixtures", "interactive-text-events.json")).events;
  const toEv = (e) => ({ type: e.type, component: e.component, label: e.label });
  const seqOf = (evs) => hopSequence(evs.map(toEv), text).map((x) => x.key);
  const full = seqOf(fx);
  console.log("  interactive text sequence:", full.join(" "));
  // Expected sequences are written as hop labels, so renumbering a flow does not break them.
  const label = (key) => text.hops.find((h) => h.n === key.split(":")[1]).label;
  const labelsOf = (evs) => seqOf(evs).map(label).join(" | ");
  const L = (...names) => names.join(" | ");
  // Session start = events up to and including the reminder SMS (id 209): record lookup, consent check, then the reminder sent.
  const startEvs = fx.filter((e) => e.id <= 209);
  check(labelsOf(startEvs) === L("Read record", "Reminder sent"), `interactive: session start lights the record lookup, then the reminder (${labelsOf(startEvs)})`);
  const round0 = fx.filter((e) => e.id <= 221);
  check(labelsOf(round0) === L("Read record", "Reminder sent", "Patient replies", "Signed webhook", "Ask Claude", "Find times", "Offer times"), `interactive: the first reply lights webhook and intent (implied), then find, offer (the record was read before the reminder) (${labelsOf(round0)})`);
  check(!seqOf(fx.filter((e) => e.id <= 213)).some((k) => label(k) === "Find times"), "interactive: the list_appointments lookup after the reply does not light Find times (find_slots does)");
  check(seqOf(fx).slice(seqOf(round0).length).map(label).join(" | ") === L("Patient replies", "Signed webhook", "Ask Claude", "Hold", "Reschedule", "Confirm text"), `interactive: the second patient message starts a new round: hold, reschedule, confirm (${seqOf(fx).slice(seqOf(round0).length).map(label).join(" | ")})`);
  // Deterministic: every prefix of the events gives a prefix of the full sequence (stream and backlog can arrive in any order).
  let prefixOk = true;
  for (let k = 1; k <= fx.length; k++) { const p = seqOf(fx.slice(0, k)); if (p.join() !== full.slice(0, p.length).join()) prefixOk = false; }
  check(prefixOk, "interactive: the sequence for any prefix of the events is a prefix of the full sequence");
  const shuffled = [...fx].sort((a, b) => ((a.id * 7919) % 13) - ((b.id * 7919) % 13)).sort((a, b) => a.id - b.id);
  check(seqOf(shuffled).join() === full.join(), "interactive: events sorted by id give the same sequence however they arrived");
}

console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
process.exit(failed ? 1 : 0);
