// Whiteboard label placement check: for every flow of both routes, at 1440x900 and 1280x720, every hop's number and
// label must stay within 24 px of its own arrow, touch no box, no other arrow and no other label.
// Then the same for the lens layer (Interfaces and Security): every tag stays near its arrow and touches no box, badge, marker,
// zone label or other tag; every badge and tool marker touches no other box, badge, marker, zone label or tag; one tag per arrow, one badge per box.
// Run: node scripts/test-whiteboard-layout.mjs
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const ts = createRequire(import.meta.url)("typescript");
const out = mkdtempSync(join(tmpdir(), "wb-test-"));
writeFileSync(join(out, "package.json"), '{"type":"module"}');
const SPEC = { "@/components/diagram/geometry": "./geometry.js", "./sketch": "./sketch.js", "./flows": "./flows.js", "@/lib/tool-column": "./tool-column.js", "@/lib/lenses": "./lenses.js", "./layout": "./layout.js", "./lens-layout": "./lens-layout.js" };
function build(src, name) {
  let js = ts.transpileModule(readFileSync(join(root, src), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  for (const [k, v] of Object.entries(SPEC)) js = js.replaceAll(`"${k}"`, `"${v}"`);
  writeFileSync(join(out, name), js);
}
build("components/diagram/geometry.ts", "geometry.js");
build("components/whiteboard/sketch.ts", "sketch.js");
build("components/whiteboard/layout.ts", "layout.js");
build("lib/tool-column.ts", "tool-column.js");
build("lib/lenses.ts", "lenses.js");
build("components/whiteboard/lens-layout.ts", "lens-layout.js");
const LL = await import(pathToFileURL(join(out, "lens-layout.js")).href);
const L = await import(pathToFileURL(join(out, "layout.js")).href);
const G = await import(pathToFileURL(join(out, "geometry.js")).href);
const routes = {};
for (const r of ["bland"]) { // the twilio route's whiteboard is the /twilio/architecture board, checked below
  build(`app/${r}/flows.ts`, "flows.js");
  build(`app/${r}/diagram-config.ts`, `dc-${r}.js`);
  build(`app/${r}/whiteboard-config.ts`, `wb-${r}.js`);
  build(`app/${r}/lens-content.ts`, `lens-${r}.js`);
  build(`app/${r}/web-client.ts`, `web-${r}.js`);
  const flows = await import(pathToFileURL(join(out, "flows.js")).href + `?${r}`);
  const dc = await import(pathToFileURL(join(out, `dc-${r}.js`)).href);
  // whiteboard-config imports ./flows: give each route its own copy
  const wbSrc = readFileSync(join(out, `wb-${r}.js`), "utf8").replace('"./flows.js"', `"./flows-${r}.js"`).replace('"./lens-content"', `"./lens-${r}.js"`).replace('"./web-client"', `"./web-${r}.js"`);
  writeFileSync(join(out, `web-${r}.js`), readFileSync(join(out, `web-${r}.js`), "utf8").replace('"./lens-content"', `"./lens-${r}.js"`));
  writeFileSync(join(out, `flows-${r}.js`), readFileSync(join(out, "flows.js"), "utf8"));
  writeFileSync(join(out, `wb-${r}.js`), wbSrc);
  const wb = await import(pathToFileURL(join(out, `wb-${r}.js`)).href);
  const config = Object.values(wb)[0];
  routes[r] = { diagram: Object.values(dc).find((v) => v && v.nodes), config, flows: flows.flows, webFlows: config.flows.filter((f) => f.board) };
}

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"} ${msg}`); if (!ok) failed++; };
const hits = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
function segRect(a, b, r) {
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x0], [dx, r.x1 - a.x], [-dy, a.y - r.y0], [dy, r.y1 - a.y]]) {
    if (p === 0) { if (q < 0) return false; } else { const t = q / p; if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t); if (t0 > t1) return false; }
  }
  return true;
}
function dist(p, a, b) { const vx = b.x - a.x, vy = b.y - a.y; const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1))); return Math.hypot(p.x - a.x - vx * t, p.y - a.y - vy * t); }

for (const [r, { diagram: mainD, config }] of Object.entries(routes)) {
  const web = config.flows.filter((f) => f.board);
  const want = r === "twilio" ? ["Web chat", "Web call"] : ["Web client"];
  check(web.map((f) => f.title).join("|") === want.join("|") && config.flows.length === routes[r].flows.length + web.length && config.flows.slice(0, routes[r].flows.length).every((f) => !f.board), `${r}: whiteboard tabs after the ${routes[r].flows.length} existing: ${want.join(", ")}, each with its own board`);
  check(web.every((f) => f.goal && f.goal.length <= 60), `${r}: goal of each new tab is one short line (60 characters or fewer): ${web.map((f) => f.goal.length).join(", ")}`);
  for (const f of config.flows) {
    const diagram = f.board?.diagram ?? mainD;
    const tw = f.board?.tweaks ?? config.tweaks;
    const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
    const boxes = [...diagram.zones, ...diagram.nodes];
    const vx = Math.min(...boxes.map((b) => b.x)) - 16, vy = Math.min(...boxes.map((b) => b.y)) - 16;
    const vw = Math.max(...boxes.map((b) => b.x + b.w)) + 16 - vx, vh = Math.max(...boxes.map((b) => b.y + b.h)) + 16 - vy;
    for (const [W, H] of [[1440, 900], [1280, 720]]) {
      const s = Math.min((W * 0.94) / vw, (H * 0.64) / vh);
      const lay = L.avoidOverlaps(L.layoutHops(f, byId, tw), diagram.nodes);
      const geo = lay.map((l) => ({ l, g: L.hopGeometry(l, 1) }));
      let bad = [];
      let maxD = 0; const soft = [];
      geo.forEach(({ l, g }, i) => {
        const msgs = [];
        if (!l.self) { const d = dist({ x: g.cx, y: g.cy }, l.p1, l.p2) * s; maxD = Math.max(maxD, d); if (d > 24) msgs.push(`${d.toFixed(0)}px from its arrow`); }
        for (const n of diagram.nodes) if (g.rects.some((r) => hits(r, L.nodeRect(n)))) msgs.push(`overlaps node ${n.id}`);
        geo.forEach((o, j) => { if (j !== i && !o.l.self && segRect(o.l.p1, o.l.p2, g.rects[0])) msgs.push(`badge on arrow ${o.l.hop.n}`); if (j !== i && !o.l.self && segRect(o.l.p1, o.l.p2, g.rects[1])) soft.push(`${l.hop.n}~${o.l.hop.n}`); if (j < i && g.rects.some((r) => o.g.rects.some((q) => hits(r, q)))) msgs.push(`overlaps label ${o.l.hop.n}`); });
        if (f.board && !l.self) for (const n of diagram.nodes) if (n.id !== l.hop.from && n.id !== l.hop.to && segRect(l.p1, l.p2, L.nodeRect(n))) msgs.push(`arrow crosses box ${n.id}`);
        if (msgs.length) bad.push(`${l.hop.n}: ${msgs.join(", ")}`);
      });
      check(bad.length === 0, `${r}/${f.id} @${W}x${H}: ${f.hops.length} hops, max badge-to-arrow ${maxD.toFixed(1)}px, label text crossing another arrow (halo-masked): ${soft.length}${bad.length ? ` | ${bad.join(" | ")}` : ""}`);
    }
  }
}
// ---- Web client tab: the named boxes, one real call tag per product, copy rules ----
const WEB_BOXES = {
  twilio: ["Conversations JS SDK", "Voice JS SDK", "Conversations service", "Programmable Voice · TwiML App", "ConversationRelay", "AI agent", "Claude model API", "Lakeshore service", "EHR / practice mgmt", "Eligibility"],
  bland: ["Bland web SDK", "Web agent · authorize", "Agent pathway", "Pathway Chat API", "Lakeshore service", "EHR / practice mgmt", "Eligibility"],
};
const WEB_TAGS = {
  twilio: ["POST /twilio/web/session", "REST · messages.create", "onMessageAdded webhook", "WebRTC · device.connect", "TwiML App voice URL"],
  bland: ["POST /bland/web/call-token", "POST /v1/agents/{id}/authorize", "pathway/chat", "webhook · X-Tool-Secret"],
};
for (const [r, { webFlows }] of Object.entries(routes)) {
  const diagram = { nodes: webFlows.flatMap((f) => f.board.diagram.nodes) };
  const lens = { arrows: webFlows.flatMap((f) => f.board.lens.arrows), tools: {} };
  const labels = diagram.nodes.map((n) => n.label + (n.sub ? ` ${n.sub}` : ""));
  for (const want of WEB_BOXES[r]) check(labels.some((l) => l.includes(want)), `${r}/web tabs: box "${want}"`);
  const tags = lens.arrows.flatMap((a) => Object.values(a.tag));
  for (const want of WEB_TAGS[r]) check(tags.some((t) => t.includes(want)), `${r}/web tabs: arrow tag "${want}"`);
  const text = JSON.stringify(webFlows);
  check(!/[\u2014\u2013]/.test(text) && !/\b(just|simply|easy|easily|straightforward)\b/i.test(text), `${r}/web tabs: copy has no dashes and none of the banned words`);
  check(lens.arrows.every((a) => a.card.security?.rows.length && (!a.tag.interfaces || a.card.interfaces?.rows.length)) && Object.keys(lens.tools).length === 0, `${r}/web tabs: every arrow has a Security card, and an Interfaces card wherever it has an Interfaces tag`);
  for (const f of webFlows) {
    const zs = f.board.diagram.zones, ns = f.board.diagram.nodes;
    const phi = zs.filter((z) => z.tone === "phi" && z.id !== "systems");
    const inZone = (n, z) => n.x >= z.x && n.x + n.w <= z.x + z.w && n.y >= z.y && n.y + n.h <= z.y + z.h;
    const signin = ns.find((n) => n.id === "api"), svc = ns.find((n) => n.id === "scheduling-api");
    check(phi.length === 1 && phi[0].label === "Lakeshore cloud (PHI)" && !/Lakeshore API/.test(JSON.stringify(f.board)) && signin?.label === "Sign-in & tokens" && svc?.label === "Lakeshore service" && inZone(signin, phi[0]) && inZone(svc, phi[0]), `${r}/${f.id}: one Lakeshore cloud (PHI) zone holds Sign-in & tokens and Lakeshore service; no "Lakeshore API"`);
  }
  for (const f of webFlows) {
    const ids = new Set(f.board.diagram.nodes.map((n) => n.id));
    check(f.hops.every((h) => ids.has(h.from) && ids.has(h.to) && (h.then === undefined || [].concat(h.then).every((x) => ids.has(x)))), `${r}/${f.id}: every hop joins boxes on its own board`);
    check(f.board.lens.arrows.every((a) => ids.has(a.from) && ids.has(a.to)), `${r}/${f.id}: every lens arrow joins boxes on its own board`);
  }
}
// ---- systems of record: the chain arrows (tool to service to system) cross no other box and no hop badge or label ----
for (const [r, { diagram: mainDiagram, flows: mainFlows, config }] of Object.entries(routes)) {
  const diagram = mainDiagram;
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const flows = mainFlows;
  for (const id of ["scheduling-api", "ehr", "eligibility"]) check(byId.has(id), `${r}: board has the ${id} box`);
  check(diagram.zones.some((z) => z.id === "systems"), `${r}: board has the Systems of record (mock) zone`);
  const zone = diagram.zones.find((z) => z.id === "systems");
  check(["ehr", "eligibility"].every((id) => { const n = byId.get(id); return n.x >= zone.x && n.x + n.w <= zone.x + zone.w && n.y >= zone.y && n.y + n.h <= zone.y + zone.h; }), `${r}: ehr and eligibility sit inside the systems zone`);
  for (const f of flows) {
    const lay = L.avoidOverlaps(L.layoutHops(f, byId, config.tweaks), diagram.nodes);
    const geo = lay.map((l) => ({ l, g: L.hopGeometry(l, 1) }));
    const bad = [];
    let chains = 0;
    for (const { l } of geo) {
      const chain = l.hop.then === undefined ? [] : Array.isArray(l.hop.then) ? l.hop.then : [l.hop.then];
      let prev = byId.get(l.hop.to);
      for (const id of chain) {
        const next = byId.get(id);
        if (!prev || !next) { bad.push(`${l.hop.n}: chain node ${id} missing`); break; }
        chains++;
        const [p1, p2] = G.endpoints(prev, next);
        for (const n of diagram.nodes) if (n !== prev && n !== next && segRect(p1, p2, L.nodeRect(n))) bad.push(`${l.hop.n}: ${prev.id}>${id} crosses box ${n.id}`);
        for (const o of geo) for (const rc of o.g.rects) if (segRect(p1, p2, rc)) bad.push(`${l.hop.n}: ${prev.id}>${id} runs through the badge or label of hop ${o.l.hop.n}`);
        prev = next;
      }
    }
    check(bad.length === 0, `${r}/${f.id}: ${chains} chain arrows (tool to service to system) clear of other boxes and hop labels${bad.length ? ` | ${[...new Set(bad)].join(" | ")}` : ""}`);
  }
}
// ---- lens layer ----
const zoneLabel = (z) => ({ x0: z.x + 12, x1: z.x + 16 + (z.short ?? z.label).length * 11, y0: z.y + 3, y1: z.y + 30 });
const boards = Object.entries(routes).flatMap(([route, { diagram, config, webFlows }]) => [
  { r: route, main: true, diagram, config, lens: config.lens, tweaks: config.tweaks },
  ...webFlows.map((f) => ({ r: `${route}/${f.id}`, main: false, diagram: f.board.diagram, config, lens: f.board.lens, tweaks: f.board.tweaks })),
]);
for (const { r, main, diagram, lens, tweaks } of boards) {
  check(!!lens, `${r}: whiteboard config carries lens content`);
  if (!lens) continue;
  const boxes = [...diagram.zones, ...diagram.nodes];
  const vx = Math.min(...boxes.map((b) => b.x)) - 16, vy = Math.min(...boxes.map((b) => b.y)) - 16;
  const vw = Math.max(...boxes.map((b) => b.x + b.w)) + 16 - vx, vh = Math.max(...boxes.map((b) => b.y + b.h)) + 16 - vy;
  const toolIds = Object.keys(lens.tools);
  check(!main || toolIds.length === 16 && toolIds.every((id) => lens.tools[id].rows.some((x) => x.k === "In") && lens.tools[id].rows.some((x) => x.k === "Out")), `${r}: 16 tool cards, each with In and Out`);
  check(boxes.concat(lens.extraNodes).length > 0 && lens.arrows.every((a) => [a.from, a.to].every((id) => [...diagram.nodes, ...lens.extraNodes].some((n) => n.id === id))), `${r}: every lens arrow joins real boxes`);
  const arrow = (id) => lens.arrows.find((a) => a.id === id);
  check(arrow("ehr")?.from === "scheduling-api" && arrow("ehr")?.bidirectional && arrow("ehr").tag.interfaces === "FHIR R4 · mock today" && arrow("ehr").tag.security === "PHI", `${r}: Interfaces tag "FHIR R4 · mock today" and Security tag PHI on service to EHR`);
  check(arrow("eligibility")?.from === "scheduling-api" && arrow("eligibility")?.bidirectional && arrow("eligibility").tag.interfaces === "X12 270/271 · mock today" && arrow("eligibility").tag.security === "PHI", `${r}: Interfaces tag "X12 270/271 · mock today" and Security tag PHI on service to Eligibility`);
  for (const id of ["ehr", "eligibility"]) check(["interfaces", "security"].every((v) => arrow(id)?.card[v]?.rows.length) && arrow(id).card.interfaces.rows.some((x) => x.k === "Today") && arrow(id).card.interfaces.rows.filter((x) => ["Protocol", "Auth"].includes(x.k)).every((x) => x.future), `${r}: ${id} cards have a Today row and mark Protocol and Auth as future`);
  check(!main || !lens.arrows.some((a) => a.id === "ehr-future" || a.tag.interfaces?.includes("(future)")) && !lens.extraNodes.some((n) => n.id === "ehr") && lens.extraNodes.some((n) => n.id === "staff-dashboard"), `${r}: the future EHR arrow and faint EHR box are gone, the Staff dashboard box stays`);
  const baa = lens.badges.find((b) => b.target === "systems");
  check(!!baa && baa.views.includes("security") && baa.text === "BAA" && /BAA/.test(JSON.stringify(baa.card)), `${r}: BAA badge on the systems zone (security lens)`);
  check(lens.serves["no-shows"].includes("ehr") && lens.serves.automation.includes("ehr") && lens.serves.automation.includes("eligibility") && !lens.serves["no-shows"].includes("eligibility"), `${r}: discovery goals light ehr (no-shows, automation) and eligibility (automation)`);
  check(!/Scheduling API/i.test(JSON.stringify(lens)) && !/Scheduling API/i.test(JSON.stringify(diagram.notes) + JSON.stringify(diagram.nodes)), `${r}: no user-visible "Scheduling API" left in lens or diagram copy`);
  const text = JSON.stringify(lens);
  check(!/[\u2014\u2013]/.test(text) && !/\b(just|simply|easy|easily|straightforward)\b/i.test(text), `${r}: lens copy has no dashes and none of the banned words`);
  for (const view of ["interfaces", "security"]) {
    const nodes = view === "interfaces" ? [...diagram.nodes, ...lens.extraNodes] : diagram.nodes;
    const lay = LL.layoutLens(view, lens, diagram.zones, diagram.nodes, tweaks);
    const items = []; // every placed rect that belongs to the lens
    lay.arrows.forEach((a) => { items.push({ id: `tag ${a.arrow.id}`, kind: "tag", rect: a.tag.text_r }, { id: `dot ${a.arrow.id}`, kind: "tag", rect: a.tag.dot, own: `tag ${a.arrow.id}` }); });
    lay.badges.forEach((b) => items.push({ id: `badge ${b.badge.id}`, kind: "badge", rect: b.rect, target: b.badge.target }));
    lay.markers.forEach((m) => items.push({ id: `marker ${m.id}`, kind: "marker", rect: m.rect, target: m.id }));
    const bad = [];
    const pairs = new Set(); const targets = new Set();
    for (const a of lay.arrows) {
      const k = [a.arrow.from, a.arrow.to].sort().join("|");
      if (pairs.has(k)) bad.push(`two tags on ${k}`); pairs.add(k);
    }
    for (const b of lay.badges) { if (targets.has(b.badge.target)) bad.push(`two badges on ${b.badge.target}`); targets.add(b.badge.target); }
    let maxD = 0;
        for (const a of lay.arrows) {
      const d = dist({ x: a.tag.cx, y: a.tag.cy }, a.layout.p1, a.layout.p2); maxD = Math.max(maxD, d);
      if (d > 46) bad.push(`tag ${a.arrow.id} ${d.toFixed(0)} units from its arrow`);
    }
    for (const a of lay.arrows) for (const n of nodes) {
      if (n.id === a.arrow.from || n.id === a.arrow.to) continue;
      if (segRect(a.layout.p1, a.layout.p2, L.nodeRect(n))) bad.push(`arrow ${a.arrow.id} crosses box ${n.id}`);
    }
    if (r === "bland/web-client") {
      // every arrow of the Web client tab is level or plumb (within 4 units, so a straight line) and crosses no other arrow
      const segs = lay.arrows.map((a) => ({ id: a.arrow.id, p1: a.layout.p1, p2: a.layout.p2, bulge: a.layout.bulge ?? 0 }));
      for (const g of segs) if (Math.min(Math.abs(g.p2.x - g.p1.x), Math.abs(g.p2.y - g.p1.y)) > 4 || Math.abs(g.bulge) > 0) bad.push(`arrow ${g.id} is not a level or plumb straight line`);
      const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
      const cross = (a, b, c, d) => ccw(a, c, d) * ccw(b, c, d) < 0 && ccw(a, b, c) * ccw(a, b, d) < 0;
      for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (cross(segs[i].p1, segs[i].p2, segs[j].p1, segs[j].p2)) bad.push(`arrow ${segs[i].id} crosses arrow ${segs[j].id}`);
    }
    for (const it of items) {
      for (const n of nodes) {
        if (it.target === n.id) continue;
        if (hits(it.rect, L.nodeRect(n))) bad.push(`${it.id} overlaps box ${n.id}`);
      }
      for (const z of diagram.zones) if (hits(it.rect, zoneLabel(z))) bad.push(`${it.id} overlaps zone label ${z.id}`);
      for (const o of items) {
        if (o === it || o.id <= it.id || o.id === it.own || it.id === o.own) continue;
        if (hits(it.rect, o.rect)) bad.push(`${it.id} overlaps ${o.id}`);
      }
    }
    for (const [W, H] of [[1440, 900], [1280, 720]]) {
      const sc = Math.min((W * 0.94) / vw, (H * 0.64) / vh);
      check(bad.length === 0, `${r}/lens ${view} @${W}x${H}: ${lay.arrows.length} tags, ${lay.badges.length} badges, ${lay.markers.length} markers, max tag-to-arrow ${(maxD * sc).toFixed(1)}px, tag text ${(21 * sc).toFixed(1)}px${bad.length ? ` | ${[...new Set(bad)].join(" | ")}` : ""}`);
    }
    const want = view === "interfaces" ? lens.arrows.filter((a) => a.tag.interfaces).length : lens.arrows.filter((a) => a.tag.security && (!a.views || a.views.includes("security"))).length;
    check(lay.arrows.length === want, `${r}/lens ${view}: every arrow with a tag in this lens is drawn (${lay.arrows.length} of ${want}); future and dashboard boxes ${view === "interfaces" ? "shown" : "absent"}`);
  }
}
// ---- /twilio/architecture: the restored hand-drawn whiteboard, one board per visitor path (chat, voice) ----
{
  const dir = "app/twilio/(visitor)/architecture";
  build(`${dir}/whiteboard.ts`, "arch-wb.js");
  build(`${dir}/cards.ts`, "arch-cards.js");
  const WB = await import(pathToFileURL(join(out, "arch-wb.js")).href);
  const CARDS = await import(pathToFileURL(join(out, "arch-cards.js")).href);
  const sketchSrc = readFileSync(join(root, dir, "Sketch.tsx"), "utf8");
  const num = (name) => Number(sketchSrc.match(new RegExp(`const ${name} = ([0-9.]+)`))[1]);
  const MIN_SCALE = num("MIN_SCALE"), SUB = num("SUB"), LABEL_MIN = num("LABEL_MIN");
  const fonts = { "hop label": 21, "box label (minimum)": LABEL_MIN, "box subtitle": SUB, "zone label": 23 };
  for (const [what, size] of Object.entries(fonts)) check(size * MIN_SCALE >= 14, `twilio/arch: ${what} renders at ${(size * MIN_SCALE).toFixed(1)} px or more (min scale ${MIN_SCALE})`);
  const paths = Object.values(WB.PATHS);
  check(paths.map((p) => p.id).join("|") === "chat|voice" && paths.map((p) => p.title).join("|") === "Chat|Voice", "twilio/arch: two boards, Chat and Voice");
  // The Interfaces lens: every hop names the function or interface it calls, how it was built, and its pseudocode.
  build(`${dir}/interfaces.ts`, "arch-if.js");
  build(`${dir}/pseudo.ts`, "arch-pseudo.js");
  const IF = await import(pathToFileURL(join(out, "arch-if.js")).href);
  const PS = await import(pathToFileURL(join(out, "arch-pseudo.js")).href);
  for (const p of paths) {
    const missing = p.hops.filter((h) => { const f = IF.IFACES[p.id][h.n]; return !f || !f.tag || f.tag.length > 20 || !f.rows.length || !f.rows.some((r) => r.k === "Built in") || !f.code.length || !f.code.every((c) => PS.PSEUDO_BY_ID[c]); });
    check(missing.length === 0 && Object.keys(IF.IFACES[p.id]).length === p.hops.length, `twilio/arch/${p.id}: every hop has an interface (short tag, rows with Built in) and code steps that exist${missing.length ? ` | ${missing.map((h) => h.n).join(", ")}` : ""}`);
  }
  const twLines = PS.PSEUDO.filter((s) => !s.apis.every((a) => s.lines.some((l) => l.tw && l.t.includes(a))));
  check(twLines.length === 0, `twilio/arch: every pseudocode step shows each Twilio API it names on a highlighted line${twLines.length ? ` | ${twLines.map((s) => s.id).join(", ")}` : ""}`);
  const KNOWN = ["AccessToken", "ChatGrant", "VoiceGrant", "onMessageAdded", "messages.create", "messageAdded", "sendMessage", "new Client(", "new Device(", "device.connect", "sendDigits", "VoiceResponse", "ConversationRelay", "conversation_relay", "handoffData", "HandoffData", "on_message_ready", "send_response", "verifications.create", "verification_checks.create", "RequestValidator", "X-Twilio-Signature", "X-Records-Key", "time_limit", "response.redirect", "CallStatus", "Event Streams", "run-function", "say-play", "gather-input-on-call", "exports.handler", "memory_mode"];
  const codeBad = PS.PSEUDO.filter((s) => s.lines.length < 8 || s.lines.length > 16 || !s.lines.some((l) => KNOWN.some((k) => l.t.includes(k))) || s.lines.some((l) => /(secret|token)\s*=\s*["'][A-Za-z0-9]{12,}/i.test(l.t)));
  check(codeBad.length === 0, `twilio/arch: every code step is 8 to 16 lines and shows a real Twilio identifier${codeBad.length ? ` | ${codeBad.map((s) => `${s.id}:${s.lines.length}`).join(", ")}` : ""}`);
  const ifCopy = JSON.stringify(IF.IFACES) + JSON.stringify(PS.PSEUDO);
  check(!/[—–]/.test(ifCopy) && !/\b(just|simply|easy|easily|straightforward)\b/i.test(ifCopy), "twilio/arch: interface and code copy has no dashes and none of the banned words");
  // The Agent tab: inside Ava and the backend, on the same board machinery.
  build(`${dir}/agentboard.ts`, "arch-agent.js");
  const AG = await import(pathToFileURL(join(out, "arch-agent.js")).href);
  check(AG.AGENT.hops.every((h) => (AG.AGENT_CODE[h.n] ?? []).length && AG.AGENT_CODE[h.n].every((c) => PS.PSEUDO_BY_ID[c])), "twilio/arch/agent: every hop has code steps that exist");
  check(AG.AGENT.nodes.every((n) => AG.AGENT_BLURBS[n.id]) && !/[—–]/.test(JSON.stringify(AG)) && !/\b(just|simply|easy|easily|straightforward)\b/i.test(JSON.stringify(AG.AGENT) + JSON.stringify(AG.AGENT_BLURBS)), "twilio/arch/agent: every box has a popover; no dashes or banned words");
  const boards = [...paths, AG.AGENT, ...paths.map((p) => ({ ...p, id: `${p.id}+interfaces`, iface: true, hops: p.hops.map((h) => ({ ...h, label: IF.IFACES[p.id][h.n].tag })) }))];
  const sampled = (l) => (l.bulge ? Array.from({ length: 9 }, (_, i) => G.pointAt(l.p1, l.p2, l.bulge, i / 8)) : [l.p1, l.p2]);
  const fit = (text, w, max, min) => { const room = w - 16; const single = Math.min(max, room / (text.length * 0.44)); if (single >= min || !text.includes(" ")) return { lines: [text], size: Math.max(min, single) }; const ws = text.split(" "); let best = [text], bm = Infinity; for (let i = 1; i < ws.length; i++) { const l = [ws.slice(0, i).join(" "), ws.slice(i).join(" ")]; const m = Math.max(...l.map((x) => x.length)); if (m < bm) { bm = m; best = l; } } return { lines: best, size: Math.max(min, Math.min(max, room / (bm * 0.44))) }; };
  for (const p of boards) {
    const byId = new Map(p.nodes.map((n) => [n.id, n]));
    const ids = new Set(p.nodes.map((n) => n.id));
    check(p.hops.every((h) => ids.has(h.from) && ids.has(h.to) && [].concat(h.then ?? []).every((x) => ids.has(x))), `twilio/arch/${p.id}: every hop joins boxes on its own board`);
    const used = new Set(p.hops.flatMap((h) => [h.from, h.to, ...[].concat(h.then ?? [])]));
    check([...ids].every((id) => used.has(id)), `twilio/arch/${p.id}: only the boxes this path uses are drawn (${[...ids].filter((id) => !used.has(id)).join(", ") || "none unused"})`);
    check(p.hops.every((h) => h.detail && h.label.length <= (p.iface ? 20 : 18)), `twilio/arch/${p.id}: every hop has a step sentence and a short label`);
    const tooWide = p.nodes.filter((n) => { const f = fit(n.label, n.w, 24, LABEL_MIN); const sf = n.sub ? fit(n.sub, n.w, SUB, SUB) : { lines: [], size: SUB }; const wide = Math.max(...f.lines.map((l) => l.length * 0.44 * f.size), ...sf.lines.map((l) => l.length * 0.44 * SUB)); const tall = f.lines.length * f.size * 1.02 + (sf.lines.length ? sf.lines.length * SUB * 1.1 + 4 : 0); return wide > n.w - 6 || tall > n.h - 4; });
    check(tooWide.length === 0, `twilio/arch/${p.id}: every box label and subtitle fits its box${tooWide.length ? ` | ${tooWide.map((n) => n.id).join(", ")}` : ""}`);
    const boxes = [...p.zones, ...p.nodes];
    const vw = Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x)) + 32;
    for (const s of [1360 / vw, MIN_SCALE]) {
      const lay = L.avoidOverlaps(L.layoutHops(p, byId, {}), p.nodes);
      const geo = lay.map((l) => ({ l, g: L.hopGeometry(l, 1) }));
      const bad = [];
      let maxD = 0;
      geo.forEach(({ l, g }, i) => {
        const msgs = [];
        if (!l.self) { const pts = sampled(l); let d = Infinity; for (let q = 1; q < pts.length; q++) d = Math.min(d, dist({ x: g.cx, y: g.cy }, pts[q - 1], pts[q])); maxD = Math.max(maxD, d * s); if (d * s > 24) msgs.push(`${(d * s).toFixed(0)}px from its arrow`); }
        for (const n of p.nodes) if (g.rects.some((r) => hits(r, L.nodeRect(n)))) msgs.push(`label overlaps box ${n.id}`);
        geo.forEach((o, j) => {
          if (j === i || o.l.self) return;
          const pts = sampled(o.l);
          if (pts.some((pt, q) => q > 0 && segRect(pts[q - 1], pt, g.rects[0]))) msgs.push(`badge on arrow ${o.l.hop.n}`);
          if (pts.some((pt, q) => q > 0 && segRect(pts[q - 1], pt, g.rects[1]))) msgs.push(`label on arrow ${o.l.hop.n}`);
          if (j < i && g.rects.some((r) => o.g.rects.some((q) => hits(r, q)))) msgs.push(`overlaps label ${o.l.hop.n}`);
        });
        const pts = sampled(l);
        for (const n of p.nodes) if (n.id !== l.hop.from && n.id !== l.hop.to && pts.some((pt, q) => q > 0 && segRect(pts[q - 1], pt, L.nodeRect(n)))) msgs.push(`arrow crosses box ${n.id}`);
        let prev = byId.get(l.hop.to);
        for (const id of [].concat(l.hop.then ?? [])) {
          const next = byId.get(id);
          const [a, b] = G.endpoints(prev, next);
          for (const n of p.nodes) if (n !== prev && n !== next && segRect(a, b, L.nodeRect(n))) msgs.push(`then ${prev.id}>${id} crosses box ${n.id}`);
          for (const o of geo) for (const rc of o.g.rects) if (segRect(a, b, rc)) msgs.push(`then ${prev.id}>${id} runs through the label of hop ${o.l.hop.n}`);
          prev = next;
        }
        if (msgs.length) bad.push(`${l.hop.n}: ${msgs.join(", ")}`);
      });
      check(bad.length === 0, `twilio/arch/${p.id} @scale ${s.toFixed(2)}: ${p.hops.length} hops, max badge-to-arrow ${maxD.toFixed(1)}px${bad.length ? ` | ${bad.join(" | ")}` : ""}`);
    }
  }
  const { CHAT, VOICE, NODE_CARDS, BROWSER_NOTES, BOX_BLURBS } = WB;
  const has = (p, id) => p.nodes.some((n) => n.id === id);
  check(["chat", "conversations", "api", "agent", "model", "tools", "records", "verify"].every((id) => has(CHAT, id)) && !["relay", "voiceapp", "studio", "voice"].some((id) => has(CHAT, id)), "twilio/arch/chat: browser chat, Conversations, webhooks, agent, model, tools, records and Verify; no voice-only boxes");
  check(["voice", "voiceapp", "relay", "agent", "orchestrator", "model", "tools", "records", "verify", "studio", "function", "fallback", "api"].every((id) => has(VOICE, id)) && !["conversations", "chat"].some((id) => has(VOICE, id)), "twilio/arch/voice: Voice SDK, TwiML App, ConversationRelay, Agent Connect, Orchestrator and Memory, model, tools, records, Verify, Studio, Function, fallback, webhooks; no chat-only boxes");
  check(VOICE.nodes.find((n) => n.id === "agent").sub === "Agent Connect" && VOICE.nodes.find((n) => n.id === "orchestrator").label.includes("Memory"), "twilio/arch/voice: the agent box names Agent Connect, and Orchestrator names Memory");
  for (const p of paths) {
    const v = p.nodes.find((n) => n.id === "verify");
    const vh = p.hops.filter((h) => h.to === "verify");
    check(v.status === "production" && /simulated/i.test(v.sub) && vh.length === 1 && vh.every((h) => h.built === false && /simulated/i.test(h.detail)), `twilio/arch/${p.id}: Verify is drawn as simulated (dashed box, dashed hop, step says so)`);
  }
  check(VOICE.hops.some((h) => h.from === "voiceapp" && h.to === "api" && h.style === "async" && /status/i.test(h.label)) && VOICE.hops.some((h) => h.to === "fallback" && h.style === "failure") && VOICE.hops.some((h) => h.to === "studio") && VOICE.hops.some((h) => h.from === "studio" && h.to === "function"), "twilio/arch/voice: status callbacks, fallback Function (failure path), Studio handoff and Function lookup are drawn");
  const boardText = JSON.stringify(paths) + JSON.stringify(BROWSER_NOTES);
  check(!/\bSMS\b|text message|texting|\btexts?\b|reminder|waitlist/i.test(boardText.replace(/"text":|speech to text|plain text|text both ways|text back|into text|the text|Ava's text/gi, "")), "twilio/arch: no texting, SMS reminders or waitlist on either board");
  const copy = boardText + JSON.stringify(CARDS.CARDS) + JSON.stringify(CARDS.WHICH_PATH);
  check(!/[—–]/.test(copy) && !/\b(just|simply|easy|easily|straightforward)\b/i.test(copy), "twilio/arch: board and card copy has no dashes and none of the banned words");
  const allNodes = new Set(paths.flatMap((p) => p.nodes.map((n) => n.id)));
  check([...allNodes].every((id) => NODE_CARDS[id]?.length || BROWSER_NOTES[id]) && Object.values(NODE_CARDS).flat().every((id) => CARDS.CARDS[id]), "twilio/arch: every box opens a card or a browser note, and every card it names exists");
  const blurbBad = [...allNodes].filter((id) => {
    const t = BOX_BLURBS[id] ?? "";
    const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    return !t || sentences > 2 || t.split(/\s+/).length > 40;
  });
  check(blurbBad.length === 0 && !/[—–]/.test(JSON.stringify(BOX_BLURBS)) && !/\b(just|simply|easy|easily|straightforward)\b/i.test(JSON.stringify(BOX_BLURBS)), `twilio/arch: every box popover is 1 to 2 sentences and at most 40 words${blurbBad.length ? " | bad: " + blurbBad.join(",") : ""}`);
  const reachable = new Set(Object.values(NODE_CARDS).flat());
  check(Object.keys(CARDS.CARDS).every((id) => reachable.has(id)), `twilio/arch: all ${Object.keys(CARDS.CARDS).length} component cards are reachable from a box`);
}
if (process.env.DEBUG_HOP) {
  const [r, fid] = process.env.DEBUG_HOP.split(":");
  const { diagram, config, flows } = routes[r];
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const f = flows.find((x) => x.id === fid);
  const lay = L.avoidOverlaps(L.layoutHops(f, byId, config.tweaks), diagram.nodes);
  for (const l of lay) { const g = L.hopGeometry(l, 1); console.log(l.hop.n, l.hop.from, "->", l.hop.to, JSON.stringify(l.p1.x|0)+","+(l.p1.y|0), "->", (l.p2.x|0)+","+(l.p2.y|0), "auto", JSON.stringify(l.auto), "badge", g.cx|0, g.cy|0, g.lines.join("/")); }
}
process.exit(failed ? 1 : 0);
