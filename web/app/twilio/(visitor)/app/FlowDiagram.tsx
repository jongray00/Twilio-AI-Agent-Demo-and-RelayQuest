"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { labelIn, edgePath, type FlowEdge, edgesIn, initialStageTrack, LIT_MS, nodesIn, nodesOf, onlyMode, STAGES, stageOf, stepStage, zonesIn, type StageTrack, type FlowEdgeId, type FlowMode, type FlowView, type VoiceStage } from "./flow";
import { fmtMs, turnBreakdown, type LatencyState } from "./latency";

/** Arrows from one batch of events light one after another, this far apart, so the path reads as a sequence. */
const STEP_MS = 1100;

/**
 * Plays arrows in the order their events arrived: each new or re-used arrow joins a queue and lights when its turn
 * comes. Returns when each arrow started showing (a new turn clears it, as `litAt` does).
 */
function useSequenced(litAt: Partial<Record<FlowEdgeId, number>>): Partial<Record<FlowEdgeId, number>> {
  const [shown, setShown] = useState<Partial<Record<FlowEdgeId, number>>>({});
  const seen = useRef<Partial<Record<FlowEdgeId, number>>>({});
  const queue = useRef<FlowEdgeId[]>([]);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const entries = Object.entries(litAt) as [FlowEdgeId, number][];
    if (!entries.length) {
      // A new turn: start from a clean picture.
      seen.current = {};
      queue.current = [];
      const t = window.setTimeout(() => setShown({}), 0);
      return () => window.clearTimeout(t);
    }
    for (const [id, t] of entries.sort((a, b) => a[1] - b[1])) {
      if (seen.current[id] === t) continue;
      seen.current[id] = t;
      if (!queue.current.includes(id)) queue.current.push(id);
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = () => {
      const id = queue.current.shift();
      if (!id) {
        timer.current = undefined;
        return;
      }
      setShown((prev) => ({ ...prev, [id]: Date.now() }));
      timer.current = window.setTimeout(tick, reduce ? 0 : STEP_MS);
    };
    if (timer.current === undefined && queue.current.length) timer.current = window.setTimeout(tick, 0);
  }, [litAt]);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  return shown;
}

/**
 * The recorded run's version of useSequenced: no timers. Each arrow lights STEP_MS after the one before it (or at its
 * own time, if later), all on the replay clock `now`, so pausing and restarting the replay keeps the arrows in step.
 */
function useReplaySequenced(litAt: Partial<Record<FlowEdgeId, number>>, now: number, on: boolean): Partial<Record<FlowEdgeId, number>> {
  return useMemo(() => {
    const out: Partial<Record<FlowEdgeId, number>> = {};
    if (!on) return out;
    let prev = -Infinity;
    for (const [id, t] of (Object.entries(litAt) as [FlowEdgeId, number][]).sort((a, b) => a[1] - b[1])) {
      const start = Math.max(t, prev + STEP_MS);
      prev = start;
      if (start <= now) out[id] = start;
    }
    return out;
  }, [litAt, now, on]);
}

type Props = {
  /** When each arrow was last used in the latest turn (ms since epoch); a new turn starts empty. */
  litAt: Partial<Record<FlowEdgeId, number>>;
  now: number;
  caption: string | null;
  latency: LatencyState;
  /** The chat panel's mode: the diagram follows it unless the visitor flips the view. */
  mode: FlowMode;
  architectureHref: string;
  onArchitecture?: () => void;
  /** After a voice call is placed: a small pointer at the link, once per visit. */
  callout?: boolean;
  onCalloutDismiss?: () => void;
  /** A recorded run: `litAt` and `now` are on the replay clock (ms from its start), not the wall clock. */
  replay?: boolean;
};

// Neutral greys throughout; teal is only for what is happening now.
const ZONE: { fill: string; stroke: string; label: string } = { fill: "#edf1f4", stroke: "#c9d4db", label: "#4f6674" };

type VB = { x: number; y: number; w: number; h: number };
const PAD = 24;

/** Where an arrow's measured time sits, from the layout or by default (above/below a horizontal arrow, right of a vertical one). */
function ms0(e: FlowEdge, view: FlowView): "right" | "left" | "above" | "below" {
  const p = edgePath(e, view);
  return p.ms ?? (p.horizontal ? (e.msAbove ? "above" : "below") : "right");
}

/** The box around everything drawn on one path (zones, arrows and their label chips), plus padding. */
function viewBoxFor(view: FlowView): VB {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const z of zonesIn(view)) { add(z.x, z.y); add(z.x + z.w, z.y + z.h); }
  for (const n of nodesIn(view)) { add(n.x, n.y); add(n.x + n.w, n.y + n.h); }
  for (const e of edgesIn(view)) {
    const { pts: p, mid } = edgePath(e, view);
    p.forEach((q) => add(q.x, q.y));
    const w = labelIn(e, view).length * (view === "chat" ? 8.4 : 8.1) + 18;
    add(mid.x - w / 2, mid.y - 10); add(mid.x + w / 2, mid.y + 10);
    // Room for the measured time beside a vertical arrow (about 95 units of small text).
    const side = ms0(e, view);
    if (side === "right") add(mid.x + w / 2 + 100, mid.y);
    if (side === "left") add(mid.x - w / 2 - 100, mid.y);
  }
    return { x: x0 - PAD, y: y0 - PAD, w: x1 - x0 + PAD * 2, h: y1 - y0 + PAD * 2 };
}

/** Eases the view box to its target when the path changes (instantly under reduced motion). */
function useAnimatedViewBox(target: VB): VB {
  const [vb, setVb] = useState<VB>(target);
  const cur = useRef<VB>(target);
  useEffect(() => {
    const from = cur.current;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || (from.x === target.x && from.y === target.y && from.w === target.w && from.h === target.h)) {
      cur.current = target;
      const t = window.setTimeout(() => setVb(target), 0);
      return () => window.clearTimeout(t);
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 700);
      const e = 1 - Math.pow(1 - k, 3);
      const next = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e, h: from.h + (target.h - from.h) * e };
      cur.current = next;
      setVb(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return vb;
}

const pts = (p: { x: number; y: number }[]) => p.map((q) => `${q.x},${q.y}`).join(" ");
const LABEL: Record<FlowMode, string> = { chat: "Chat", voice: "Voice" };

/**
 * The visitor's own architecture, drawn one path at a time (chat, or call plus front desk): boxes in trust zones
 * and arrows labelled with the Twilio API or message each carries. Only the latest turn is marked: an arrow glows
 * for a few seconds when one of the visitor's events uses it and stays marked until the next turn starts. Small muted numbers beside an arrow are measured times
 * for the latest turn. The view follows the chat panel; the small Chat / Voice switch previews the other path
 * until the next event arrives.
 */
export function FlowDiagram({ litAt: rawLitAt, now, caption, latency, mode, architectureHref, onArchitecture, callout, onCalloutDismiss, replay = false }: Props) {
  const latest = Math.max(0, ...Object.values(rawLitAt).map((t) => t ?? 0));
  const liveLit = useSequenced(replay ? {} : rawLitAt);
  const replayLit = useReplaySequenced(rawLitAt, now, replay);
  const litAt = replay ? replayLit : liveLit;
  const [pick, setPick] = useState<{ view: FlowMode; base: FlowMode; at: number } | null>(null);
  const view: FlowMode = pick && pick.base === mode && latest <= pick.at ? pick.view : mode;

  // The voice path is drawn one stage at a time. The stage follows the call deliberately (forward only, each stage
  // held a few seconds, see stepStage) unless the visitor picks one.
  const [track, setTrack] = useState<StageTrack>(initialStageTrack);
  useEffect(() => {
    // A restarted replay's clock goes back past where the stage last changed: start from the first stage again.
    const t = window.setTimeout(
      () => setTrack((s) => (replay ? stepStage(now < s.since ? initialStageTrack : s, litAt, now) : stepStage(s, litAt, Date.now()))),
      0,
    );
    return () => window.clearTimeout(t);
  }, [litAt, now, replay]);
  const autoStage = track.shown;
  // While the call has reached a later stage than the one on screen, its tab is marked "Next" so the move is expected.
  const shownAt = STAGES.findIndex((x) => x.id === track.shown);
  const nextStage = STAGES.findIndex((x) => x.id === track.target) > shownAt ? STAGES[shownAt + 1].id : null;
  const [stagePick, setStagePick] = useState<{ stage: VoiceStage; at: number } | null>(null);
  const stage: VoiceStage = stagePick && latest <= stagePick.at ? stagePick.stage : autoStage;
  const drawn: FlowView = view === "chat" ? "chat" : stage;

  const target = useMemo(() => viewBoxFor(drawn), [drawn]);
  const vb = useAnimatedViewBox(target);
  const edges = edgesIn(drawn);
  const nodes = nodesIn(drawn);
  // An arrow used while its call stage was still off screen (each stage holds STAGE_HOLD_MS) draws when its stage
  // appears, so a new stage never shows up with its arrows already faded.
  const litFrom = (id: FlowEdgeId) => {
    const t = litAt[id];
    if (t === undefined) return undefined;
    return view !== "chat" && stage === track.shown && stageOf(id) === stage ? Math.max(t, track.since) : t;
  };
  const lit = (id: FlowEdgeId) => { const t = litFrom(id); return t !== undefined && now - t < LIT_MS; };
  const used = (id: FlowEdgeId) => litAt[id] !== undefined;
  const litNodes = new Set(nodesOf(edges.filter((e) => lit(e.id)).map((e) => e.id), drawn));
  const usedNodes = new Set(nodesOf(edges.filter((e) => used(e.id)).map((e) => e.id), drawn));
  const turn = latency.cur.n > 0 && Object.keys(latency.cur.hops).length ? latency.cur : latency.last ?? latency.cur;
  const showCur = latency.cur.server !== null || latency.cur.browser !== null;
  const calc = turnBreakdown(showCur ? latency.cur : latency.last);
  const prevTurn = turnBreakdown(showCur ? latency.last : null);

  return (
    <section className="cl-flow cl-panel cl-panel-quiet" data-tour="diagram" aria-labelledby="flow-h">
      <div className="cl-panel-head" data-tour="flow-head">
        <h2 id="flow-h" className="cl-panel-title">Under the hood</h2>
        <span className="cl-flow-legend" aria-hidden="true">
          <span className="cl-key-lit" /> now <span className="cl-key-used" /> last turn
        </span>
        <div className="cl-view" role="group" aria-label="Diagram view">
          {(["chat", "voice"] as FlowMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`cl-view-btn ${view === m ? "is-on" : ""}`}
              aria-pressed={view === m}
              onClick={() => setPick(m === mode ? null : { view: m, base: mode, at: latest })}
            >
              {LABEL[m]}
            </button>
          ))}
        </div>
        <span className="cl-flow-linkwrap">
          <Link
            href={architectureHref}
            className={`cl-archlink cl-flow-link ${callout ? "is-called" : ""}`}
            data-tour="architecture-link"
            onClick={() => {
              onCalloutDismiss?.();
              onArchitecture?.();
            }}
          >
            See how it&rsquo;s built <span aria-hidden="true">&rarr;</span>
          </Link>
        </span>
      </div>
      <div className="cl-panel-body cl-flow-body">
        {view === "voice" ? (
          <div className="cl-stages" role="group" aria-label="Stage of the call">
            {STAGES.map((st) => (
              <button
                key={st.id}
                type="button"
                className={`cl-stage ${stage === st.id ? "is-on" : ""} ${st.id === nextStage && stage !== st.id ? "is-next" : ""}`}
                aria-pressed={stage === st.id}
                onClick={() => setStagePick(st.id === autoStage ? null : { stage: st.id, at: latest })}
              >
                <span className="cl-stage-n" aria-hidden="true">{st.n}</span> {st.label}
                {st.id === nextStage && stage !== st.id ? <span className="cl-stage-next">Next</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="cl-flow-scroll">
          <svg
            key={drawn}
            viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="cl-flow-svg"
            role="img"
            aria-label={`Architecture diagram of the ${view} path${view === "voice" ? `, stage: ${STAGES.find((x) => x.id === stage)?.label}` : ""}, lit as each part runs`}
            data-view={view}
          >
            <defs>
              <marker id="fl-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="#b3c2ca" />
              </marker>
              <marker id="fl-a-used" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="#6b8290" />
              </marker>
              <marker id="fl-a-lit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="#0f766e" />
              </marker>
            </defs>

            {zonesIn(drawn).map((z) => {
                            return (
                <g key={z.id} data-tour={z.id === "model" ? "flow-model" : undefined}>
                  <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={12} fill={ZONE.fill} stroke={ZONE.stroke} strokeWidth={1} />
                  {z.label ? (
                    <text x={z.x + 10} y={z.y + 19} className="fl-zone" fill={ZONE.label}>
                      {z.label.toUpperCase()}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {edges.map((e) => {
              const { pts: p } = edgePath(e, drawn);
              const on = lit(e.id);
              const was = used(e.id);
              const m = on ? "fl-a-lit" : was ? "fl-a-used" : "fl-a";
              return (
                <g key={e.id} data-edge={e.id} className={`fl-edge ${on ? "is-lit" : was ? "is-used" : ""} ${onlyMode(e) ? "fl-path" : ""}`}>
                  {on ? <polyline key={`g-${litFrom(e.id)}`} points={pts(p)} className="fl-glow" /> : null}
                  <polyline
                    points={pts(p)}
                    className="fl-line"
                    strokeDasharray={e.async ? "7 5" : undefined}
                    markerEnd={`url(#${m})`}
                    markerStart={e.both ? `url(#${m})` : undefined}
                  />
                  {/* A bright stroke that draws itself along the arrow, in the direction the message travels. */}
                  {on ? <polyline key={`p-${litFrom(e.id)}`} points={pts(p)} className="fl-pulse" pathLength={100} /> : null}
                </g>
              );
            })}

            {nodes.map((n) => {
              const on = litNodes.has(n.id);
              const was = usedNodes.has(n.id);
              return (
                <g key={n.id} data-node={n.id} className={`fl-node ${on ? "is-lit" : was ? "is-used" : ""} ${n.modes ? "fl-path" : ""}`}>
                  <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={10} />
                  <text x={n.x + n.w / 2} y={n.y + n.h / 2 - 3} className="fl-node-label" textAnchor="middle">
                    {n.label}
                  </text>
                  <text x={n.x + n.w / 2} y={n.y + n.h / 2 + 15} className="fl-node-sub" textAnchor="middle">
                    {n.sub}
                  </text>
                </g>
              );
            })}

            {/* Labels last, on white chips, so no line runs through their text. */}
            {edges.map((e) => {
              const { mid } = edgePath(e, drawn);
              const side = ms0(e, drawn);
              const on = lit(e.id);
              const w = labelIn(e, drawn).length * (view === "voice" ? 8.1 : 8.4) + 18;
              const hop = turn.hops[e.id];
              return (
                <g key={`l-${e.id}`} className={`fl-chip ${on ? "is-lit" : ""} ${onlyMode(e) ? "fl-path" : ""}`}>
                  <title>{e.detail}</title>
                  <rect x={mid.x - w / 2} y={mid.y - 10} width={w} height={20} rx={6} />
                  <text x={mid.x} y={mid.y + 4.5} textAnchor="middle">
                    {labelIn(e, drawn)}
                  </text>
                  {hop ? (
                    <text
                      x={side === "right" ? mid.x + w / 2 + 5 : side === "left" ? mid.x - w / 2 - 5 : mid.x}
                      y={side === "above" ? mid.y - 18 : side === "below" ? mid.y + 27 : mid.y + 4.5}
                      textAnchor={side === "right" ? "start" : side === "left" ? "end" : "middle"}
                      className="fl-ms"
                      data-hop={e.id}
                    >
                      {hop.text}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        </div>
        <p className="cl-flow-now" aria-live="polite" data-tour="flow-caption">
          {view !== mode ? (
            <>
              <span className="cl-flow-now-k">Preview</span> The {view} path. The view follows your {mode} again on the next event.
            </>
          ) : (
            <>
              <span className="cl-flow-now-k">Now</span> {caption ?? "Waiting for your first message."}
            </>
          )}
        </p>
        {calc ? (
          <div className="cl-lat" data-testid="turn-latency" role="table" aria-label={`Latency for turn ${calc.n}`}>
            <div className="cl-lat-head" role="row">
              <span className="cl-lat-k" role="columnheader">Latency</span>
              <span className="cl-lat-turn">Turn {calc.n} &middot; {calc.channel}</span>
              <span className="cl-lat-total">total {fmtMs(calc.total)}</span>
            </div>
            <ol className="cl-lat-rows">
              {calc.rows.map((r, i) => (
                <li key={r.label} className={`cl-lat-row ${r.ms === null ? "is-unmeasured" : ""}`} role="row">
                  <span className="cl-lat-i">{i + 1}</span>
                  <span className="cl-lat-label" role="cell">{r.label}</span>
                  <span className="cl-lat-bar" aria-hidden="true">
                    {r.ms !== null && calc.total > 0 ? <span style={{ width: `${Math.min(100, (r.ms / calc.total) * 100)}%` }} /> : null}
                  </span>
                  <span className="cl-lat-ms" role="cell">{r.ms === null ? "not measured" : fmtMs(r.ms)}</span>
                </li>
              ))}
            </ol>
            <div className="cl-lat-foot">
              <span>{calc.totalLabel}</span>
              <span className="cl-lat-ms">{fmtMs(calc.total)}</span>
            </div>
            {calc.channel === "chat" && calc.server !== null && calc.total !== calc.server ? (
              <div className="cl-lat-foot cl-lat-sub"><span>On the server, webhook to reply posted</span><span className="cl-lat-ms">{fmtMs(calc.server)}</span></div>
            ) : null}
            {prevTurn ? (
              <div className="cl-lat-foot cl-lat-sub"><span>Previous turn ({prevTurn.channel})</span><span className="cl-lat-ms">{fmtMs(prevTurn.total)}</span></div>
            ) : null}
          </div>
        ) : replay ? (
          <p className="cl-flow-turn" data-testid="turn-latency">
            Recorded run: arrows light in the order this call used them. Hop times appear in the live app.
          </p>
        ) : (
          <p className="cl-flow-turn" data-testid="turn-latency">
            Each turn&rsquo;s hops and their measured times appear here.
            {view === "voice" ? " Speech and TTS inside ConversationRelay are not timed." : null}
          </p>
        )}
        {callout ? (
          <span className="cl-callout" role="status" data-testid="build-callout">
            <span>That call just used the path in this diagram. See how it&rsquo;s built.</span>
            <button type="button" className="cl-callout-x" aria-label="Dismiss" onClick={onCalloutDismiss}>
              &times;
            </button>
          </span>
        ) : null}
      </div>
    </section>
  );
}
