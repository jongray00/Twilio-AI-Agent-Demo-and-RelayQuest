// Hop layout for the whiteboard sketch: where each arrow runs and where its number and label sit (pure, no React).
import { endpoints, pointAt, type Pt } from "@/components/diagram/geometry";
import type { DiagramNode } from "@/components/diagram/types";
import type { Flow, FlowHop } from "@/lib/flows";
import { noise, roughEdge } from "./sketch";
import type { HopTweak } from "./types";

export const EDGE_AMP = 3;
export const SPACING = 26;
export const LABEL = 21;


/** Same split for hop labels: one line unless the arrow is too short for it. */
function splitLabel(label: string, room: number): string[] {
  if (label.length * LABEL * 0.44 <= room || !label.includes(" ")) return [label];
  const words = label.split(" ");
  let best = [label];
  let bestMax = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const m = Math.max(l[0].length, l[1].length);
    if (m < bestMax) {
      bestMax = m;
      best = l;
    }
  }
  return best;
}

export type HopLayout = { hop: FlowHop; key: string; p1: Pt; p2: Pt; bulge: number; self: boolean; node?: DiagramNode; tweak: HopTweak; /** Place in its bundle of parallel arrows: -(n-1)/2 .. (n-1)/2, 0 when alone. */ rank: number; bundle: boolean; /** Offset found by overlap avoidance, on top of the tweak. */ auto?: { dx: number; dy: number; side?: "r" | "l" | "t" | "b" } };

/** Straight arrows between the boxes' facing edges; parallel arrows between the same pair are spaced apart. */
export function layoutHops(flow: Flow, byId: Map<string, DiagramNode>, tweaks: Record<string, HopTweak> | undefined): HopLayout[] {
  const pairKey = (h: FlowHop) => [h.from, h.to].sort().join("|");
  const groups = new Map<string, FlowHop[]>();
  for (const h of flow.hops) {
    if (h.from === h.to) continue;
    const g = groups.get(pairKey(h)) ?? [];
    g.push(h);
    groups.set(pairKey(h), g);
  }
  return flow.hops.flatMap((hop): HopLayout[] => {
    const a = byId.get(hop.from);
    const b = byId.get(hop.to);
    const key = `${flow.id}:${hop.n}`;
    const tweak = tweaks?.[key] ?? {};
    if (!a || !b) return [];
    if (a === b) return [{ hop, key, p1: { x: a.x, y: a.y }, p2: { x: a.x, y: a.y }, bulge: 0, self: true, node: a, tweak, rank: 0, bundle: false }];
    const g = groups.get(pairKey(hop)) ?? [hop];
    const idx = g.indexOf(hop);
    const canonical = hop.from < hop.to;
    const off = ((idx - (g.length - 1) / 2) * SPACING + (tweak.off ?? 0)) * (canonical ? 1 : -1);
    const [p1, p2] = endpoints(a, b, off);
    return [{ hop, key, p1, p2, bulge: tweak.bulge ?? 0, self: false, tweak, rank: idx - (g.length - 1) / 2, bundle: g.length > 1 }];
  });
}


export const BADGE_R = 15;

/** Everything that places one hop's badge and label; shared by the drawing and by overlap avoidance. */
export function hopGeometry(L: HopLayout, j: number, measureOnly = false) {
  const { hop } = L;
  const k = noise(`hop:${L.key}`, 8);
  let line = "";
  let heads = "";
  let center: Pt;
  let room: number;
  if (L.self && L.node) {
    const n = L.node;
    const x = n.x + n.w - 38;
    const y = n.y;
    line = `M${x} ${y} C${x} ${y - 30} ${x + 34} ${y - 30} ${x + 32} ${y - 3}`;
    heads = `M${x + 22} ${y - 12} L${x + 32} ${y - 2} L${x + 40} ${y - 14}`;
    center = { x: x + 70, y: y - 30 };
    room = 1000;
  } else {
    if (!measureOnly) {
      const r = roughEdge(L.p1, L.p2, false, k, EDGE_AMP * j, L.bulge);
      line = r.line;
      heads = r.heads;
    }
    const dx = Math.abs(L.p2.x - L.p1.x);
    const dy = Math.abs(L.p2.y - L.p1.y);
    // Parallel arrows that are not level spread their labels along the line so they do not stack on each other.
    const t = dy > 0.25 * dx ? 0.5 + L.rank * 0.3 : 0.5;
    center = pointAt(L.p1, L.p2, L.bulge, t);
    room = Math.hypot(L.p2.x - L.p1.x, L.p2.y - L.p1.y) - 24;
  }
  const steep = !L.self && Math.abs(L.p2.y - L.p1.y) > Math.abs(L.p2.x - L.p1.x);
  const lines = steep ? [hop.label] : splitLabel(hop.label, room - 40);
  const textW = Math.max(...lines.map((l) => l.length)) * LABEL * 0.44;
  const textH = (lines.length - 1) * LABEL * 0.95 + LABEL;
  const R = BADGE_R;
  // The badge sits on the arrow; its label goes to one side of it (right unless the avoidance picked another).
  const cx = center.x + (L.tweak.dx ?? 0) + (L.auto?.dx ?? 0);
  const cy = center.y + (L.tweak.dy ?? 0) + (L.auto?.dy ?? 0);
  const side = L.auto?.side ?? "r";
  const anchor = side === "r" ? "start" : side === "l" ? "end" : "middle";
  const tx = side === "r" ? cx + R + 6 : side === "l" ? cx - R - 6 : cx;
  const mid = side === "r" || side === "l" ? cy : side === "b" ? cy + R + 4 + textH / 2 : cy - R - 4 - textH / 2;
  const ty = mid - textH / 2 + LABEL * 0.8;
  const x0 = anchor === "start" ? tx : anchor === "end" ? tx - textW : tx - textW / 2;
  const badge: Rect = { x0: cx - R, x1: cx + R, y0: cy - R, y1: cy + R };
  const text: Rect = { x0: x0 - 1, x1: x0 + textW + 1, y0: mid - textH * 0.42, y1: mid + textH * 0.42 };
  return { line, heads, lines, cx, cy, R, tx, ty, anchor, rects: [badge, text] };
}

export type Rect = { x0: number; x1: number; y0: number; y1: number };
const hits = (a: Rect, b: Rect, pad: number) => a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;

/** The arrow as a polyline (bowed arrows sampled), for distance and crossing tests. */
function polyline(L: HopLayout): Pt[] {
  if (L.self) return [];
  if (!L.bulge) return [L.p1, L.p2];
  return Array.from({ length: 9 }, (_, i) => pointAt(L.p1, L.p2, L.bulge, i / 8));
}

function segHitsRect(a: Pt, b: Pt, r: Rect, pad: number): boolean {
  const x0 = r.x0 - pad, x1 = r.x1 + pad, y0 = r.y0 - pad, y1 = r.y1 + pad;
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/** Distance from p to the polyline. */
function distTo(p: Pt, pts: Pt[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const vx = b.x - a.x, vy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
    best = Math.min(best, Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t)));
  }
  return best;
}

export const nodeRect = (n: DiagramNode): Rect => ({ x0: n.x, x1: n.x + n.w, y0: n.y, y1: n.y + n.h });

/**
 * Nudge each badge and label, in hop order, to the nearest spot where it stays within `maxDist` of its own
 * arrow and touches no box, no other arrow and no other label. When no such spot exists the least bad one wins
 * (the whiteboard tweaks in the route config move the arrow or the label by hand for those).
 */
export function avoidOverlaps(layouts: HopLayout[], nodes: DiagramNode[] = [], maxDist = 22): HopLayout[] {
  const tries: Array<[number, number, "r" | "l" | "t" | "b"]> = [];
  const PEN = { r: 0, b: 5, t: 5, l: 8 };
  for (const side of ["r", "b", "t", "l"] as const) for (let dy = -40; dy <= 40; dy += 2) for (let dx = -200; dx <= 200; dx += 5) tries.push([dx, dy, side]);
  tries.sort((p, q) => Math.hypot(p[0], p[1]) + PEN[p[2]] - (Math.hypot(q[0], q[1]) + PEN[q[2]]));
  const boxes = nodes.map(nodeRect);
  const lines = layouts.map(polyline);
  const out = [...layouts];
  const rects: Rect[][] = layouts.map(() => []);
  const search = (li: number) => {
    const L = layouts[li];
    const others = rects.flatMap((r, i) => (i === li ? [] : r));
    let best: { cost: number; cand: HopLayout; rs: Rect[] } | null = null;
    for (const [dx, dy, side] of tries) {
      const cand = { ...L, auto: { dx, dy, side } };
      const g = hopGeometry(cand, 1, true);
      const rs = g.rects;
      let cost = 0;
      if (!L.self && distTo({ x: g.cx, y: g.cy }, lines[li]) > maxDist) cost += 4;
      if (rs.some((r) => boxes.some((b) => hits(r, b, 2)))) cost += 3;
      if (lines.some((pl, i) => i !== li && pl.some((p, k) => k > 0 && segHitsRect(pl[k - 1], p, rs[0], 3)))) cost += 2;
      if (lines.some((pl, i) => i !== li && pl.some((p, k) => k > 0 && segHitsRect(pl[k - 1], p, rs[1], 1)))) cost += 1;
      if (rs.some((r) => others.some((p) => hits(r, p, 1)))) cost += 2;
      if (!best || cost < best.cost) best = { cost, cand, rs };
      if (cost === 0) break;
    }
    return best as { cost: number; cand: HopLayout; rs: Rect[] };
  };
  // Greedy placement depends on order: hops that ended in conflict are placed first on the next attempt.
  const priority = layouts.map(() => 0);
  let bestOut = out.slice();
  let bestCosts = layouts.map(() => 1);
  let bestTotal = Infinity;
  for (let attempt = 0; attempt < 12; attempt++) {
    rects.forEach((_, i) => (rects[i] = []));
    const costs = layouts.map(() => 0);
    const order = layouts.map((_, i) => i).sort((p, q) => priority[q] - priority[p] || p - q);
    for (const li of order) {
      const b = search(li);
      out[li] = b.cand;
      rects[li] = b.rs;
      costs[li] = b.cost;
    }
    const total = costs.reduce((x, y) => x + y, 0);
    if (total < bestTotal) {
      bestTotal = total;
      bestOut = out.slice();
      bestCosts = costs.slice();
    }
    if (total === 0) break;
    costs.forEach((c, i) => {
      if (c > 0) priority[i] += 1;
    });
  }
  void bestCosts;
  return bestOut;
}
