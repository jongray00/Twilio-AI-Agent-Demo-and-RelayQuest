"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { replaySchedule, type CaptureEvent, type CaptureLine } from "../game/FinalePrompts";
import { recordedFlow, recordedState, type RecordedItem } from "./diagram";
import { FlowDiagram } from "./FlowDiagram";
import { initialLatency } from "./latency";

// The same recording and schedule as the game finale's "watch a recorded call".
const CAPTURE = "/replays/twilio/visitor-capture";
const TICK_MS = 200;
const TAIL_MS = 2500;
const WHO: Record<string, string> = { agent: "Ava", patient: "Maria", staff: "Front desk" };

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

async function getList<T>(url: string): Promise<T[]> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j) ? (j as T[]) : [];
  } catch {
    return [];
  }
}

/** Shown in place of the live chat when the demo is resting (daily ceiling) or busy (the shared hourly budget), or on purpose at /twilio/app/fallback. */
export function RestingView({ why }: { why: "rest" | "busy" | "recorded" }) {
  const [items, setItems] = useState<RecordedItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stop = false;
    (async () => {
      const [events, lines] = await Promise.all([
        getList<CaptureEvent>(`${CAPTURE}/events.json`),
        getList<CaptureLine>(`${CAPTURE}/transcript.json`),
      ]);
      if (stop) return;
      if (!events.length) {
        setFailed(true);
        return;
      }
      setItems(replaySchedule(events, lines));
      setPlaying(true);
    })();
    return () => {
      stop = true;
    };
  }, []);

  const duration = items && items.length ? items[items.length - 1].at + TAIL_MS : 0;

  useEffect(() => {
    if (!playing || !duration) return;
    const timer = window.setInterval(() => {
      setT((cur) => {
        const next = cur + TICK_MS;
        if (next >= duration) {
          setPlaying(false);
          return duration;
        }
        return next;
      });
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [playing, duration]);

  const view = useMemo(() => recordedState(items ?? [], t), [items, t]);
  const flow = useMemo(() => recordedFlow(items ?? [], t), [items, t]);
  const shown = view.lines.length;

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown]);

  const restart = () => {
    setT(0);
    setPlaying(true);
  };

  return (
    <div className="cl-app cl-app-live">
      <div className="cl-app-head">
        <div>
          <h1 className="cl-app-title">Maria&rsquo;s health app</h1>
          <p className="cl-app-sub">
            {why === "recorded"
              ? "A recorded run of this demo: one real voice call, played back."
              : why === "busy"
                ? "The live demo is busy right now. Please try again in a few minutes. Meanwhile, here is a recorded run of this demo: one real voice call, played back."
                : "The live demo is resting. Here is a recorded run of this demo: one real voice call, played back."}
          </p>
        </div>
        <div className="cl-row">
          {why === "recorded" ? (
            <Link className="cl-btn cl-btn-primary" href="/twilio/app">
              Try the live app
            </Link>
          ) : null}
          <Link className="cl-btn" href="/twilio/architecture">
            See the whole build
          </Link>
        </div>
      </div>
      {failed ? (
        <p className="cl-voice-note" role="status">The recorded run could not be loaded.</p>
      ) : (
        <div className="cl-app-grid">
          <section className="cl-convo" aria-label="A recorded run of this demo">
            <div className="cl-convo-head">
              <span className="cl-rec-title">
                <span className="cl-rec-dot" aria-hidden="true" /> A recorded run of this demo
              </span>
              <span className="cl-convo-who" aria-label={`${mmss(t)} of ${mmss(duration)}`}>
                {mmss(t)} / {mmss(duration)}
              </span>
            </div>
            <div className="cl-log" ref={logRef} role="log" aria-live="polite" aria-label="Recorded call transcript">
              {!items ? <p className="cl-log-note">Loading the recording&hellip;</p> : null}
              {items && shown === 0 ? <p className="cl-log-note">Maria calls Ava from the browser&hellip;</p> : null}
              {view.lines.map((l, i) => (
                <div key={i} className={`cl-msg ${l.speaker === "patient" ? "cl-msg-you" : "cl-msg-ava"}`}>
                  <span className="cl-msg-who">{WHO[l.speaker] ?? l.speaker}</span>
                  <p className="cl-msg-text">{l.text}</p>
                </div>
              ))}
            </div>
            <div className="cl-rec-controls cl-row">
              {playing ? (
                <button type="button" className="cl-btn" onClick={() => setPlaying(false)}>
                  Pause
                </button>
              ) : (
                <button type="button" className="cl-btn cl-btn-primary" onClick={t >= duration ? restart : () => setPlaying(true)} disabled={!items}>
                  {t >= duration ? "Play again" : "Play"}
                </button>
              )}
              <button type="button" className="cl-btn" onClick={restart} disabled={!items}>
                Restart
              </button>
            </div>
            <p className="cl-rec-note">Front desk lines shown from the flow&rsquo;s script.</p>
          </section>
          <div className="cl-app-side">
            <FlowDiagram
              replay
              litAt={flow.litAt}
              now={t}
              caption={flow.caption}
              latency={initialLatency()}
              mode="voice"
              architectureHref="/twilio/architecture"
            />
          </div>
        </div>
      )}
    </div>
  );
}
