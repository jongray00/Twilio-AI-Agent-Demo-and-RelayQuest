"use client";

import { useMemo, type KeyboardEvent, type MouseEvent } from "react";
import type { DiagramNode } from "@/components/diagram/types";
import { endpoints } from "@/components/diagram/geometry";
import type { LensCard, LensView } from "@/lib/lenses";
import { BADGE_FS, BADGE_H, MARKER_R, type LensLayout, type PlacedArrow } from "./lens-layout";
import { EDGE_AMP, LABEL } from "./layout";
import { BOARD, FONT, INK, PHI_INK, PROD, SAFE_INK } from "./palette";
import { noise, roughEdge } from "./sketch";

/** What a click or Enter on a lens item reports: which item, its card, where it sits (svg x) and the element to refocus on close. */
export type OpenLens = { key: string; card: LensCard; x: number; opener: Element };
type Open = (o: OpenLens) => void;

/** Pointer and keyboard handlers that open `card`; the clicked element is remembered as the opener. */
const opens = (open: Open, key: string, card: LensCard | undefined, x: number) => ({
  onClick: (ev: MouseEvent<SVGElement>) => {
    ev.stopPropagation();
    if (card) open({ key, card, x, opener: ev.currentTarget });
  },
  onKeyDown: (ev: KeyboardEvent<SVGElement>) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    ev.stopPropagation();
    if (card) open({ key, card, x, opener: ev.currentTarget });
  },
});

const tagInk = (view: LensView, text: string, future?: boolean) => (future ? PROD : view === "security" ? (text.startsWith("no PHI") ? SAFE_INK : PHI_INK) : INK);

function Lock({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g transform={`translate(${cx - 8} ${cy - 9})`} aria-hidden>
      <rect x={0} y={8} width={16} height={11} rx={2.5} fill={color} stroke={BOARD} strokeWidth={2} />
      <path d="M3.5 8 V5.5 a4.5 4.5 0 0 1 9 0 V8" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
    </g>
  );
}

function ArrowShape({ pa, view, activeKey, open }: { pa: PlacedArrow; view: LensView; activeKey: string | null; open: Open }) {
  const { arrow, layout, tag } = pa;
  const key = `arrow:${arrow.id}`;
  const card = arrow.card[view];
  const color = tagInk(view, tag.text, arrow.future);
  const mainOp = arrow.future ? 0.4 : 0.9;
  const dash = arrow.future ? "11 9" : arrow.async ? "13 9" : undefined;
  const edge = useMemo(() => roughEdge(layout.p1, layout.p2, !!arrow.bidirectional, noise(`lens:${arrow.id}`, 8), EDGE_AMP, layout.bulge), [layout, arrow]);
  const faintEdges = useMemo(
    () =>
      pa.faint.map((f) => {
        const [a, b] = endpoints(f.from, f.to);
        return { id: `${f.from.id}>${f.to.id}`, ...roughEdge(a, b, false, noise(`lens:${f.from.id}>${f.to.id}`, 8), EDGE_AMP) };
      }),
    [pa.faint],
  );
  const on = activeKey === key;
  const hit = tag.hit;
  const h = opens(open, key, card, tag.cx);
  return (
    <g>
      {faintEdges.map((f) => (
        <g key={f.id}>
          <path d={f.line} fill="none" stroke={color} strokeWidth={1.8} opacity={0.3} strokeLinecap="round" />
          <path d={f.heads} fill="none" stroke={color} strokeWidth={2} opacity={0.3} strokeLinecap="round" strokeLinejoin="round" />
          <path d={f.line} fill="none" stroke="transparent" strokeWidth={14} style={{ cursor: "pointer" }} onClick={h.onClick} />
        </g>
      ))}
      <path d={edge.line} fill="none" stroke={color} strokeWidth={on ? 4 : 2.8} strokeDasharray={dash} strokeLinecap="butt" opacity={mainOp} />
      <path d={edge.heads} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" opacity={mainOp} />
      <path d={edge.line} fill="none" stroke="transparent" strokeWidth={18} style={{ cursor: "pointer" }} onClick={h.onClick} />
      <g role="button" tabIndex={0} aria-label={`${tag.text}. Open details`} aria-expanded={on} className="wb-lens-item" style={{ cursor: "pointer" }} {...h}>
        <rect className="wb-ring" x={hit.x0} y={hit.y0} width={hit.x1 - hit.x0} height={hit.y1 - hit.y0} rx={8} fill="transparent" stroke="none" />
        <text
          x={tag.tx} y={tag.ty} textAnchor={tag.anchor} fontSize={LABEL} fontWeight={700} fill={color}
          stroke={BOARD} strokeWidth={6} paintOrder="stroke" opacity={arrow.future ? 0.8 : 1}
          textDecoration={on ? "underline" : undefined} style={{ fontFamily: FONT }}
        >
          {tag.lines.map((l, i) => (
            <tspan key={i} x={tag.tx} dy={i === 0 ? 0 : LABEL * 0.95}>{l}</tspan>
          ))}
        </text>
        {view === "security" && arrow.lock ? <Lock cx={tag.cx} cy={tag.cy} color={color} /> : <circle cx={tag.cx} cy={tag.cy} r={on ? 6.5 : 5} fill={color} stroke={BOARD} strokeWidth={2} />}
      </g>
    </g>
  );
}

/** The lens drawn over the board, in diagram coordinates. */
export function LensLayer({ layout, toolNodes, toolCards, activeKey, open }: { layout: LensLayout; toolNodes: Map<string, DiagramNode>; toolCards: Record<string, LensCard>; activeKey: string | null; open: Open }) {
  const view = layout.view;
  return (
    <g className="wb-lens">
      {layout.arrows.map((pa) => (
        <ArrowShape key={pa.arrow.id} pa={pa} view={view} activeKey={activeKey} open={open} />
      ))}
      {layout.badges.map(({ badge, rect, cx, cy }) => {
        const on = activeKey === `badge:${badge.id}`;
        const color = INK;
        return (
          <g key={badge.id} role="button" tabIndex={0} aria-label={`${badge.text} badge. Open details`} aria-expanded={on} className="wb-lens-item" style={{ cursor: "pointer" }} {...opens(open, `badge:${badge.id}`, badge.card, cx)}>
            <rect className="wb-ring" x={rect.x0 - 3} y={rect.y0 - 3} width={rect.x1 - rect.x0 + 6} height={BADGE_H + 6} rx={BADGE_H / 2 + 3} fill="transparent" stroke="none" />
            <rect x={rect.x0} y={rect.y0} width={rect.x1 - rect.x0} height={BADGE_H} rx={BADGE_H / 2} fill={on ? color : BOARD} stroke={color} strokeWidth={2.4} />
            <text x={cx} y={cy + BADGE_FS * 0.32} textAnchor="middle" fontSize={BADGE_FS} fontWeight={700} fill={on ? BOARD : color} style={{ fontFamily: FONT }}>
              {badge.text}
            </text>
          </g>
        );
      })}
      {layout.markers.map((m) => {
        const n = toolNodes.get(m.id);
        if (!n) return null;
        const on = activeKey === `tool:${m.id}`;
        return (
          <g key={m.id} role="button" tabIndex={0} aria-label={`${n.label}, tool interface. Open details`} aria-expanded={on} className="wb-lens-item" style={{ cursor: "pointer" }} {...opens(open, `tool:${m.id}`, toolCards[m.id], n.x + n.w / 2)}>
            <rect className="wb-ring" x={n.x - 3} y={n.y - 3} width={n.w + 6} height={n.h + 6} rx={11} fill="transparent" stroke="none" />
            <circle cx={m.cx} cy={m.cy} r={MARKER_R} fill={on ? PROD : INK} stroke={BOARD} strokeWidth={2} />
            <text x={m.cx} y={m.cy + 6.5} textAnchor="middle" fontSize={19} fontWeight={700} fill={BOARD} style={{ fontFamily: FONT }}>i</text>
          </g>
        );
      })}
    </g>
  );
}
