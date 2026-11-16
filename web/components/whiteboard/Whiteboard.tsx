"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { DiagramConfig, DiagramNode, DiagramZone, ZoneTone } from "@/components/diagram/types";
import { thenChain, type Flow, type FlowHop } from "@/lib/flows";
import { caveat } from "./font";
import { BOARD, FONT, INK, MUTED, PROD, RED } from "./palette";
import { endpoints } from "@/components/diagram/geometry";
import { EDGE_AMP } from "./layout";
import { noise, roughEdge, roughRectPath, underlinePath } from "./sketch";
import { avoidOverlaps, hopGeometry, LABEL, layoutHops, type HopLayout } from "./layout";
import type { BoardFlow, FlowBoard, WhiteboardConfig } from "./types";

const boardOf = (f: Flow | BoardFlow): FlowBoard | undefined => ("board" in f ? f.board : undefined);
import { GOALS, QUESTIONS } from "@/lib/discovery";
import { LENS_CAPTION, type LensId, type LensView } from "@/lib/lenses";
import { LensLayer, type OpenLens } from "./LensLayer";
import { DiscoveryPanel, LensBar, LensCardView } from "./LensPanels";
import { layoutLens } from "./lens-layout";

const MORPH_MS = 1500;
const BOX_AMP = 3.4;
const ZONE_AMP = 5;
const MAX_TILT = 1.3;
const MOBILE_MAX = 640;
const PANEL_W = 330;

type Map2D = { s: number; tx: number; ty: number };
type Anim = { p: number; target: Map2D };
type Phase = "board" | "morph" | "player";

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function subscribeSize(cb: () => void) {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}
const sizeSnapshot = () => `${window.innerWidth}x${window.innerHeight}`;

const ZONE_LOOK: Record<ZoneTone, { fill?: string; stroke: string; dash?: string; label: string }> = {
  plain: { stroke: "#8fa3b3", label: "#5b6f80" },
  baa: { stroke: "#2a7f86", dash: "12 9", label: "#1d5f66" },
  phi: { fill: "#efcfc2", stroke: "#b4531f", label: "#8a3a10" },
  model: { fill: "#e4daf3", stroke: "#6b4fa0", dash: "12 9", label: "#54397f" },
};

/** Split a label into one or two lines and pick a font size (svg units) that fits the box. */
function fitLabel(label: string, w: number, h = Infinity): { lines: string[]; size: number } {
  const CH = 0.44;
  const single = Math.min(26, (w - 14) / (label.length * CH), h - 4);
  // A short box cannot hold two lines: shrink to one line instead of wrapping out of the box.
  if (single >= 21 || !label.includes(" ") || h < 2 * 18 + 6) return { lines: [label], size: single };
  const words = label.split(" ");
  let best: string[] = [label];
  let bestMax = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const m = Math.max(l[0].length, l[1].length);
    if (m < bestMax) {
      bestMax = m;
      best = l;
    }
  }
  return { lines: best, size: Math.min(21, (w - 14) / (bestMax * CH)) };
}
/** A stroke that draws itself on. Dashed strokes are revealed through a mask, because a dash pattern and the draw-on trick both need stroke-dasharray. */
function Stroke({
  d, color, width, dash, animate, delay = 0, opacity, cap = "round",
}: {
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

function ZoneShape({ zone, j, delay, animate }: { zone: DiagramZone; j: number; delay: number; animate: boolean }) {
  const k = useMemo(() => noise(`zone:${zone.id}`, 16), [zone.id]);
  const look = ZONE_LOOK[zone.tone ?? "plain"];
  const d = roughRectPath(zone.x, zone.y, zone.w, zone.h, 14, k, ZONE_AMP * j);
  return (
    <g>
      {look.fill && <path d={d} fill={look.fill} opacity={0.5} stroke="none" className={animate ? "wb-fade" : undefined} style={{ animationDelay: `${delay}s` }} />}
      <Stroke d={d} color={look.stroke} width={2.4} dash={look.dash} animate={animate} delay={delay} />
      <text
        x={zone.x + 14} y={zone.y + 22} fontSize={22} fontWeight={700} fill={look.label}
        style={{ fontFamily: FONT, animationDelay: `${delay + 0.4}s` }}
        className={animate ? "wb-fade" : undefined}
      >
        {zone.label}
      </text>
    </g>
  );
}

function NodeShape({ node, j, delay, animate, op }: { node: DiagramNode; j: number; delay: number; animate: boolean; op: number }) {
  const k = useMemo(() => noise(`node:${node.id}`, 18), [node.id]);
  const k2 = useMemo(() => noise(`node2:${node.id}`, 18), [node.id]);
  const prod = node.status === "production";
  const cx = node.x + node.w / 2;
  const cy = node.y + node.h / 2;
  const tilt = k[16] * MAX_TILT * j;
  const d = roughRectPath(node.x, node.y, node.w, node.h, 10, k, BOX_AMP * j);
  const d2 = roughRectPath(node.x, node.y, node.w, node.h, 10, k2, BOX_AMP * j);
  const { lines, size } = fitLabel(node.label, node.w, node.h);
  const ink = prod ? PROD : INK;
  return (
    <g transform={`rotate(${tilt.toFixed(3)} ${cx} ${cy})`} opacity={op} style={{ transition: "opacity 400ms" }}>
      <path d={d} fill={BOARD} stroke="none" />
      {prod ? (
        <Stroke d={d} color={ink} width={3.2} dash="11 8" animate={animate} delay={delay} />
      ) : (
        <>
          <Stroke d={d2} color={ink} width={2} animate={animate} delay={delay + 0.15} opacity={0.45 * j} />
          <Stroke d={d} color={ink} width={3.4} animate={animate} delay={delay} />
        </>
      )}
      <text textAnchor="middle" fontSize={size} fontWeight={700} fill={ink} className={animate ? "wb-fade" : undefined} style={{ fontFamily: FONT, animationDelay: `${delay + 0.4}s` }}>
        {lines.map((l, i) => (
          <tspan key={i} x={cx} y={cy + size * 0.32 + (i - (lines.length - 1) / 2) * size * 1.0}>
            {l}
          </tspan>
        ))}
      </text>
    </g>
  );
}


function hopColor(h: FlowHop): string {
  if (h.style === "failure") return RED;
  if (h.built === false) return PROD;
  return INK;
}
function hopDash(h: FlowHop): string | undefined {
  if (h.style === "failure") return "2 9";
  if (h.style === "async" || h.built === false) return "13 9";
  return undefined;
}

function HopShape({ L, j, delay, animate }: { L: HopLayout; j: number; delay: number; animate: boolean }) {
  const { hop } = L;
  const color = hopColor(hop);
  const dash = hopDash(hop);
  const failure = hop.style === "failure";
  const { line, heads, lines, cx, cy, R, tx, ty, anchor } = hopGeometry(L, j);
  const num = hop.n;
  const prodHop = hop.built === false;
  const fade = animate ? "wb-fade" : undefined;
  const d1 = delay + 0.55;
  return (
    <g>
      <Stroke d={line} color={color} width={failure ? 3.4 : 2.8} dash={dash} animate={animate} delay={delay} cap={failure ? "round" : "butt"} />
      <g opacity={1}>
        <path d={heads} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className={fade} style={{ animationDelay: `${d1}s` }} />
      </g>
      <g className={fade} style={{ animationDelay: `${d1}s` }} data-hop-box={L.key}>
        <text
          x={tx} y={ty} textAnchor={anchor as "start" | "middle" | "end"}
          fontSize={LABEL} fontWeight={700} fill={color} stroke={BOARD} strokeWidth={6} paintOrder="stroke"
          style={{ fontFamily: FONT }}
        >
          {lines.map((l, i) => (
            <tspan key={i} x={tx} dy={i === 0 ? 0 : LABEL * 0.95}>{l}</tspan>
          ))}
        </text>
        <circle cx={cx} cy={cy} r={R} fill={failure ? BOARD : prodHop ? PROD : RED} stroke={failure ? RED : prodHop ? PROD : RED} strokeWidth={2.4} />
        <text x={cx} y={cy + 6.5} textAnchor="middle" fontSize={num.length > 2 ? 17 : 21} fontWeight={700} fill={failure ? RED : "#fff"} style={{ fontFamily: FONT }}>
          {num}
        </text>
      </g>
    </g>
  );
}

/** The plain arrow from a hop's target into the node it carries on to (`then`): same colour as the hop, no number. */
function ThenShape({ hop, from, to, j, step, animate }: { hop: FlowHop; from: DiagramNode; to: DiagramNode; j: number; step: number; animate: boolean }) {
  const [p1, p2] = endpoints(from, to);
  const { line, heads } = roughEdge(p1, p2, false, noise(`then:${hop.n}:${step}`, 8), EDGE_AMP * j);
  const color = hopColor(hop);
  return (
    <g>
      <Stroke d={line} color={color} width={2.8} animate={animate} delay={0.4 + step * 0.55} cap="butt" />
      <path d={heads} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className={animate ? "wb-fade" : undefined} style={{ animationDelay: `${0.95 + step * 0.55}s` }} />
    </g>
  );
}

function Legend() {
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
  const item = "flex items-center gap-1.5 whitespace-nowrap";
  return (
    <ul className="pointer-events-none m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0" style={{ color: MUTED, fontSize: 19, fontWeight: 600 }} aria-label="Legend">
      <li className={item}>{sw(undefined, INK)} call</li>
      <li className={item}>{sw("9 6", INK)} async</li>
      <li className={item}>{sw("2 6", RED, 3.4)} failure</li>
      <li className={item}>{sw("9 6", PROD)} production</li>
      <li className={item}>{box(undefined, ZONE_LOOK.baa.stroke, "5 3")} BAA vendor</li>
      <li className={item}>{box(ZONE_LOOK.phi.fill, ZONE_LOOK.phi.stroke)} PHI</li>
    </ul>
  );
}

/** Zones, boxes and the revealed hops of one flow, in diagram coordinates. */
function BoardContents({
  diagram, flow, layouts, k, j, instant, dimAmount, lensMode = false, highlight = null, extraNodes = [],
}: {
  diagram: DiagramConfig; flow: Flow; layouts: HopLayout[]; k: number; j: number; instant: boolean; dimAmount: number;
  /** A lens is showing: every box at full strength, no flow arrows. */
  lensMode?: boolean;
  /** Boxes a discovery goal lights; the rest fade. */
  highlight?: Set<string> | null;
  /** Boxes that exist only in the lens, drawn faint. */
  extraNodes?: DiagramNode[];
}) {
  const [animate] = useState(!instant);
  const lit = useMemo(() => {
    const s = new Set<string>();
    flow.hops.slice(0, k).forEach((h) => { s.add(h.from); s.add(h.to); thenChain(h.then).forEach((id) => s.add(id)); });
    return s;
  }, [flow, k]);
  const revealed = lensMode ? [] : layouts.filter((L) => flow.hops.indexOf(L.hop) < k);
  const nodeOp = (id: string) => (highlight ? (highlight.has(id) ? 1 : 0.28) : lensMode || lit.has(id) ? 1 : 1 - dimAmount);
  return (
    <>
      {diagram.zones.map((z, i) => (
        <ZoneShape key={z.id} zone={z} j={j} delay={0.05 + i * 0.1} animate={animate} />
      ))}
      {diagram.nodes.map((n, i) => (
        <NodeShape key={n.id} node={n} j={j} delay={0.3 + i * 0.1} animate={animate} op={nodeOp(n.id)} />
      ))}
      {extraNodes.map((n) => (
        <NodeShape key={n.id} node={n} j={j} delay={0} animate={false} op={highlight ? 0.2 : 0.5} />
      ))}
      {highlight &&
        diagram.nodes.filter((n) => highlight.has(n.id)).map((n) => {
          const pad = n.h < 40 ? 4 : 8;
          return <rect key={`hl-${n.id}`} x={n.x - pad} y={n.y - pad} width={n.w + 2 * pad} height={n.h + 2 * pad} rx={12} fill="none" stroke={RED} strokeWidth={3} strokeDasharray="2 7" strokeLinecap="round" />;
        })}
      {revealed.map((L) => (
        <HopShape key={L.key} L={L} j={j} delay={0.05} animate={!instant && flow.hops.indexOf(L.hop) === k - 1} />
      ))}
      {revealed.flatMap((L) => {
        let prev = diagram.nodes.find((n) => n.id === L.hop.to);
        return thenChain(L.hop.then).map((id, i) => {
          const next = diagram.nodes.find((n) => n.id === id);
          const from = prev;
          prev = next;
          return next && from ? <ThenShape key={`then-${L.key}-${i}`} hop={L.hop} from={from} to={next} j={j} step={i} animate={!instant && flow.hops.indexOf(L.hop) === k - 1} /> : null;
        });
      })}
    </>
  );
}

type Props = {
  diagram: DiagramConfig;
  config: WhiteboardConfig;
  /** Where Escape goes. */
  exitHref: string;
  /** Renders the live replay player for a flow. `headerExtra` is the "Sketch" control to place in its header. */
  player: (headerExtra: ReactNode, flowId: string) => ReactNode;
};

export function Whiteboard({ diagram: mainDiagram, config, exitHref, player }: Props) {
  const router = useRouter();
  const sizeKey = useSyncExternalStore(subscribeSize, sizeSnapshot, () => "");
  const [phase, setPhase] = useState<Phase>("board");
  const [flowIdx, setFlowIdx] = useState(0);
  const [k, setK] = useState(0);
  const [instant, setInstant] = useState(false);
  const [lens, setLens] = useState<LensId>("flow");
  const [card, setCard] = useState<OpenLens | null>(null);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [goalId, setGoalId] = useState<string | null>(null);
  const cardRef = useRef<OpenLens | null>(null);
  const [anim, setAnim] = useState<Anim | null>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flows = config.flows;
  const flow = flows[flowIdx];
  // A flow can carry its own boxes (and lens content): the tab then draws those and has no live replay.
  const board = boardOf(flow);
  const standalone = !!board;
  const diagram = board?.diagram ?? mainDiagram;
  const lensCfg = board ? board.lens : config.lens;
  const tweaks = board?.tweaks ?? config.tweaks;
  const total = flow.hops.length;

  const view = useMemo(() => {
    const boxes = [...diagram.zones, ...diagram.nodes];
    const pad = 16;
    const x = Math.min(...boxes.map((b) => b.x)) - pad;
    const y = Math.min(...boxes.map((b) => b.y)) - pad;
    return {
      x,
      y,
      w: Math.max(...boxes.map((b) => b.x + b.w)) + pad - x,
      h: Math.max(...boxes.map((b) => b.y + b.h)) + pad - y,
    };
  }, [diagram]);

  const byId = useMemo(() => new Map(diagram.nodes.map((n) => [n.id, n])), [diagram.nodes]);
  const layouts = useMemo(
    () =>
      flows.map((f) => {
        const b = boardOf(f);
        const d = b?.diagram ?? mainDiagram;
        return avoidOverlaps(layoutHops(f, new Map(d.nodes.map((n) => [n.id, n])), b?.tweaks ?? config.tweaks), d.nodes);
      }),
    [flows, mainDiagram, config.tweaks],
  );

  const [W, H] = sizeKey ? sizeKey.split("x").map(Number) : [0, 0];
  const mobile = W > 0 && W < MOBILE_MAX;

  // Where the sketch sits on the board: below the goal line, above the legend.
  const m0 = useMemo<Map2D>(() => {
    const rx = W * 0.03;
    const ry = H * 0.2;
    const rw = W * 0.94 - (discoveryOpen ? PANEL_W + 16 : 0);
    const rh = H * 0.64;
    const s = Math.min(rw / view.w, rh / view.h);
    return { s, tx: rx + (rw - view.w * s) / 2 - view.x * s, ty: ry + (rh - view.h * s) / 2 - view.y * s };
  }, [W, H, view, discoveryOpen]);

  const lensLayout = useMemo(
    () => (lensCfg && lens !== "flow" ? layoutLens(lens as LensView, lensCfg, diagram.zones, diagram.nodes, tweaks) : null),
    [lensCfg, lens, diagram.zones, diagram.nodes, tweaks],
  );
  const highlight = useMemo(() => (goalId && lensCfg?.serves[goalId] ? new Set(lensCfg.serves[goalId]) : null), [goalId, lensCfg]);

  useEffect(() => {
    cardRef.current = card;
  }, [card]);
  const closeCard = useCallback(() => {
    const o = cardRef.current;
    setCard(null);
    if (o) requestAnimationFrame(() => (o.opener as HTMLElement | SVGElement).focus?.({ preventScroll: true }));
  }, []);
  const selectLens = useCallback((l: LensId) => {
    setLens(l);
    setCard(null);
  }, []);

  const selectFlow = useCallback((i: number) => {
    setFlowIdx(i);
    setK(0);
    setInstant(false);
    overlayRef.current?.focus({ preventScroll: true });
  }, []);

  const advance = useCallback(() => {
    if (phase !== "board" || lens !== "flow") return;
    setInstant(false);
    if (k < total) {
      setK(k + 1);
      return;
    }
    if (standalone) return; // no live replay behind this tab
    window.scrollTo(0, 0);
    setAnim(null);
    setDiscoveryOpen(false);
    setCard(null);
    setPhase("morph");
  }, [phase, lens, k, total, standalone]);

  const retreat = useCallback(() => {
    if (phase !== "board" || lens !== "flow" || k <= 0) return;
    setInstant(false);
    setK(k - 1);
  }, [phase, lens, k]);

  useEffect(() => {
    if (phase !== "board" || mobile) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        if (cardRef.current) closeCard();
        else router.push(exitHref);
      } else if (ev.key === " " && (ev.target as HTMLElement | null)?.closest?.('button,[role="button"]')) {
        return; // Space on a focused control presses it
      } else if (ev.key === " " || ev.key === "ArrowRight") {
        ev.preventDefault();
        advance();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        retreat();
      } else if (ev.key === "Tab") {
        // Keep focus on the board's own controls; the page behind it is not reachable.
        const els = Array.from(overlayRef.current?.querySelectorAll<HTMLElement>('button, [role="button"]') ?? []);
        if (!els.length) return;
        ev.preventDefault();
        const at = els.indexOf(document.activeElement as HTMLElement);
        const next = ev.shiftKey ? (at <= 0 ? els.length - 1 : at - 1) : at === els.length - 1 ? 0 : at + 1;
        els[next].focus();
      }
    };
    const onFocusIn = (ev: FocusEvent) => {
      if (overlayRef.current && !overlayRef.current.contains(ev.target as Node)) overlayRef.current.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [phase, mobile, advance, retreat, closeCard, router, exitHref]);

  // Morph: wait for the live diagram to lay out underneath, then tween the sketch onto it.
  useEffect(() => {
    if (phase !== "morph") return;
    let raf = 0;
    let startedAt = 0;
    const waitStart = performance.now();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const measure = (): Map2D | null => {
      const svg = playerRef.current?.querySelector<SVGSVGElement>('svg[aria-label="Architecture diagram"]');
      if (!svg) return null;
      const r = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      if (!r.width || !r.height || !vb.width) return null;
      const s = Math.min(r.width / vb.width, r.height / vb.height);
      return { s, tx: r.left + (r.width - vb.width * s) / 2 - vb.x * s, ty: r.top + (r.height - vb.height * s) / 2 - vb.y * s };
    };

    const finish = () => {
      setPhase("player");
      // Start the replay through its own Play button once the player has loaded.
      let tries = 0;
      pollRef.current = setInterval(() => {
        const btn = playerRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Play"]');
        if (btn || ++tries > 50) {
          if (pollRef.current) clearInterval(pollRef.current);
          btn?.click();
        }
      }, 100);
    };

    const tick = (now: number) => {
      const target = measure();
      if (!target) {
        if (now - waitStart > 5000) finish();
        else raf = requestAnimationFrame(tick);
        return;
      }
      if (reduced) {
        finish();
        return;
      }
      if (!startedAt) startedAt = now;
      const p = clamp((now - startedAt) / MORPH_MS);
      setAnim({ p, target });
      if (p >= 1) finish();
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  useEffect(
    () => () => {
      if (pollRef.current) clearInterval(pollRef.current);
    },
    [],
  );

  const backToSketch = useCallback(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    setInstant(true);
    setK(total);
    setAnim(null);
    setPhase("board");
  }, [total]);

  const openPlayer = useCallback(() => {
    setAnim(null);
    setPhase("player");
  }, []);

  const e = anim ? ease(anim.p) : 0;
  const fade = anim ? clamp((e - 0.3) / 0.7) : 0;
  const j = 1 - e;
  const m: Map2D = anim ? { s: lerp(m0.s, anim.target.s, e), tx: lerp(m0.tx, anim.target.tx, e), ty: lerp(m0.ty, anim.target.ty, e) } : m0;

  const lensOn = !!lensCfg && lens !== "flow";
  const cardSide: "left" | "right" = card && card.x * m.s + m.tx > W / 2 ? "left" : "right";
  const panelTop = Math.round(H * 0.2) - 6;
  const showOverlay = phase !== "player";
  const reveal = phase === "board" ? k : total;
  const titleSize = clamp(H * 0.055, 34, 56);
  const dimAmount = 0.62 * (1 - e);
  const selector = (
    <div className="flex items-center gap-2" role="group" aria-label="Flow">
      {flows.map((f, i) => (
        <button
          key={f.id}
          type="button"
          aria-pressed={i === flowIdx}
          onClick={(ev) => {
            ev.stopPropagation();
            selectFlow(i);
          }}
          className={`cursor-pointer rounded-full border-2 leading-none ${flows.length > 3 ? "px-3" : "px-4"}`}
          style={{
            fontFamily: FONT, fontWeight: 700, fontSize: flows.length > 3 ? 24 : 28, paddingTop: 6, paddingBottom: 8,
            borderColor: INK, background: i === flowIdx ? INK : "transparent", color: i === flowIdx ? BOARD : INK,
          }}
        >
          {f.title}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`flex flex-1 flex-col ${caveat.variable}`}>
      <style>{`
        @keyframes wb-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
        @keyframes wb-fade { from { opacity: 0; } to { opacity: 1; } }
        .wb-draw { stroke-dasharray: 1; stroke-dashoffset: 0; animation: wb-draw .9s ease-out both; }
        .wb-fade { animation: wb-fade .5s ease-out both; }
        .wb-board button:focus-visible { outline: 3px solid ${RED}; outline-offset: 3px; }
        .wb-lens-item { outline: none; }
        .wb-lens-item:focus-visible .wb-ring { stroke: ${RED}; stroke-width: 3; }
        @media (prefers-reduced-motion: reduce) { .wb-draw, .wb-fade { animation: none; } }
      `}</style>

      {phase !== "board" && (
        <main
          ref={playerRef}
          className="mx-auto w-full max-w-[1600px] flex-1 p-4"
          style={{ opacity: phase === "morph" ? fade : 1 }}
          aria-hidden={phase === "morph"}
          inert={phase === "morph"}
        >
          {player(
            <button
              type="button"
              onClick={backToSketch}
              className="rounded-full border border-panel-border bg-panel px-3 py-1 text-xs font-semibold text-primary hover:bg-white"
              title="Back to the whiteboard sketch"
            >
              ✎ Sketch
            </button>,
            flow.id,
          )}
        </main>
      )}

      {showOverlay && W > 0 && mobile && (
        <div
          ref={overlayRef}
          role="dialog"
          aria-label="Whiteboard, static view"
          tabIndex={-1}
          className="wb-board fixed inset-0 z-50 overflow-y-auto outline-none"
          style={{ background: BOARD, fontFamily: FONT, color: INK }}
        >
          <div className="px-4 pb-8 pt-4">
            <p style={{ fontSize: 40, fontWeight: 700, lineHeight: 1.1 }}>{config.title}</p>
            <p className="mt-1" style={{ color: RED, fontSize: 24, fontWeight: 700 }}>Best on a larger screen</p>
            <div className="mt-3 flex flex-wrap">{selector}</div>
            <p className="mt-3" style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.15 }}>{flow.goal}</p>
            <div className="mt-3 overflow-x-auto rounded-lg border border-black/10" tabIndex={0} role="region" aria-label="Whiteboard, scroll sideways">
              <svg
                key={flow.id}
                width={view.w * 0.7}
                height={view.h * 0.7}
                viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
                aria-label={`${flow.title} flow, ${total} steps`}
                role="img"
              >
                <BoardContents diagram={diagram} flow={flow} layouts={layouts[flowIdx]} k={total} j={1} instant dimAmount={0.62} />
              </svg>
            </div>
            <div className="mt-3"><Legend /></div>
            {!standalone && <button
              type="button"
              onClick={openPlayer}
              className="mt-4 cursor-pointer rounded-full px-5 leading-none"
              style={{ fontFamily: FONT, fontSize: 28, fontWeight: 700, paddingTop: 8, paddingBottom: 10, background: INK, color: BOARD }}
            >
              Open the live replay
            </button>}
          </div>
        </div>
      )}

      {showOverlay && W > 0 && !mobile && (
        <div
          ref={overlayRef}
          role="application"
          aria-label="Whiteboard sketch of the architecture. Click, press Space or the right arrow to draw the next step, left arrow to go back, Escape to leave."
          tabIndex={-1}
          className="wb-board fixed inset-0 z-50 cursor-pointer select-none overflow-hidden outline-none"
          style={{
            background: BOARD,
            boxShadow: "inset 0 0 140px rgba(60, 50, 30, 0.08)",
            opacity: phase === "morph" ? 1 - fade : 1,
            fontFamily: FONT,
            pointerEvents: phase === "morph" ? "none" : undefined,
          }}
          onClick={lens === "flow" ? advance : closeCard}
        >
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0" aria-hidden>
            <g transform={`translate(${m.tx.toFixed(3)} ${m.ty.toFixed(3)}) scale(${m.s.toFixed(5)})`}>
              <BoardContents
                key={flow.id} diagram={diagram} flow={flow} layouts={layouts[flowIdx]} k={reveal} j={j} instant={instant} dimAmount={dimAmount}
                lensMode={lensOn} highlight={highlight} extraNodes={lensOn && lens === "interfaces" ? lensCfg.extraNodes : undefined}
              />
              {phase === "board" && lensLayout && lensCfg && (
                <LensLayer layout={lensLayout} toolNodes={byId} toolCards={lensCfg.tools} activeKey={card?.key ?? null} open={setCard} />
              )}
            </g>
          </svg>

          <div className="pointer-events-none absolute left-7 top-4">
            <p style={{ color: INK, fontSize: titleSize, fontWeight: 700, lineHeight: 1.1 }}>{config.title}</p>
            <svg width={300} height={14} viewBox="0 0 300 14" aria-hidden>
              <path d={underlinePath(2, 8, 290)} fill="none" stroke={RED} strokeWidth={3.2} strokeLinecap="round" />
            </svg>
          </div>

          {/* One header row: lens bar, flow tabs, Discovery and close never overlap however many tabs a board has. */}
          <div className="absolute right-7 top-5 flex items-center justify-end gap-3" style={{ left: 340 }}>
            {phase === "board" && lensCfg && <LensBar lens={lens} onChange={selectLens} />}
            {selector}
            {phase === "board" && lensCfg && (
              <button
                type="button"
                aria-expanded={discoveryOpen}
                aria-controls="wb-discovery"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setDiscoveryOpen((o) => !o);
                }}
                className="cursor-pointer rounded-full border-2 px-4 leading-none"
                style={{ fontFamily: FONT, fontWeight: 700, fontSize: 28, paddingTop: 6, paddingBottom: 8, borderColor: INK, background: discoveryOpen ? INK : "transparent", color: discoveryOpen ? BOARD : INK }}
              >
                Discovery
              </button>
            )}
            <button
              type="button"
              aria-label="Leave the whiteboard"
              onClick={(ev) => {
                ev.stopPropagation();
                router.push(exitHref);
              }}
              className="cursor-pointer rounded-full leading-none"
              style={{ fontFamily: FONT, fontWeight: 700, fontSize: 30, color: MUTED, width: 40, height: 40 }}
            >
              ×
            </button>
          </div>

          {phase === "board" && (
            <>
              <p
                key={flow.id}
                className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-center"
                style={{ top: H * 0.115, width: "min(1300px, 92vw)", color: RED, fontSize: clamp(H * 0.044, 28, 46), fontWeight: 700, lineHeight: 1.1 }}
              >
                {lensOn ? LENS_CAPTION[lens as LensView] : flow.goal}
              </p>
              <div className="absolute bottom-4 left-7">
                <Legend />
              </div>
              <p className="pointer-events-none absolute bottom-3 right-7 text-right" style={{ color: INK, fontSize: 30, fontWeight: 700 }} aria-live="polite">
                {lensOn ? "Esc closes a card" : k >= total ? (standalone ? "" : "click: live app") : `${k} of ${total}`}
              </p>
              {card && <LensCardView card={card.card} side={cardSide} offset={cardSide === "right" && discoveryOpen ? PANEL_W + 16 : 0} top={panelTop} onClose={closeCard} />}
              {discoveryOpen && lensCfg && <DiscoveryPanel id="wb-discovery" goals={GOALS} questions={QUESTIONS} goalId={goalId} onGoal={setGoalId} top={panelTop} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}
