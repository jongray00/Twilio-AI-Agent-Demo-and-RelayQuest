"use client";

// The hand-drawn whiteboard, drawn inside the page (not full screen): zones, the boxes of one path, and its
// numbered hops revealed one per step. Built on the shared marker geometry in components/whiteboard.

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { endpoints } from "@/components/diagram/geometry";
import type { DiagramNode, DiagramZone, ZoneTone } from "@/components/diagram/types";
import { thenChain, type FlowHop } from "@/lib/flows";
import { avoidOverlaps, EDGE_AMP, hopGeometry, LABEL, layoutHops, type HopLayout } from "@/components/whiteboard/layout";
import { BOARD, FONT, INK, MUTED, PROD, RED } from "@/components/whiteboard/palette";
import { noise, roughEdge, roughRectPath } from "@/components/whiteboard/sketch";
import type { BoardPath } from "./whiteboard";

const BOX_AMP = 3.4;
const ZONE_AMP = 5;
const MAX_TILT = 1.1;
const LABEL_MAX = 24;
const LABEL_MIN = 19;
const SUB = 18;
const CH = 0.44;
/** Below this scale the sketch stops shrinking and scrolls sideways, so its smallest text stays at 14 px or more. */
export const MIN_SCALE = 0.8;
const HIGHLIGHT = "#fde9a6";

const ZONE_LOOK: Record<ZoneTone, { fill?: string; stroke: string; dash?: string; label: string }> = {
  plain: { stroke: "#8fa3b3", label: "#4f6272" },
  baa: { stroke: "#2a7f86", dash: "12 9", label: "#1d5f66" },
  phi: { fill: "#efcfc2", stroke: "#b4531f", label: "#8a3a10" },
  model: { fill: "#e4daf3", stroke: "#6b4fa0", dash: "12 9", label: "#54397f" },
};

function split(text: string): string[] {
  const words = text.split(" ");
  let best = [text];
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

/** One or two lines at a size that fits the box width, never below the minimum. */
export function fitText(text: string, w: number, max: number, min: number): { lines: string[]; size: number } {
  const room = w - 16;
  const single = Math.min(max, room / (text.length * CH));
  if (single >= min || !text.includes(" ")) return { lines: [text], size: Math.max(min, single) };
  const lines = split(text);
  const longest = Math.max(...lines.map((l) => l.length));
  return { lines, size: Math.max(min, Math.min(max, room / (longest * CH))) };
}

function Stroke({ d, color, width, dash, animate, delay = 0, opacity, cap = "round" }: {
  d: string; color: string; width: number; dash?: string; animate: boolean; delay?: number; opacity?: number; cap?: "round" | "butt";
}) {
  const maskId = useId().replace(/:/g, "");
  const style = { animationDelay: `${delay}s` };
  if (!dash) {
    return <path d={d} pathLength={1} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" opacity={opacity} className={animate ? "wb-draw" : undefined} style={style} />;
  }
  return (
    <>
      {animate && (
        <mask id={maskId} maskUnits="userSpaceOnUse" x={-5000} y={-5000} width={10000} height={10000}>
          <path d={d} pathLength={1} fill="none" stroke="#fff" strokeWidth={width + 12} className="wb-draw" style={style} />
        </mask>
      )}
      <path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap={cap} strokeLinejoin="round" strokeDasharray={dash} opacity={opacity} mask={animate ? `url(#${maskId})` : undefined} />
    </>
  );
}

function ZoneShape({ zone, delay, animate }: { zone: DiagramZone; delay: number; animate: boolean }) {
  const k = useMemo(() => noise(`zone:${zone.id}`, 16), [zone.id]);
  const look = ZONE_LOOK[zone.tone ?? "plain"];
  const d = roughRectPath(zone.x, zone.y, zone.w, zone.h, 14, k, ZONE_AMP);
  return (
    <g>
      {look.fill && <path d={d} fill={look.fill} opacity={0.45} stroke="none" className={animate ? "wb-fade" : undefined} style={{ animationDelay: `${delay}s` }} />}
      <Stroke d={d} color={look.stroke} width={2.4} dash={look.dash} animate={animate} delay={delay} />
      <text x={zone.x + 14} y={zone.y + 26} fontSize={23} fontWeight={700} fill={look.label} style={{ fontFamily: FONT }}>
        {zone.label}
      </text>
    </g>
  );
}

function NodeShape({ node, delay, animate, lit, selected, onOpen }: {
  node: DiagramNode; delay: number; animate: boolean; lit: boolean; selected: boolean; onOpen: (id: string) => void;
}) {
  const k = useMemo(() => noise(`node:${node.id}`, 18), [node.id]);
  const k2 = useMemo(() => noise(`node2:${node.id}`, 18), [node.id]);
  const simulated = node.status === "production";
  const cx = node.x + node.w / 2;
  const cy = node.y + node.h / 2;
  const tilt = k[16] * MAX_TILT;
  const d = roughRectPath(node.x, node.y, node.w, node.h, 10, k, BOX_AMP);
  const d2 = roughRectPath(node.x, node.y, node.w, node.h, 10, k2, BOX_AMP);
  const label = fitText(node.label, node.w, LABEL_MAX, LABEL_MIN);
  const sub = node.sub ? fitText(node.sub, node.w, SUB, SUB) : null;
  const ink = simulated ? PROD : INK;
  const lineH = label.size * 1.02;
  const subH = sub ? sub.lines.length * SUB * 1.1 + 4 : 0;
  const top = cy - (label.lines.length * lineH + subH) / 2;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onOpen(node.id);
    }
  };
  return (
    <g
      transform={`rotate(${tilt.toFixed(3)} ${cx} ${cy})`}
      role="button"
      tabIndex={0}
      aria-label={`${node.label}${node.sub ? `, ${node.sub}` : ""}: show details`}
      aria-pressed={selected}
      className="cl-sk-node"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(node.id);
      }}
      onKeyDown={onKey}
    >
      <path d={d} fill={lit ? HIGHLIGHT : BOARD} stroke="none" style={{ transition: "fill 300ms" }} />
      {simulated ? (
        <Stroke d={d} color={ink} width={3.2} dash="11 8" animate={animate} delay={delay} />
      ) : (
        <>
          <Stroke d={d2} color={ink} width={2} animate={animate} delay={delay + 0.15} opacity={0.45} />
          <Stroke d={d} color={ink} width={3.4} animate={animate} delay={delay} />
        </>
      )}
      {selected && (
        <rect x={node.x - 8} y={node.y - 8} width={node.w + 16} height={node.h + 16} rx={12} fill="none" stroke={RED} strokeWidth={3} strokeDasharray="2 7" strokeLinecap="round" />
      )}
      <rect className="cl-sk-ring" x={node.x - 5} y={node.y - 5} width={node.w + 10} height={node.h + 10} rx={12} fill="none" stroke="none" />
      <g className={animate ? "wb-fade" : undefined} style={{ fontFamily: FONT, animationDelay: `${delay + 0.4}s` }}>
        <text textAnchor="middle" fontSize={label.size} fontWeight={700} fill={ink}>
          {label.lines.map((l, i) => (
            <tspan key={i} x={cx} y={top + lineH * (i + 0.8)}>{l}</tspan>
          ))}
        </text>
        {sub && (
          <text textAnchor="middle" fontSize={SUB} fontWeight={600} fill={simulated ? PROD : MUTED}>
            {sub.lines.map((l, i) => (
              <tspan key={i} x={cx} y={top + label.lines.length * lineH + 4 + SUB * 1.1 * (i + 0.8)}>{l}</tspan>
            ))}
          </text>
        )}
      </g>
    </g>
  );
}

const hopColor = (h: FlowHop) => (h.style === "failure" ? RED : h.built === false ? PROD : INK);
const hopDash = (h: FlowHop) => (h.style === "failure" ? "2 9" : h.style === "async" || h.built === false ? "13 9" : undefined);

function HopShape({ L, animate }: { L: HopLayout; animate: boolean }) {
  const { hop } = L;
  const color = hopColor(hop);
  const failure = hop.style === "failure";
  const simulated = hop.built === false;
  const { line, heads, lines, cx, cy, R, tx, ty, anchor } = hopGeometry(L, 1);
  const fade = animate ? "wb-fade" : undefined;
  const d1 = 0.6;
  return (
    <g>
      <Stroke d={line} color={color} width={failure ? 3.4 : 2.8} dash={hopDash(hop)} animate={animate} delay={0.05} cap={failure ? "round" : "butt"} />
      <path d={heads} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className={fade} style={{ animationDelay: `${d1}s` }} />
      <g className={fade} style={{ animationDelay: `${d1}s` }}>
        <text x={tx} y={ty} textAnchor={anchor as "start" | "middle" | "end"} fontSize={LABEL} fontWeight={700} fill={color} stroke={BOARD} strokeWidth={6} paintOrder="stroke" style={{ fontFamily: FONT }}>
          {lines.map((l, i) => (
            <tspan key={i} x={tx} dy={i === 0 ? 0 : LABEL * 0.95}>{l}</tspan>
          ))}
        </text>
        <circle cx={cx} cy={cy} r={R} fill={failure ? BOARD : simulated ? PROD : RED} stroke={failure ? RED : simulated ? PROD : RED} strokeWidth={2.4} />
        <text x={cx} y={cy + 6.5} textAnchor="middle" fontSize={21} fontWeight={700} fill={failure ? RED : "#fff"} style={{ fontFamily: FONT }}>
          {hop.n}
        </text>
      </g>
    </g>
  );
}

function ThenShape({ hop, from, to, step, animate }: { hop: FlowHop; from: DiagramNode; to: DiagramNode; step: number; animate: boolean }) {
  const [p1, p2] = endpoints(from, to);
  const { line, heads } = roughEdge(p1, p2, false, noise(`then:${hop.n}:${step}`, 8), EDGE_AMP);
  const color = hopColor(hop);
  return (
    <g>
      <Stroke d={line} color={color} width={2.8} animate={animate} delay={0.4 + step * 0.55} cap="butt" />
      <path d={heads} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className={animate ? "wb-fade" : undefined} style={{ animationDelay: `${0.95 + step * 0.55}s` }} />
    </g>
  );
}

/** The board's drawing area in board units: every zone and box plus a margin. */
export function viewOf(path: BoardPath) {
  const boxes = [...path.zones, ...path.nodes];
  const pad = 16;
  const x = Math.min(...boxes.map((b) => b.x)) - pad;
  const y = Math.min(...boxes.map((b) => b.y)) - pad;
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) + pad - x, h: Math.max(...boxes.map((b) => b.y + b.h)) + pad - y };
}

type Props = {
  path: BoardPath;
  /** Hops drawn so far. */
  k: number;
  /** Draw without the draw-on animation (Draw all, Start over). */
  instant: boolean;
  selected: string | null;
  onOpen: (id: string) => void;
  onAdvance: () => void;
};

export function Sketch({ path, k, instant, selected, onOpen, onAdvance }: Props) {
  // The boxes draw themselves on when a path first appears; later steps only animate the newest arrow.
  const [animateBoxes] = useState(!instant);
  const view = useMemo(() => viewOf(path), [path]);
  const byId = useMemo(() => new Map(path.nodes.map((n) => [n.id, n])), [path]);
  const layouts = useMemo(() => avoidOverlaps(layoutHops(path, byId, {}), path.nodes), [path, byId]);
  const order = (L: HopLayout) => path.hops.findIndex((h) => h.n === L.hop.n);
  const revealed = layouts.filter((L) => order(L) < k);
  const latest = k > 0 ? path.hops[k - 1] : null;
  const lit = new Set(latest ? [latest.from, latest.to, ...thenChain(latest.then)] : []);
  return (
    <svg
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      className="cl-sk-svg"
      style={{ minWidth: Math.ceil(view.w * MIN_SCALE) }}
      role="group"
      aria-label={`${path.title} path sketch, ${k} of ${path.hops.length} steps drawn`}
      onClick={onAdvance}
    >
      {path.zones.map((z, i) => (
        <ZoneShape key={z.id} zone={z} delay={0.05 + i * 0.1} animate={animateBoxes} />
      ))}
      {path.nodes.map((n, i) => (
        <NodeShape key={n.id} node={n} delay={0.3 + i * 0.08} animate={animateBoxes} lit={lit.has(n.id)} selected={selected === n.id} onOpen={onOpen} />
      ))}
      {revealed.map((L) => (
        <HopShape key={L.key} L={L} animate={!instant && order(L) === k - 1} />
      ))}
      {revealed.flatMap((L) => {
        let prev = byId.get(L.hop.to);
        return thenChain(L.hop.then).map((id, i) => {
          const next = byId.get(id);
          const from = prev;
          prev = next;
          return next && from ? (
            <ThenShape key={`then-${L.key}-${i}`} hop={L.hop} from={from} to={next} step={i} animate={!instant && order(L) === k - 1} />
          ) : null;
        });
      })}
    </svg>
  );
}

/** Legend in marker ink, as on the original whiteboard. */
export function Legend() {
  const sw = (dash: string | undefined, color: string, w = 3) => (
    <svg width={44} height={16} viewBox="0 0 44 16" aria-hidden>
      <path d="M2 8 H34" stroke={color} strokeWidth={w} strokeDasharray={dash} strokeLinecap={dash === "2 6" ? "round" : "butt"} fill="none" />
      <path d="M30 3 L38 8 L30 13" stroke={color} strokeWidth={w} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  const box = (fill: string | undefined, stroke: string, dash?: string) => (
    <svg width={26} height={16} viewBox="0 0 26 16" aria-hidden>
      <rect x={2} y={2} width={22} height={12} rx={3} fill={fill ?? "none"} fillOpacity={0.6} stroke={stroke} strokeWidth={2} strokeDasharray={dash} />
    </svg>
  );
  return (
    <ul className="cl-sk-legend" aria-label="Legend">
      <li>{sw(undefined, INK)} call or request</li>
      <li>{sw("9 6", INK)} webhook</li>
      <li>{sw("9 6", PROD)} simulated here</li>
      <li>{sw("2 6", RED, 3.4)} failure path</li>
      <li>{box(undefined, ZONE_LOOK.baa.stroke, "5 3")} vendor under a BAA</li>
      <li>{box(ZONE_LOOK.phi.fill, ZONE_LOOK.phi.stroke)} patient data (PHI)</li>
    </ul>
  );
}
