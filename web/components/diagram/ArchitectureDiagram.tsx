"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { endpoints, normal, pointAt, type Box } from "./geometry";
import { DRAW_MS } from "@/lib/pacing";
import { thenChain } from "@/lib/flows";
import type { ActiveHop, DiagramConfig, DiagramZone, ZoneTone } from "./types";

const TEAL = "#0f5257";
const ACCENT = "#2a9d8f";

type Props = {
  config: DiagramConfig;
  /** "side" puts the what/why panel beside the diagram on wide screens, "below" always stacks it. */
  panel?: "side" | "below";
  /**
   * Path lighting. Passing `trail` (even empty) puts the diagram in its dim base state: nodes at about a third of
   * their ink, edges faint. The hop in `activeHop` draws in (with a travelling dot, its number and label) and
   * the hops in `trail` stay lit behind it. `hopToken` restarts the draw for the same hop.
   */
  activeHop?: ActiveHop | null;
  trail?: ActiveHop[];
  hopToken?: number;
  className?: string;
};

const ZONE_STYLE: Record<ZoneTone, { fill: string; stroke: string; dash?: string; label: string }> = {
  plain: { fill: "#f3f5f6", stroke: "#e1e6e8", label: "#5b6b6e" },
  baa: { fill: "#f1f8f7", stroke: TEAL, dash: "7 5", label: TEAL },
  phi: { fill: "#fbece4", stroke: "#b4531f", label: "#8a3a10" },
  model: { fill: "#f5f1fb", stroke: "#6b4fa0", dash: "7 5", label: "#54397f" },
};

/** `room` is how far the label may run right of the zone's left edge: past a narrow zone into open space, but never into the next zone. */
function Zone({ z, size, room }: { z: DiagramZone; size: number; room: number }) {
  const st = ZONE_STYLE[z.tone ?? "plain"];
  const label = z.short && z.label.length * 0.66 * size > room - 22 ? z.short : z.label;
  return (
    <g>
      <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={14} fill={st.fill} stroke={st.stroke} strokeWidth={z.tone && z.tone !== "plain" ? 1.75 : 1} strokeDasharray={st.dash} />
      <text data-t="zone" x={z.x + 14} y={z.y + 22} fontSize={size} textLength={label.length * 0.64 * size > room - 22 ? room - 22 : undefined} lengthAdjust="spacingAndGlyphs" fontWeight={700} fill={st.label} letterSpacing={0.2}>
        {label.toUpperCase()}
      </text>
    </g>
  );
}

const LIT = ACCENT;
const LIT_TRAIL = "#62b9ae";
const RED = "#c43a2f";
const RED_TRAIL = "#d9847b";
const DIM = 0.38;
const EASE = "cubic-bezier(.42,0,.58,1)";

/** CSS cubic-bezier(.42, 0, .58, 1) as a function of time, so the dot keeps pace with the stroke that draws behind it. */
function easeInOut(x: number): number {
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * 0.42 + 3 * (1 - t) * t * t * 0.58 + t * t * t;
  const by = (t: number) => 3 * (1 - t) * t * t + t * t * t;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) / 2);
}

/** The dot that travels along the hop being drawn, from `p1` to `p2` over DRAW_MS, driven by the animation frame clock (starts when this mounts). */
function HopDot({ p1, p2, color }: { p1: { x: number; y: number }; p2: { x: number; y: number }; color: string }) {
  const ref = useRef<SVGCircleElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / DRAW_MS);
      const e = easeInOut(p);
      el.setAttribute("cx", String(p1.x + (p2.x - p1.x) * e));
      el.setAttribute("cy", String(p1.y + (p2.y - p1.y) * e));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [p1.x, p1.y, p2.x, p2.y]);
  return <circle ref={ref} data-hop-dot r={7} cx={p1.x} cy={p1.y} fill="#fff" stroke={color} strokeWidth={3} className="dg-dot" />;
}

const pairKey = (a: string, b: string) => [a, b].sort().join("|");

export function ArchitectureDiagram({ config, panel = "side", activeHop, trail, hopToken = 0, className }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [scale, setScale] = useState(0.8);
  const uid = useId().replace(/:/g, "");
  const dim = trail !== undefined;

  const byId = useMemo(() => new Map(config.nodes.map((n) => [n.id, n])), [config.nodes]);

  const view = useMemo(() => {
    const boxes = [...config.zones, ...config.nodes];
    const pad = 16;
    const minX = Math.min(...boxes.map((b) => b.x)) - pad;
    const minY = Math.min(...boxes.map((b) => b.y)) - pad;
    const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + pad;
    // A production tag hangs below its box, so the drawing makes room for it.
    const maxY = Math.max(...boxes.map((b) => b.y + b.h), ...config.nodes.filter((n) => n.status === "production").map((n) => n.y + n.h + 30)) + pad;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }, [config]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const update = () => {
      const k = Math.min(el.clientWidth / view.w, el.clientHeight / view.h);
      if (k > 0) setScale(k);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view.w, view.h]);

  // Text keeps at least `minPx` on screen: units grow as the diagram shrinks, up to 1.35x (small text 1.6x) the base size.
  const fs = (base: number, minPx: number, cap = 1.35) => Math.min(base * cap, Math.max(base, minPx / scale));
  const labelSize = fs(16, 13, 1.9);
  const edgeSize = fs(13, 13, 1.9);
  const chipSize = fs(13, 13, 1.9);
  const zoneSize = fs(13, 13, 1.9);
  const tagSize = fs(12, 13, 2.1);
  const subSize = fs(13, 13, 1.25);
  // A sub-label needs 13 px on screen and still has to fit its box, so small renderings drop it (the click panel keeps the detail).
  const showSub = scale >= 0.9;

  const wrapLabel = (n: { label: string; w: number }) => {
    let lines = [n.label];
    const words = n.label.split(" ");
    if (n.label.length * 0.55 * labelSize > n.w - 10 && words.length > 1) {
      let bestMax = Infinity;
      for (let i = 1; i < words.length; i++) {
        const l = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
        const m = Math.max(l[0].length, l[1].length);
        if (m < bestMax) {
          bestMax = m;
          lines = l;
        }
      }
    }
    return lines;
  };

  const edgeLabelled = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of config.edges) if (e.label) m.set(pairKey(e.from, e.to), e.labelAt ?? 0.5);
    return m;
  }, [config.edges]);

  /** Geometry of every lit hop (trail first, then the current one). */
  const lit = useMemo(() => {
    const out: Array<{ hop: ActiveHop; current: boolean; tail?: boolean; p1: { x: number; y: number }; p2: { x: number; y: number }; badge: { x: number; y: number }; pill: Box }> = [];
    const seenPairs = new Map<string, number>();
    const all = [...(trail ?? []).map((hop) => ({ hop, current: false })), ...(activeHop ? [{ hop: activeHop, current: true }] : [])];
    for (const { hop, current } of all) {
      const a = byId.get(hop.from);
      const b = byId.get(hop.to);
      if (!a || !b || a === b) continue;
      const [p1, p2] = endpoints(a, b);
      // A hop that carries on (`then`) also lights the arrow from its target to that node; it has no badge of its own.
      let prev = b;
      thenChain(hop.then).forEach((id, i) => {
        const next = byId.get(id);
        if (!next || next === prev) return;
        const [t1, t2] = endpoints(prev, next);
        out.push({ hop: { n: `${hop.n}${">".repeat(i + 1)}`, from: prev.id, to: id, style: hop.style }, current, tail: true, p1: t1, p2: t2, badge: t1, pill: { x: 0, y: 0, w: 0, h: 0 } });
        prev = next;
      });
      const key = pairKey(hop.from, hop.to);
      const nth = seenPairs.get(key) ?? 0;
      seenPairs.set(key, nth + 1);
      // The midpoint carries the edge's own label when it has one, so the badge sits nearer the start; repeats on one edge spread along it.
      const labelled = edgeLabelled.has(key);
      const R = chipSize * (current ? 1.05 : 0.9);
      // Several hops on one edge sit side by side along it, a badge apart.
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const shift = Math.ceil(nth / 2) * (2 * R + 4) * (nth % 2 ? 1 : -1);
      const base = pointAt(p1, p2, 0, edgeLabelled.get(key) ?? 0.5);
      const mid = { x: base.x + ((p2.x - p1.x) / len) * shift, y: base.y + ((p2.y - p1.y) / len) * shift };
      const w = (hop.label ?? "").length * 0.58 * chipSize + 16;
      const h = chipSize * 1.7;
      const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      const labelBoxes = config.edges.flatMap((e) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b || !e.label) return [];
        const [q1, q2] = endpoints(a, b);
        const m = pointAt(q1, q2, 0, e.labelAt ?? 0.5);
        const lw = e.label.length * 0.585 * edgeSize + 12;
        return [{ x: m.x - lw / 2, y: m.y - edgeSize * 0.85, w: lw, h: edgeSize * 1.7 }];
      });
      const nodeHit = (r: Box) => config.nodes.reduce((sum, n) => sum + area(r, n), 0) + labelBoxes.reduce((sum, n) => sum + area(r, n), 0);
      // The badge sits on the arrow (beside the edge's own label when it has one); the current hop's name goes on whichever
      // side of the badge touches the fewest boxes.
      const nrm = normal(p1, p2);
      const up = nrm.y > 0.001 || (Math.abs(nrm.y) <= 0.001 && nrm.x < 0) ? { x: -nrm.x, y: -nrm.y } : nrm;
      const edgeOff = edgeSize * 0.85 + R + 4;
      const spots = labelled ? [1, -1].map((sg) => ({ sg, x: mid.x + up.x * edgeOff * sg, y: mid.y + up.y * edgeOff * sg })) : [{ sg: 1, ...mid }];
      let best: { badge: { x: number; y: number }; pill: Box } | null = null;
      let bestCost = Infinity;
      for (const sp of spots) {
        // The name prefers the side facing away from the arrow (and its label); on a bare arrow, below it (right of a steep one).
        const away = labelled ? { x: up.x * sp.sg, y: up.y * sp.sg } : Math.abs(nrm.y) >= Math.abs(nrm.x) ? { x: 0, y: 1 } : { x: 1, y: 0 };
        const br = { x: sp.x - R, y: sp.y - R, w: 2 * R, h: 2 * R };
        const dirs: Array<[number, number]> = [[0, 1], [0, -1], [1, 0], [-1, 0]];
        for (const [dx, dy] of dirs) {
          const cxp = sp.x + dx * (R + 3 + (dx ? w / 2 : 0));
          const cyp = sp.y + dy * (R + 3 + (dy ? h / 2 : 0));
          const pill = { x: cxp - w / 2, y: cyp - h / 2, w, h };
          const dot = dx * away.x + dy * away.y;
          const cost = nodeHit(br) * 3 + nodeHit(pill) + (dot > 0.7 ? 0 : dot < -0.7 ? 14 : 6);
          if (cost < bestCost) {
            bestCost = cost;
            best = { badge: sp, pill };
          }
        }
      }
      const pick = best as { badge: { x: number; y: number }; pill: Box };
      out.push({ hop, current, p1, p2, badge: pick.badge, pill: pick.pill });
    }
    return out;
  }, [trail, activeHop, byId, edgeLabelled, chipSize, edgeSize, config.nodes, config.edges]);

  const litNodes = useMemo(() => {
    const early = new Set<string>();
    const late = new Set<string>();
    for (const h of trail ?? []) {
      early.add(h.from);
      early.add(h.to);
      thenChain(h.then).forEach((id) => early.add(id));
    }
    if (activeHop) {
      early.add(activeHop.from);
      if (!early.has(activeHop.to)) late.add(activeHop.to);
      thenChain(activeHop.then).forEach((id) => { if (!early.has(id)) late.add(id); });
    }
    return { early, late };
  }, [trail, activeHop]);
  const litPairs = useMemo(() => new Set(lit.map((l) => pairKey(l.hop.from, l.hop.to))), [lit]);

  const note = selected ? config.notes[selected] : undefined;
  const selNode = selected ? byId.get(selected) : undefined;
  const cur = lit.find((l) => l.current && !l.tail);

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 gap-3",
        panel === "side" ? "flex-col lg:flex-row" : "flex-col",
        className,
      )}
    >
      <style>{`
        @keyframes dg-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
        @keyframes dg-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes dg-dot { 0% { opacity: 0; } 12% { opacity: 1; } 88% { opacity: 1; } 100% { opacity: 0; } }
        .dg-draw { animation: dg-draw ${DRAW_MS}ms ${EASE} both; }
        .dg-fade { animation: dg-fade 450ms ease-out ${Math.round(DRAW_MS * 0.5)}ms both; }
        .dg-dot { animation: dg-dot ${DRAW_MS}ms linear both; }
        .dg-node-part { transition: stroke-opacity 450ms ease, fill-opacity 450ms ease, opacity 450ms ease; }
        @media (prefers-reduced-motion: reduce) {
          .dg-draw, .dg-fade { animation: none; }
          .dg-dot { display: none; }
          .dg-node-part { transition: none; }
        }
        .dg-node:focus-visible rect.dg-body { stroke: ${ACCENT}; stroke-width: 3; }
        .dg-node { outline: none; cursor: pointer; }
      `}</style>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center overflow-x-auto">
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        className="min-h-0 w-full min-w-[620px] flex-1 select-none sm:min-w-0"
        role="group"
        aria-label="Architecture diagram"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <marker id="dg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="#7b8c8f" />
          </marker>
          <marker id={`${uid}-lit`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill={LIT_TRAIL} />
          </marker>
          {cur && cur.hop.style !== undefined && cur.hop.style !== "sync" && (
            <mask id={`${uid}-m${hopToken}`} maskUnits="userSpaceOnUse" x={view.x} y={view.y} width={view.w} height={view.h}>
              <line x1={cur.p1.x} y1={cur.p1.y} x2={cur.p2.x} y2={cur.p2.y} stroke="#fff" strokeWidth={14} pathLength={1} strokeDasharray="1 1" className="dg-draw" />
            </mask>
          )}
        </defs>

        {config.zones.map((z) => (
          <Zone
            key={z.id} z={z} size={zoneSize}
            room={Math.max(z.w, Math.min(...config.zones.filter((o) => o !== z && o.x >= z.x + z.w - 1 && o.y < z.y + 40 && o.y + o.h > z.y).map((o) => o.x - z.x - 8), view.x + view.w - z.x))}
          />
        ))}

        {config.edges.map((e, i) => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b) return null;
          const [p1, p2] = endpoints(a, b);
          const on = litPairs.has(pairKey(e.from, e.to));
          return (
            <line
              key={i}
              x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
              stroke="#7b8c8f" strokeWidth={1.75} opacity={dim && !on ? 0.4 : 1}
              strokeDasharray={e.async ? "6 4" : undefined}
              markerEnd="url(#dg-arrow)"
              markerStart={e.bidirectional ? "url(#dg-arrow)" : undefined}
            />
          );
        })}

        {lit.map((l) => {
          const failure = l.hop.style === "failure";
          const async = l.hop.style === "async";
          const col = l.current ? (failure ? RED : LIT) : failure ? RED_TRAIL : LIT_TRAIL;
          const w = l.current ? 4.5 : 3.5;
          const dash = failure ? "2 7" : async ? "9 6" : undefined;
          const masked = l.current && dash !== undefined;
          const sync = l.current && !masked;
          const key = l.current ? `cur-${hopToken}-${l.hop.n}` : `trail-${l.hop.n}-${l.hop.from}-${l.hop.to}`;
          return (
            <g key={`ln-${key}`} pointerEvents="none">
              <line
                x1={l.p1.x} y1={l.p1.y} x2={l.p2.x} y2={l.p2.y}
                stroke={col} strokeWidth={w} strokeLinecap={failure ? "round" : "butt"}
                strokeDasharray={sync ? "1 1" : dash}
                pathLength={sync ? 1 : undefined}
                className={sync ? "dg-draw" : undefined}
                mask={masked ? `url(#${uid}-m${hopToken})` : undefined}
                markerEnd={l.current ? undefined : `url(#${uid}-lit)`}
              />
              {l.current && !l.tail && <HopDot p1={l.p1} p2={l.p2} color={col} />}
            </g>
          );
        })}

        {/* Edge labels sit above the lit path, on a white chip with a halo, so a lit line never runs through their text. */}
        {config.edges.map((e, i) => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b || !e.label) return null;
          const [p1, p2] = endpoints(a, b);
          const m = pointAt(p1, p2, 0, e.labelAt ?? 0.5);
          const on = litPairs.has(pairKey(e.from, e.to));
          return (
            <g key={`lbl-${i}`} opacity={dim && !on ? 0.55 : 1} pointerEvents="none">
              <rect x={m.x - e.label.length * 0.292 * edgeSize - 6} y={m.y - edgeSize * 0.85} width={e.label.length * 0.585 * edgeSize + 12} height={edgeSize * 1.7} rx={5} fill="#fff" stroke={on ? LIT_TRAIL : "#e1e6e8"} strokeWidth={on ? 1.5 : 1} />
              <text data-t="edge" x={m.x} y={m.y + edgeSize * 0.38} fontSize={edgeSize} textAnchor="middle" fill="#4a5a5d">{e.label}</text>
            </g>
          );
        })}

        {config.nodes.map((n) => {
          const prod = n.status === "production";
          const isSel = selected === n.id;
          const isLit = !dim || isSel || litNodes.early.has(n.id) || litNodes.late.has(n.id);
          const k = isLit ? 1 : DIM;
          const delay = litNodes.late.has(n.id) ? `${Math.round(DRAW_MS * 0.8)}ms` : "0ms";
          return (
            <g
              key={n.id}
              className="dg-node"
              tabIndex={0}
              role="button"
              aria-pressed={isSel}
              aria-label={`${n.label}${n.sub ? `, ${n.sub}` : ""}${prod ? ", production design" : ""}`}
              onClick={() => setSelected(isSel ? null : n.id)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  ev.stopPropagation();
                  setSelected(isSel ? null : n.id);
                }
              }}
            >
              <rect
                x={n.x} y={n.y} width={n.w} height={n.h} rx={10}
                fill="#fff"
                stroke={isSel ? ACCENT : TEAL}
                strokeWidth={isSel ? 3 : 1.75}
                strokeDasharray={prod ? "7 5" : undefined}
                strokeOpacity={k}
                className="dg-body dg-node-part"
                style={{ transitionDelay: delay }}
              />
              {(() => {
                // Labels keep their size: one that does not fit the box wraps onto two lines instead of being squeezed.
                const lines = wrapLabel(n);
                const squeeze = Math.max(...lines.map((l) => l.length)) * 0.55 * labelSize > n.w - 10;
                const cy = n.y + n.h / 2 - (n.sub && showSub ? 2 : -labelSize * 0.31);
                const lh = labelSize * 1.08;
                return (
                  <text
                    data-t="node"
                    x={n.x + n.w / 2} y={cy - ((lines.length - 1) * lh) / 2}
                    fontSize={labelSize} fontWeight={600} textAnchor="middle" fill={TEAL} fillOpacity={k} className="dg-node-part" style={{ transitionDelay: delay }}
                    textLength={squeeze && lines.length === 1 ? n.w - 10 : undefined} lengthAdjust="spacingAndGlyphs"
                  >
                    {lines.map((l, i) => (
                      <tspan key={i} x={n.x + n.w / 2} dy={i === 0 ? 0 : lh}>{l}</tspan>
                    ))}
                  </text>
                );
              })()}
              {n.sub && showSub && (
                <text data-t="sub" x={n.x + n.w / 2} y={n.y + n.h / 2 + 16 + ((wrapLabel(n).length - 1) * labelSize * 1.08) / 2} fontSize={subSize} textAnchor="middle" fill="#4a5a5d" fillOpacity={k} className="dg-node-part" style={{ transitionDelay: delay }}>
                  {/* A subtitle that is too wide for its box breaks at its " · " separators, one part per line. */}
                  {(n.sub.length * 0.5 * subSize > n.w - 8 ? n.sub.split(" · ") : [n.sub]).map((l, i) => (
                    <tspan key={i} x={n.x + n.w / 2} dy={i === 0 ? 0 : subSize * 1.2}>{l}</tspan>
                  ))}
                </text>
              )}
              {prod && (
                <g>
                  {(() => {
                    // Hangs below the box (the top of a box is where zone labels sit), right-aligned and kept inside the drawing so a narrow box near the edge does not clip it.
                    const tw = tagSize * 8.8;
                    const x = Math.min(Math.max(n.x + n.w - tw - 2, view.x + 4), view.x + view.w - tw - 4);
                    return (
                      <>
                        <rect x={x} y={n.y + n.h + 2} width={tw} height={tagSize * 1.6} rx={tagSize * 0.8} fill="#fff4e0" stroke="#e0a43a" />
                        <text data-t="tag" x={x + tw / 2} y={n.y + n.h + 2 + tagSize * 1.2} fontSize={tagSize} fontWeight={600} textAnchor="middle" fill="#8a5a00">
                          Production design
                        </text>
                      </>
                    );
                  })()}
                </g>
              )}
            </g>
          );
        })}
        {/* Badges and the current hop's name sit above the boxes and the edge labels. */}
        {lit.filter((l) => !l.tail).map((l) => {
          const failure = l.hop.style === "failure";
          const col = l.current ? (failure ? RED : LIT) : failure ? RED_TRAIL : LIT_TRAIL;
          const key = l.current ? `cur-${hopToken}-${l.hop.n}` : `trail-${l.hop.n}-${l.hop.from}-${l.hop.to}`;
          return (
            <g key={`bd-${key}`} pointerEvents="none">
              {l.current && (
                <g className="dg-fade">
                  <rect x={l.pill.x} y={l.pill.y} width={l.pill.w} height={l.pill.h} rx={l.pill.h / 2} fill="#fff" stroke={col} strokeWidth={1.5} />
                  <text x={l.pill.x + l.pill.w / 2} y={l.pill.y + l.pill.h / 2 + chipSize * 0.36} fontSize={chipSize} fontWeight={600} textAnchor="middle" fill={failure ? RED : TEAL}>
                    {l.hop.label}
                  </text>
                </g>
              )}
              <g className={l.current ? "dg-fade" : undefined}>
                <circle cx={l.badge.x} cy={l.badge.y} r={chipSize * (l.current ? 1.05 : 0.9)} fill={l.current ? (failure ? RED : TEAL) : "#fff"} stroke={col} strokeWidth={2} />
                <text x={l.badge.x} y={l.badge.y + chipSize * 0.36} fontSize={l.hop.n.length > 2 ? chipSize * 0.85 : chipSize} fontWeight={700} textAnchor="middle" fill={l.current ? "#fff" : failure ? RED : TEAL}>
                  {l.hop.n}
                </text>
              </g>
            </g>
          );
        })}


      </svg>
      </div>

      {selNode && (
        <aside
          className={cn(
            "shrink-0 rounded-xl border border-panel-border bg-white p-4 text-sm shadow-sm",
            panel === "side" && "lg:w-64",
          )}
          aria-live="polite"
        >
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold text-primary">{selNode.label}</h3>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="rounded px-1.5 text-muted hover:bg-panel"
              aria-label="Close panel"
            >
              ×
            </button>
          </div>
          {selNode.status === "production" && (
            <p className="mt-1 inline-block rounded-full bg-[#fff4e0] px-2 py-0.5 text-xs font-medium text-[#8a5a00]">
              Production design
            </p>
          )}
          {note ? (
            <dl className="mt-3 space-y-3">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">What</dt>
                <dd className="mt-0.5 text-foreground">{note.what}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Why</dt>
                <dd className="mt-0.5 text-foreground">{note.why}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-muted">No notes for this component.</p>
          )}
        </aside>
      )}
    </div>
  );
}
