"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import { caveat } from "@/components/whiteboard/font";
import { RED } from "@/components/whiteboard/palette";
import { underlinePath } from "@/components/whiteboard/sketch";
import "./architecture.css";
import { CodeBeside } from "./CodeBeside";
import { IFACES, LENSES, LENS_TITLE, type BoardLens } from "./interfaces";
import { Legend, Sketch, viewOf } from "./Sketch";
import { AGENT, AGENT_BLURBS, AGENT_CODE } from "./agentboard";
import { ToolCatalog } from "./ToolCatalog";
import { BOX_BLURBS, PATHS, type BoardHop, type BoardId, type BoardPath, type PathId } from "./whiteboard";

const GAME_HREF = "/twilio/game";
const INVITE_KEY = "lakeshore.arch-rq-invite-dismissed";
/** The board named in the link (?path=voice, ?path=agent), so the health app can open the board on the mode the visitor used. */
function pathFromUrl(): BoardId | null {
  try {
    const p = new URLSearchParams(window.location.search).get("path");
    return p === "voice" || p === "chat" || p === "agent" ? p : null;
  } catch {
    return null;
  }
}

/** The step named in the link (?step=3): how many arrows the board opens with drawn, 1 to the board's last. Null when absent or not a number. */
function stepFromUrl(total: number): number | null {
  try {
    const n = Number(new URLSearchParams(window.location.search).get("step"));
    return Number.isInteger(n) && n >= 1 ? Math.min(n, total) : null;
  } catch {
    return null;
  }
}

/** The board with each arrow labelled by the function or interface it calls (the Interfaces lens). */
function withInterfaces(path: BoardPath, id: PathId): BoardPath {
  const ifaces = IFACES[id];
  const hops: BoardHop[] = (path.hops as BoardHop[]).map((h) => ({ ...h, label: ifaces[h.n]?.tag ?? h.label }));
  return { ...path, hops } as BoardPath;
}

export function Architecture() {
  const [pathId, setPathId] = useState<BoardId>("chat");
  const [lens, setLens] = useState<BoardLens>("flow");
  const [k, setK] = useState(0);
  const [instant, setInstant] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  // A small corner invite to RelayQuest: no guide, no overlay. It hides while the bottom RelayQuest card is on screen.
  const [invite, setInvite] = useState(false);
  const [ctaInView, setCtaInView] = useState(false);
  const ctaRef = useRef<HTMLElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const agentTab = pathId === "agent";
  const basePath = pathId === "agent" ? AGENT : PATHS[pathId];
  const path = useMemo(
    () => (lens === "interfaces" && pathId !== "agent" ? withInterfaces(basePath, pathId) : basePath),
    [basePath, lens, pathId],
  );
  const total = path.hops.length;
  const latest = k > 0 ? basePath.hops[k - 1] : null;
  const codeHop = basePath.hops[Math.max(0, k - 1)];
  const iface = latest && pathId !== "agent" ? IFACES[pathId][latest.n] : null;
  const codeIds = pathId === "agent" ? (AGENT_CODE[codeHop.n] ?? []) : (IFACES[pathId][codeHop.n]?.code ?? []);

  useEffect(() => {
    // The link's path and the invite's dismissal need the client, so both are read after mount.
    /* eslint-disable react-hooks/set-state-in-effect */
    try {
      setInvite(window.sessionStorage.getItem(INVITE_KEY) !== "1");
    } catch {
      setInvite(true);
    }
    const p = pathFromUrl();
    if (p) setPathId(p);
    const step = stepFromUrl((p === "agent" ? AGENT : PATHS[p ?? "chat"]).hops.length);
    if (step) setK(step);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    const el = ctaRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setCtaInView(e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const closeInvite = useCallback(() => {
    setInvite(false);
    try {
      window.sessionStorage.setItem(INVITE_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  const choosePath = (p: BoardId) => {
    if (p === pathId) return;
    setPathId(p);
    setK(0);
    setInstant(false);
    setSelected(null);
  };
  const next = useCallback(() => {
    setInstant(false);
    setSelected(null);
    setK((v) => Math.min(total, v + 1));
  }, [total]);
  const back = useCallback(() => {
    setInstant(false);
    setSelected(null);
    setK((v) => Math.max(0, v - 1));
  }, []);
  const drawAll = () => {
    setInstant(true);
    setK(total);
  };
  const restart = () => {
    setInstant(false);
    setK(0);
  };

  // Space or the right arrow draws the next step, the left arrow takes one back, Escape closes a box's details.
  // Arrows work anywhere on the page outside a form field; Space only while the board has focus, so it still scrolls the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (e.key === "Escape") {
        setSelected(null);
        return;
      }
      const onBoard = !!t && !!boardRef.current?.contains(t) && !t.closest?.("button, [role='button'], a, .cl-pop");
      if (e.key === "ArrowRight" || (e.key === " " && onBoard)) {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, back]);

  const open = (id: string) => setSelected((cur) => (cur === id ? null : id));
  // A click on the board draws the next step, or first closes an open box's details.
  const onBoardClick = () => (selected ? setSelected(null) : next());

  useEffect(() => {
    if (selected) popRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  const view = useMemo(() => viewOf(basePath), [basePath]);
  const selectedNode = selected ? basePath.nodes.find((n) => n.id === selected) : null;

  return (
    <div className={`cl-arch ${caveat.variable}`}>
      <section className="cl-arch-hero">
        <h1 className="cl-h1">Learn how to build AI agents on Twilio</h1>
      </section>

      <section className="cl-sk" aria-labelledby="sk-title">
        <div className="cl-sk-head">
          <div>
            <h2 id="sk-title" className="cl-sk-title">Lakeshore + Twilio</h2>
            <svg width={260} height={14} viewBox="0 0 260 14" aria-hidden className="cl-sk-underline">
              <path d={underlinePath(2, 8, 250)} fill="none" stroke={RED} strokeWidth={3.2} strokeLinecap="round" />
            </svg>
          </div>
          <div className="cl-sk-toggles">
            <div className="cl-sk-toggle" role="group" aria-label="Path to draw">
              {(["chat", "voice"] as const).map((p) => (
                <button key={p} type="button" aria-pressed={pathId === p} onClick={() => choosePath(p)} className="cl-sk-pill">
                  {PATHS[p].title}
                </button>
              ))}
            </div>
            <div className="cl-sk-toggle" role="group" aria-label="What the arrows show">
              {LENSES.map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={!agentTab && lens === l}
                  onClick={() => {
                    setLens(l);
                    if (agentTab) choosePath("chat");
                  }}
                  className="cl-sk-pill cl-sk-pill-lens"
                >
                  {LENS_TITLE[l]}
                </button>
              ))}
            </div>
            <div className="cl-sk-toggle" role="group" aria-label="Inside the agent">
              <button type="button" aria-pressed={agentTab} onClick={() => choosePath("agent")} className="cl-sk-pill cl-sk-pill-agent">
                Agent + tools
              </button>
            </div>
          </div>
        </div>
        <p className="cl-sk-goal">
          {lens === "interfaces" && !agentTab ? "Each arrow names the function or interface it calls." : path.goal}
        </p>

        <div
          ref={boardRef}
          className="cl-sk-scroll"
          tabIndex={0}
          role="region"
          aria-label={`Whiteboard, ${path.title} path. Press Space or the right arrow to draw the next step, the left arrow to go back. Scrolls sideways on a narrow screen.`}
        >
          <div className="cl-sk-canvas">
            <Sketch key={pathId} path={path} k={k} instant={instant} selected={selected} onOpen={open} onAdvance={onBoardClick} />
            {selectedNode ? (
              <BoxPopover
                ref={popRef}
                blurb={agentTab ? AGENT_BLURBS[selectedNode.id as keyof typeof AGENT_BLURBS] : BOX_BLURBS[selectedNode.id as keyof typeof BOX_BLURBS]}
                node={selectedNode}
                view={view}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </div>
        </div>
        <p className="cl-sk-scrollhint">Scroll sideways to see the whole sketch. Tap a box for what it does.</p>
        <Legend />

        <div className="cl-sk-controls">
          <div className="cl-sk-buttons">
            <button type="button" className="cl-arch-btn" onClick={back} disabled={k === 0}>Back</button>
            <button type="button" className="cl-arch-btn cl-arch-btn-primary" onClick={next} disabled={k === total}>
              {k === 0 ? "Draw step 1" : "Next step"}
            </button>
            <button type="button" className="cl-arch-btn" onClick={k === total ? restart : drawAll}>
              {k === total ? "Start over" : "Draw all"}
            </button>
          </div>
          <p className="cl-sk-hint">Tap any box on the sketch for what it is.</p>
        </div>

        <div className="cl-sk-explain">
          <div className="cl-sk-step" aria-live="polite">
            {latest ? (
              <>
                <p className="cl-sk-step-head">
                  Step {latest.n} of {total}: {latest.label}
                  {iface && iface.tag !== latest.label ? <code className="cl-sk-fn">{iface.tag}</code> : null}
                </p>
                <p className="cl-sk-step-text">{latest.detail}</p>
                {lens === "interfaces" && iface ? (
                  <dl className="cl-sk-iface" aria-label="Interface">
                    {iface.rows.map((r) => (
                      <div key={r.k} className="cl-sk-iface-row">
                        <dt>{r.k}</dt>
                        <dd>{r.v}</dd>
                      </div>
                    ))}
                  </dl>
                ) : lens === "flow" && iface ? (
                  <button type="button" className="cl-sk-link" onClick={() => setLens("interfaces")}>
                    Show the interface behind this step
                  </button>
                ) : null}
              </>
            ) : (
              <p className="cl-sk-step-text">
                {total} steps. Press Draw step 1, Space or the right arrow to draw the {path.title.toLowerCase()} path one arrow at a time.
                The code beside it follows along.
              </p>
            )}
          </div>
          <CodeBeside key={`${pathId}:${codeHop.n}`} ids={codeIds} upNext={k === 0} />
        </div>
        {agentTab ? <ToolCatalog /> : null}
      </section>

      <section ref={ctaRef} className="cl-arcade" aria-labelledby="rq-title">
        <div className="cl-arcade-marq" aria-hidden>
          <span>1 Player</span>
          <span>Insert coin</span>
        </div>
        <div className="cl-arcade-body">
          <div className="cl-arcade-sprites" aria-hidden>
            <Sprite frame={85} />
            <Sprite frame={86} flip />
          </div>
          <div className="cl-arcade-copy">
            <h2 id="rq-title" className="cl-arcade-title">RelayQuest</h2>
            <p className="cl-arcade-text">
              Four builders, four gates, one glowing phone box. Answer their questions to unlock each part of a Twilio AI agent,
              then call Ava from the end of the road.
            </p>
          </div>
          <Link href={GAME_HREF} className="cl-arcade-btn">
            <span aria-hidden className="cl-arcade-tri">&#9654;</span> Play RelayQuest
          </Link>
        </div>
      </section>

      {invite && !ctaInView ? (
        <aside className="cl-rqi" aria-label="RelayQuest invitation">
          <Link href={GAME_HREF} className="cl-rqi-link">
            <Sprite frame={85} size={2} />
            <span className="cl-rqi-title">Play RelayQuest</span>
          </Link>
          <button type="button" className="cl-rqi-x" onClick={closeInvite} aria-label="Hide the RelayQuest invitation">&times;</button>
        </aside>
      ) : null}
    </div>
  );
}

/** One 16 px character from the game's sprite sheet (Kenney Tiny Dungeon), drawn at 4x with hard pixels. */
function Sprite({ frame, flip, size = 4 }: { frame: number; flip?: boolean; size?: number }) {
  const s = size;
  return (
    <span
      className="cl-arcade-sprite"
      style={{
        width: size === 4 ? undefined : 16 * s,
        height: size === 4 ? undefined : 16 * s,
        backgroundSize: `${192 * s}px ${176 * s}px`,
        backgroundPosition: `-${(frame % 12) * 16 * s}px -${Math.floor(frame / 12) * 16 * s}px`,
        transform: flip ? "scaleX(-1)" : undefined,
      }}
    />
  );
}

type PopProps = {
  blurb: string;
  node: { label: string; x: number; y: number; w: number; h: number };
  view: { x: number; y: number; w: number; h: number };
  onClose: () => void;
  ref: Ref<HTMLDivElement>;
};

/** A small card beside the box that was tapped: what it does, why it was chosen, what it costs. */
function BoxPopover({ blurb, node, view, onClose, ref }: PopProps) {
  const fx = (node.x + node.w / 2 - view.x) / view.w;
  const below = (node.y + node.h / 2 - view.y) / view.h < 0.55;
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  const style: CSSProperties = {};
  if (fx < 0.3) style.left = pct((node.x - view.x) / view.w);
  else if (fx > 0.7) style.right = pct(1 - (node.x + node.w - view.x) / view.w);
  else {
    style.left = pct(fx);
    style.transform = "translateX(-50%)";
  }
  if (below) style.top = `calc(${pct((node.y + node.h - view.y) / view.h)} + 10px)`;
  else style.bottom = `calc(${pct(1 - (node.y - view.y) / view.h)} + 10px)`;
  return (
    <div ref={ref} className="cl-pop" style={style} role="dialog" aria-label={`${node.label} details`} onClick={(e) => e.stopPropagation()}>
      <div className="cl-pop-head">
        <h3 className="cl-pop-title">{node.label}</h3>
        <button type="button" className="cl-pop-close" onClick={onClose} aria-label="Close details">&times;</button>
      </div>
      <p className="cl-pop-note">{blurb}</p>
    </div>
  );
}
