"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./tour.css";
import { isFinished, type TourState, type TourStep } from "./tour";

type Rect = { top: number; left: number; width: number; height: number };

export type SpotlightProps = {
  steps: TourStep[];
  state: TourState;
  onNext: () => void;
  onSkip: () => void;
  onHint: () => void;
  /** Optional: called with the data-tour value when the visitor clicks the spotlighted element. */
  onTargetClick?: (target: string) => void;
  /** false: a light ring around the target and no dimmed page, so everything else stays readable. Default true. */
  dim?: boolean;
};

const MARGIN = 12;
const GAP = 14;
const PAD = 6;

function findTarget(name: string): HTMLElement | null {
  try {
    return document.querySelector<HTMLElement>(`[data-tour="${name.replace(/["\\]/g, "")}"]`);
  } catch {
    return null;
  }
}

function measure(el: HTMLElement | null): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Places the bubble beside the target (right, left, below, above), always fully inside the viewport. */
function place(rect: Rect | null, bw: number, bh: number, vw: number, vh: number, prefer?: TourStep["placement"]): { top: number; left: number } {
  if (!rect) return { top: clamp((vh - bh) / 2, MARGIN, vh - bh - MARGIN), left: clamp((vw - bw) / 2, MARGIN, vw - bw - MARGIN) };
  const cx = rect.left + rect.width / 2 - bw / 2;
  const cy = rect.top + rect.height / 2 - bh / 2;
  const tries = [
    { side: "right", ok: vw - (rect.left + rect.width) - GAP - MARGIN >= bw, top: cy, left: rect.left + rect.width + GAP },
    { side: "left", ok: rect.left - GAP - MARGIN >= bw, top: cy, left: rect.left - GAP - bw },
    { side: "below", ok: vh - (rect.top + rect.height) - GAP - MARGIN >= bh, top: rect.top + rect.height + GAP, left: cx },
    { side: "above", ok: rect.top - GAP - MARGIN >= bh, top: rect.top - GAP - bh, left: cx },
  ].sort((a, b) => Number(b.side === prefer) - Number(a.side === prefer));
  const hit = tries.find((t) => t.ok);
  // No side has room (a very large target): sit at the bottom of the screen over it.
  const pick = hit ?? { top: vh - bh - MARGIN, left: cx };
  return { top: clamp(pick.top, MARGIN, vh - bh - MARGIN), left: clamp(pick.left, MARGIN, vw - bw - MARGIN) };
}

export function Spotlight({ steps, state, onNext, onSkip, onHint, onTargetClick, dim = true }: SpotlightProps) {
  const finished = isFinished(steps, state);
  const step = finished ? null : steps[state.index];
  const bubbleRef = useRef<HTMLDivElement>(null);
  const focusPending = useRef(true); // first show moves focus; later only after a manual Next
  const [rect, setRect] = useState<Rect | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [hintFor, setHintFor] = useState<string | null>(null); // the step whose hint is open; a new step starts closed
  const stepId = step?.id;
  const showHint = !!stepId && hintFor === stepId;
  const skipAfter = step?.skipAfterMs;
  const [skipFor, setSkipFor] = useState<string | null>(null); // the step whose "Skip this step" is showing
  useEffect(() => {
    if (!stepId || !skipAfter) return;
    const t = window.setTimeout(() => setSkipFor(stepId), skipAfter);
    return () => window.clearTimeout(t);
  }, [stepId, skipAfter]);
  const target = step?.target;
  const placement = step?.placement;

  const reposition = useCallback(() => {
    try {
      const r = target ? measure(findTarget(target)) : null;
      setRect(r);
      const b = bubbleRef.current;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const bw = b?.offsetWidth ?? Math.min(340, vw - MARGIN * 2);
      const bh = b?.offsetHeight ?? 160;
      setPos(place(r, bw, bh, vw, vh, placement));
    } catch {
      setRect(null);
    }
  }, [target, placement]);

  // New step: bring the target into view, then measure.
  useEffect(() => {
    if (!target) return;
    try {
      const el = findTarget(target);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "center", behavior: "auto" });
      }
    } catch {
      /* never let the tour throw */
    }
  }, [stepId, target]);

  useLayoutEffect(() => {
    // Measuring the DOM after layout is what this effect is for; the state it sets is the measured position.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reposition();
  }, [reposition, stepId, showHint]);

  // Keep following the target: scroll, resize, size changes, and late-appearing targets.
  useEffect(() => {
    if (!step) return;
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    let ro: ResizeObserver | undefined;
    try {
      const el = target ? findTarget(target) : null;
      if (el && typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(reposition);
        ro.observe(el);
      }
    } catch {
      /* ignore */
    }
    const timer = window.setInterval(reposition, 500);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      ro?.disconnect();
      window.clearInterval(timer);
    };
  }, [step, target, reposition]);

  // Focus moves to the bubble on first show and after manual Next, never when the visitor's own action advanced the step.
  useEffect(() => {
    if (!stepId || !pos || !focusPending.current) return; // wait until the bubble is visible
    focusPending.current = false;
    bubbleRef.current?.focus({ preventScroll: true });
  }, [stepId, pos]);

  // Clicks on the spotlighted element are reported (the dim layer never blocks them).
  useEffect(() => {
    if (!target || !onTargetClick) return;
    const handler = (e: MouseEvent) => {
      const el = findTarget(target);
      if (el && e.target instanceof Node && el.contains(e.target)) onTargetClick(target);
    };
    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [target, onTargetClick]);

  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => {
      // A page that already handled this Escape (closing its own card, for example) marks it with preventDefault.
      if (e.key === "Escape" && !e.defaultPrevented) onSkip();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step, onSkip]);

  if (!step) return null;
  const total = steps.length;
  const showNext = !!step.advance.manual || !!step.optional;
  const showSkipStep = !showNext && !!step.skipAfterMs && skipFor === step.id;
  const width = typeof window === "undefined" ? 340 : Math.min(340, window.innerWidth - MARGIN * 2);

  return (
    <div className="tour-root">
      {rect ? (
        <div className={`tour-cutout ${dim ? "" : "tour-cutout-light"}`} style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />
      ) : dim ? (
        <div className="tour-dim" />
      ) : null}
      <div
        ref={bubbleRef}
        className="tour-bubble"
        role="dialog"
        aria-label="Guided tour"
        tabIndex={-1}
        style={{ width, top: pos?.top ?? MARGIN, left: pos?.left ?? MARGIN, visibility: pos ? "visible" : "hidden" }}
      >
        <div aria-live="polite" aria-atomic="true">
          {total > 1 ? (
            <p className="tour-step">
              Step {Math.min(state.index + 1, total)} of {total}
            </p>
          ) : null}
          <h2 className="tour-title">{step.title}</h2>
          <p className="tour-body">{step.body}</p>
          {showHint && step.hint ? <p className="tour-hint">{step.hint}</p> : null}
        </div>
        <div className="tour-actions">
          {step.hint ? (
            <button
              type="button"
              className="tour-btn"
              onClick={() => {
                setHintFor(stepId ?? null);
                onHint();
              }}
            >
              Hint
            </button>
          ) : null}
          {showNext ? (
            <button
              type="button"
              className="tour-btn tour-btn-primary"
              onClick={() => {
                focusPending.current = true;
                onNext();
              }}
            >
              Next
            </button>
          ) : null}
          {showSkipStep ? (
            <button
              type="button"
              className="tour-btn tour-link"
              onClick={() => {
                focusPending.current = true;
                onNext();
              }}
            >
              Skip this step
            </button>
          ) : null}
          <span className="tour-spacer" />
          <button type="button" className="tour-btn tour-link" onClick={onSkip}>
            Skip tour
          </button>
        </div>
      </div>
    </div>
  );
}
