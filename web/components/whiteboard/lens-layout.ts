// Lens layer layout (pure, no React): where each arrow's one tag, each box's one badge and each tool's info marker sit.
// Tags are placed by the same overlap avoidance as the flow hops, with every box, badge, marker and zone label as an obstacle.
import type { DiagramNode, DiagramZone } from "@/components/diagram/types";
import type { Flow } from "@/lib/flows";
import type { LensArrow, LensBadge, LensConfig, LensView } from "@/lib/lenses";
import { avoidOverlaps, hopGeometry, layoutHops, type HopLayout, type Rect } from "./layout";

export const BADGE_FS = 19;
export const BADGE_H = 26;
export const MARKER_R = 9;
const TAG_MAX_DIST = 46;
const LABEL_CH = 22 * 0.5;

export type PlacedTag = { text: string; tx: number; ty: number; anchor: "start" | "middle" | "end"; cx: number; cy: number; lines: string[]; /** Text extent. */ text_r: Rect; /** The dot where the tag meets its arrow. */ dot: Rect; /** Click area. */ hit: Rect };
export type PlacedArrow = { arrow: LensArrow; layout: HopLayout; tag: PlacedTag; faint: Array<{ from: DiagramNode; to: DiagramNode }> };
export type PlacedBadge = { badge: LensBadge; rect: Rect; cx: number; cy: number };
export type PlacedMarker = { id: string; cx: number; cy: number; rect: Rect };
export type LensLayout = {
  view: LensView;
  arrows: PlacedArrow[];
  badges: PlacedBadge[];
  markers: PlacedMarker[];
  /** Everything a tag must not touch, as boxes (nodes, extra nodes, badges, markers, zone labels). */
  obstacles: DiagramNode[];
};

const box = (id: string, r: Rect): DiagramNode => ({ id, label: id, x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0, status: "built" });
const rectOf = (n: { x: number; y: number; w: number; h: number }): Rect => ({ x0: n.x, x1: n.x + n.w, y0: n.y, y1: n.y + n.h });

function targetRect(id: string, zones: DiagramZone[], nodes: DiagramNode[]): Rect | null {
  if (id === "tool-column") {
    const stages = zones.filter((z) => z.id.startsWith("stage-"));
    if (!stages.length) return null;
    return { x0: Math.min(...stages.map((z) => z.x)), x1: Math.max(...stages.map((z) => z.x + z.w)), y0: Math.min(...stages.map((z) => z.y)), y1: Math.max(...stages.map((z) => z.y + z.h)) };
  }
  const t = zones.find((z) => z.id === id) ?? nodes.find((n) => n.id === id);
  return t ? rectOf(t) : null;
}

export function badgeRect(b: LensBadge, t: Rect): Rect {
  const w = b.text.length * BADGE_FS * 0.5 + 18;
  if (b.place === "above-right") return { x0: t.x1 - w, x1: t.x1, y0: t.y0 - BADGE_H - 4, y1: t.y0 - 4 };
  if (b.place === "top-right") return { x0: t.x1 - w - 8, x1: t.x1 - 8, y0: t.y0 - BADGE_H / 2, y1: t.y0 + BADGE_H / 2 };
  return { x0: t.x1 - w - 10, x1: t.x1 - 10, y0: t.y1 - 7, y1: t.y1 - 7 + BADGE_H };
}

export function markerRect(n: DiagramNode): Rect & { cx: number; cy: number } {
  const cx = n.x + n.w - 8;
  const cy = n.y + 1;
  return { x0: cx - MARKER_R, x1: cx + MARKER_R, y0: cy - MARKER_R, y1: cy + MARKER_R, cx, cy };
}

/** Whether an arrow shows in a lens. */
export const arrowVisible = (a: LensArrow, view: LensView) => (a.views ? a.views.includes(view) : true) && !!a.tag[view];

export function layoutLens(view: LensView, lens: LensConfig, zones: DiagramZone[], nodes: DiagramNode[], tweaks?: Record<string, { bulge?: number }>): LensLayout {
  const all = [...nodes, ...lens.extraNodes];
  const byId = new Map(all.map((n) => [n.id, n]));

  const badges: PlacedBadge[] = [];
  for (const b of lens.badges) {
    if (!b.views.includes(view)) continue;
    const t = targetRect(b.target, zones, all);
    if (!t) continue;
    const rect = badgeRect(b, t);
    badges.push({ badge: b, rect, cx: (rect.x0 + rect.x1) / 2, cy: (rect.y0 + rect.y1) / 2 });
  }
  const markers: PlacedMarker[] = [];
  if (view === "interfaces") {
    for (const id of Object.keys(lens.tools)) {
      const n = byId.get(id);
      if (!n) continue;
      const { cx, cy, ...rect } = markerRect(n);
      markers.push({ id, cx, cy, rect });
    }
  }

  const labelRects = zones.map((z) => box(`label:${z.id}`, { x0: z.x + 12, x1: z.x + 16 + (z.short ?? z.label).length * LABEL_CH, y0: z.y + 3, y1: z.y + 30 }));
  const obstacles = [...all, ...badges.map((b) => box(`badge:${b.badge.id}`, b.rect)), ...markers.map((m) => box(`marker:${m.id}`, m.rect)), ...labelRects];

  const visible = lens.arrows.filter((a) => arrowVisible(a, view));
  const flow: Flow = {
    id: view,
    title: view,
    hops: visible.map((a) => ({ n: a.id, label: a.tag[view] as string, from: a.from, to: a.to, style: a.async ? ("async" as const) : undefined })),
  };
  const tw: Record<string, { bulge?: number }> = { ...tweaks };
  for (const a of visible) if (a.bulge) tw[`${view}:${a.id}`] = { bulge: a.bulge, ...tw[`${view}:${a.id}`] };
  const placed = avoidOverlaps(layoutHops(flow, byId, tw), obstacles, TAG_MAX_DIST);

  const arrows: PlacedArrow[] = placed.map((layout) => {
    const arrow = visible.find((a) => a.id === layout.hop.n) as LensArrow;
    const g = hopGeometry(layout, 1, true);
    const text = g.rects[1];
    const tag: PlacedTag = {
      text: layout.hop.label,
      tx: g.tx,
      ty: g.ty,
      anchor: g.anchor as PlacedTag["anchor"],
      cx: g.cx,
      cy: g.cy,
      lines: g.lines,
      text_r: text,
      dot: { x0: g.cx - 7, x1: g.cx + 7, y0: g.cy - 7, y1: g.cy + 7 },
      hit: { x0: Math.min(text.x0, g.cx - 10) - 4, x1: Math.max(text.x1, g.cx + 10) + 4, y0: Math.min(text.y0, g.cy - 10) - 4, y1: Math.max(text.y1, g.cy + 10) + 4 },
    };
    const faint = (arrow.also ?? []).flatMap((p) => {
      const from = byId.get(p.from);
      const to = byId.get(p.to);
      return from && to ? [{ from, to }] : [];
    });
    return { arrow, layout, tag, faint };
  });

  return { view, arrows, badges, markers, obstacles };
}
