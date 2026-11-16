"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { ArchitectureDiagram } from "@/components/diagram/ArchitectureDiagram";
import { useReplayPath } from "@/components/diagram/usePath";
import type { ActiveHop, DiagramConfig } from "@/components/diagram/types";
import { cn } from "@/lib/cn";
import type { Flow } from "@/lib/flows";
import { groupHops, hopText, spreadMarkers } from "@/lib/hops";
import { buildCalls, buildThreads, callAt, callOfLine, offerRoster, offerStatus, threadOf } from "@/lib/threads";
import {
  deriveState,
  fmtTime,
  type ReplayEvent,
  type ReplayMessage,
  type ReplayMeta,
  type ScheduleData,
  type TranscriptLine,
} from "@/lib/replay";
import { channelName, getJson, type Available, type ClockMessage } from "./load";
import { OfferStrip, PhoneMockup, SchedulePanel, StatusCard, ThreadTabs, TranscriptPanel } from "./panels";

type Props = {
  basePath: string;
  diagramConfig: DiagramConfig;
  /** Shown under the schedule title, e.g. "Thursday, Nov 19". */
  scheduleDay?: string;
  /** event.component -> diagram node id. Identity when absent. */
  componentMap?: Record<string, string>;
  /** Start position in ms (used for deep links and screenshots). */
  startMs?: number;
  autoplay?: boolean;
  className?: string;
  /** Desktop height classes. Default fills the viewport; pass another value to fit under a page header. */
  heightClassName?: string;
  /** Optional extra control shown in the header, next to the title. */
  headerExtra?: ReactNode;
  /** The scenario's flow (numbered hops). Without it the player steps and labels per raw event. */
  flow?: Flow | null;
  /** Which optional files exist (decided at build time). When absent the player probes for them. */
  available?: Available;
};

type Rate = 0.75 | 1 | 2;
const RATES: Rate[] = [0.75, 1, 2];
/** Slower than real time by default: each hop needs about a second to draw and be read. */
const DEFAULT_RATE: Rate = 0.75;

const DEFAULT_HEIGHT = "lg:h-[calc(100dvh-2rem)] lg:min-h-[600px]";

type Loaded = {
  meta: ReplayMeta;
  events: ReplayEvent[];
  messages: ReplayMessage[] | null;
  transcript: TranscriptLine[] | null;
  schedule: ScheduleData | null;
  audioUrl: string | null;
};

async function probeAudio(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: "HEAD", cache: "no-store" });
    const type = r.headers.get("content-type") ?? "";
    return r.ok && !type.includes("text/html");
  } catch {
    return false;
  }
}

export function ReplayPlayer({
  basePath,
  diagramConfig,
  scheduleDay,
  startMs = 0,
  autoplay = false,
  className,
  heightClassName,
  headerExtra,
  flow,
  available,
}: Props) {
  const base = basePath.replace(/\/$/, "");
  const availKey = JSON.stringify(available ?? null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [meta, events, messages, transcript, schedule, hasAudio] = await Promise.all([
        getJson<ReplayMeta>(`${base}/meta.json`),
        getJson<ReplayEvent[]>(`${base}/events.json`),
        available?.messages === false ? null : getJson<ReplayMessage[]>(`${base}/messages.json`),
        available?.transcript === false ? null : getJson<TranscriptLine[]>(`${base}/transcript.json`),
        available?.schedule === false ? null : getJson<ScheduleData>(`${base}/schedule.json`),
        available ? Promise.resolve(Boolean(available.audio)) : probeAudio(`${base}/audio.mp3`),
      ]);
      if (cancelled) return;
      if (!meta || !events) {
        setError("This replay could not be loaded.");
        return;
      }
      setData({
        meta,
        events: [...events].sort((a, b) => a.t_ms - b.t_ms),
        messages: messages && messages.length ? [...messages].sort((a, b) => a.t_ms - b.t_ms) : null,
        transcript: transcript && transcript.length ? [...transcript].sort((a, b) => a.t_ms - b.t_ms) : null,
        schedule,
        audioUrl: hasAudio ? `${base}/audio.mp3` : null,
      });
    })();
    return () => {
      cancelled = true;
    };
    // available is read through availKey so a fresh-but-equal object does not refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, availKey]);

  if (error) {
    return <div className="rounded-xl border border-panel-border bg-panel p-6 text-sm text-muted">{error}</div>;
  }
  if (!data) {
    return <div className="rounded-xl border border-panel-border bg-panel p-6 text-sm text-muted">Loading replay</div>;
  }
  return (
    <Player
      basePath={base}
      data={data}
      diagramConfig={diagramConfig}
      scheduleDay={scheduleDay}
      startMs={startMs}
      autoplay={autoplay}
      className={className}
      heightClassName={heightClassName}
      headerExtra={headerExtra}
      flow={flow}
    />
  );
}

const WIDE_QUERY = "(min-width: 1200px)";
function subscribeWide(cb: () => void) {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const wideSnapshot = () => window.matchMedia(WIDE_QUERY).matches;

function CollapseButton({ label, onClick, right }: { label: string; onClick: () => void; right?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-panel hover:text-primary">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={right ? "M5 3l4 4-4 4" : "M9 3L5 7l4 4"} />
      </svg>
    </button>
  );
}

/** A collapsed rail: a narrow strip that reopens the panel. Desktop only; phones always show the panel. */
function RailToggle({ side, label, onClick }: { side: "left" | "right"; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Show ${label.toLowerCase()}`}
      className={cn(
        "hidden min-h-0 flex-col items-center gap-3 rounded-xl border border-panel-border bg-white py-3 text-xs font-semibold text-primary hover:bg-panel lg:flex",
        side === "left" ? "lg:order-1" : "lg:order-3",
      )}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={side === "left" ? "M5 3l4 4-4 4" : "M9 3L5 7l4 4"} />
      </svg>
      <span className="[writing-mode:vertical-rl]">{label}</span>
    </button>
  );
}

function Player({
  basePath,
  data,
  diagramConfig,
  scheduleDay,
  startMs,
  autoplay,
  className,
  heightClassName = DEFAULT_HEIGHT,
  headerExtra,
  flow,
}: Omit<Props, "available"> & { data: Loaded; startMs: number; autoplay: boolean }) {
  const { meta, events, messages, transcript, schedule, audioUrl } = data;
  const duration = meta.duration_ms;

  const [t, setT] = useState(() => Math.min(Math.max(0, startMs), duration));
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<Rate>(DEFAULT_RATE);
  const [seekToken, setSeekToken] = useState(0);
  const [tab, setTab] = useState<"messages" | "transcript">(messages ? "messages" : "transcript");
  // Side rails: the diagram gets the main width; the conversation rail starts open, the schedule rail closed.
  // On narrower screens the conversation rail starts closed so the diagram keeps readable text.
  const wide = useSyncExternalStore(subscribeWide, wideSnapshot, () => true);
  const [leftPref, setLeftOpen] = useState<boolean | null>(null);
  const leftOpen = leftPref ?? wide;
  const [rightOpen, setRightOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const tRef = useRef(t);
  const clock = useRef({ base: t, wall: 0 });
  const rateRef = useRef(rate);

  const now = () => performance.now();

  const seek = useCallback(
    (ms: number) => {
      const v = Math.min(Math.max(0, ms), duration);
      const a = audioRef.current;
      if (a) a.currentTime = v / 1000;
      clock.current = { base: v, wall: now() };
      tRef.current = v;
      setT(v);
      setSeekToken((n) => n + 1);
    },
    [duration],
  );

  const play = useCallback(() => {
    if (tRef.current >= duration) seek(0);
    const a = audioRef.current;
    clock.current = { base: tRef.current, wall: now() };
    if (a) {
      a.playbackRate = rateRef.current;
      a.play().catch(() => setPlaying(false));
    }
    setPlaying(true);
  }, [duration, seek]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
    setPlaying(false);
  }, []);

  const toggle = useCallback(() => (playing ? pause() : play()), [playing, play, pause]);

  const changeRate = (r: Rate) => {
    rateRef.current = r;
    clock.current = { base: tRef.current, wall: now() };
    if (audioRef.current) audioRef.current.playbackRate = r;
    setRate(r);
  };

  // The one clock: audio.currentTime if audio exists, else wall-clock timer.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const a = audioRef.current;
      const cur = a ? a.currentTime * 1000 : clock.current.base + (now() - clock.current.wall) * rateRef.current;
      if (cur >= duration || (a && a.ended)) {
        tRef.current = duration;
        setT(duration);
        pause();
        return;
      }
      tRef.current = cur;
      setT(cur);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, pause]);

  useEffect(() => {
    const a = audioRef.current;
    if (a && startMs > 0) a.currentTime = Math.min(startMs, duration) / 1000;
    if (autoplay) setTimeout(play, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const state = useMemo(() => deriveState(events, schedule, t, duration), [events, schedule, t, duration]);
  const grouping = useMemo(() => groupHops(events, flow), [events, flow]);
  const hopIdx = grouping && state.eventIndex >= 0 ? grouping.hopOfEvent[state.eventIndex] : -1;
  const pathHops = useMemo<ActiveHop[]>(
    () => (grouping ? grouping.groups.map((g) => ({ n: g.hop.n, label: g.hop.label, from: g.hop.from, to: g.hop.to, then: g.hop.then, style: g.hop.style })) : []),
    [grouping],
  );
  const path = useReplayPath(pathHops, hopIdx, playing, seekToken);

  const eventIndexAt = useCallback(
    (ms: number) => {
      let idx = -1;
      for (let i = 0; i < events.length && events[i].t_ms <= ms; i++) idx = i;
      return idx;
    },
    [events],
  );

  const jump = useCallback(
    (dir: 1 | -1) => {
      const cur = tRef.current;
      if (grouping) {
        // Hop by hop; always lands on a different hop and pauses so the step is visible.
        pause();
        const ei = eventIndexAt(cur + 0.5);
        const here = ei >= 0 ? grouping.hopOfEvent[ei] : -1;
        const to = here + dir;
        if (to < 0) seek(0);
        else if (to >= grouping.groups.length) seek(duration);
        else seek(grouping.groups[to].startMs);
        return;
      }
      if (dir === 1) {
        const next = events.find((e) => e.t_ms > cur + 1);
        seek(next ? next.t_ms : duration);
      } else {
        const prev = [...events].reverse().find((e) => e.t_ms < cur - 700);
        seek(prev ? prev.t_ms : 0);
      }
    },
    [events, grouping, eventIndexAt, seek, pause, duration],
  );

  // Presenter window: a second window follows this clock over BroadcastChannel.
  const channel = useRef<BroadcastChannel | null>(null);
  const live = useRef({ t, playing, rate });
  useEffect(() => {
    live.current = { t, playing, rate };
  }, [t, playing, rate]);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(channelName(basePath));
    channel.current = ch;
    ch.onmessage = (ev: MessageEvent) => {
      if (ev.data?.kind === "hello") ch.postMessage({ kind: "clock", ...live.current } satisfies ClockMessage);
    };
    return () => {
      ch.close();
      channel.current = null;
    };
  }, [basePath]);
  const lastPost = useRef(0);
  useEffect(() => {
    const ch = channel.current;
    if (!ch) return;
    const n = now();
    if (playing && n - lastPost.current < 100) return;
    lastPost.current = n;
    ch.postMessage({ kind: "clock", t, playing, rate } satisfies ClockMessage);
  }, [t, playing, rate]);

  const openPresenter = useCallback(() => {
    const href = `${window.location.pathname.replace(/\/$/, "")}/presenter`;
    window.open(href, "lakeshore-presenter", "popup=yes,width=520,height=760");
  }, []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const el = ev.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (ev.key === "p" || ev.key === "P") openPresenter();
      else if (ev.key === " " && tag !== "BUTTON") {
        ev.preventDefault();
        toggle();
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        jump(1);
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        jump(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, jump, openPresenter]);

  // Per-patient threads: the phone only ever shows one patient's messages.
  const threads = useMemo(() => buildThreads(messages ?? []), [messages]);
  const roster = useMemo(() => offerRoster(threads), [threads]);
  const [pickedThread, setPickedThread] = useState<string | null>(null);
  const [seenAt, setSeenAt] = useState<Record<string, number>>({});
  const activeThread = pickedThread && threads.some((th) => th.id === pickedThread) ? pickedThread : (threads[0]?.id ?? "");
  const selectThread = (id: string) => {
    if (id === activeThread) return;
    setSeenAt((s) => ({ ...s, [activeThread]: tRef.current }));
    setPickedThread(id);
  };
  const unread = useMemo(
    () => new Set(threads.filter((th) => th.id !== activeThread && th.messages.some((m) => m.t_ms <= t && m.t_ms > (seenAt[th.id] ?? -1))).map((th) => th.id)),
    [threads, activeThread, t, seenAt],
  );
  const offerStatuses = useMemo(() => Object.fromEntries(roster.map((th) => [th.id, offerStatus(th, t)])), [roster, t]);
  const raceOn = roster.length >= 2;

  const visibleMessages = useMemo(
    () => (messages ?? []).filter((m) => m.t_ms <= t && threadOf(m) === activeThread),
    [messages, t, activeThread],
  );
  // Calls: a transcript shows one call at a time. The call in progress is followed unless a chip picks another.
  const calls = useMemo(() => buildCalls(events), [events]);
  const nowCall = callAt(calls, t);
  const [pickedCall, setPickedCall] = useState<{ id: string; during: string } | null>(null);
  const activeCall = pickedCall && pickedCall.during === nowCall && calls.some((c) => c.id === pickedCall.id) ? pickedCall.id : nowCall;
  const visibleLines = useMemo(
    () => (transcript ?? []).filter((l) => l.t_ms <= t && (calls.length === 0 || callOfLine(calls, l) === activeCall)),
    [transcript, t, calls, activeCall],
  );
  const currentLine = visibleLines.length - 1;
  const showTabs = Boolean(messages && transcript);
  const hasSchedule = Boolean(schedule && schedule.rows.length > 0);
  const pct = (ms: number) => (duration > 0 ? (ms / duration) * 100 : 0);

  const trackRef = useRef<HTMLDivElement>(null);
  const [trackW, setTrackW] = useState(600);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const update = () => setTrackW(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const markers = useMemo(() => {
    const items = grouping
      ? grouping.groups.map((g, i) => ({ key: i, ms: g.startMs, text: g.hop.n, tip: hopText(g.hop), style: g.hop.style, idx: i }))
      : events.map((e, i) => ({ key: i, ms: e.t_ms, text: "", tip: e.label ?? e.type, style: undefined, idx: i }));
    const gap = grouping ? 24 : 0;
    const xs = spreadMarkers(items.map((m) => (duration > 0 ? (m.ms / duration) * trackW : 0)), gap, trackW);
    return items.map((m, i) => ({ ...m, x: xs[i] }));
  }, [grouping, events, duration, trackW]);
  const markerPassed = (idx: number) => (grouping ? idx <= hopIdx : idx <= state.eventIndex);
  const markerCurrent = (idx: number) => (grouping ? idx === hopIdx : idx === state.eventIndex);

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-3 bg-white",
        heightClassName,
        className,
      )}
    >
      {audioUrl && (
        <audio ref={audioRef} src={audioUrl} preload="auto" onEnded={pause} />
      )}

      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-lg font-semibold tracking-tight text-primary sm:text-xl">{meta.title}</h1>
        {meta.simulated && (
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-[#e0a43a] bg-[#fff4e0] px-3 py-1 text-xs font-semibold text-[#8a5a00]"
            title="Scripted simulation driving the real backend handlers; not a recording of a live run."
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#e0a43a]" aria-hidden />
            Simulated run
          </span>
        )}
        {meta.metric && <span className="rounded-full bg-accent/10 px-3 py-1 text-xs font-medium text-primary">{meta.metric}</span>}
        {headerExtra}
      </header>

      <div
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 lg:[grid-template-columns:var(--cols)]"
        style={{ "--cols": `${leftOpen ? "232px" : "40px"} minmax(0,1fr)${hasSchedule ? ` ${rightOpen ? "244px" : "40px"}` : ""}` } as CSSProperties}
      >
        {/* Left: phone and/or transcript */}
        {!leftOpen && <RailToggle side="left" label="Conversation" onClick={() => setLeftOpen(true)} />}
        <section className={cn("order-1 flex min-h-0 flex-col gap-2", !leftOpen && "lg:hidden")} aria-label="Conversation">
          <div className="hidden justify-end lg:flex">
            <CollapseButton label="Collapse conversation" onClick={() => setLeftOpen(false)} />
          </div>
          {showTabs && (
            <div className="flex gap-1 rounded-full bg-panel p-1 text-xs font-medium" role="tablist">
              {(["messages", "transcript"] as const).map((k) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className={cn("flex-1 rounded-full px-3 py-1 capitalize", tab === k ? "bg-white text-primary shadow-sm" : "text-muted")}
                >
                  {k === "messages" ? "Text messages" : "Call transcript"}
                </button>
              ))}
            </div>
          )}
          {messages && (!showTabs || tab === "messages") && threads.length > 1 && (
            <ThreadTabs threads={threads} active={activeThread} unread={unread} onSelect={selectThread} />
          )}
          {calls.length > 1 && !(messages && (!showTabs || tab === "messages")) && (
            <ThreadTabs threads={calls} active={activeCall} unread={new Set()} onSelect={(id) => setPickedCall({ id, during: nowCall })} />
          )}
          <div className="h-[340px] min-h-0 lg:h-auto lg:flex-1">
            {messages && (!showTabs || tab === "messages") ? (
              <PhoneMockup messages={visibleMessages} patient={threads.length > 1 ? activeThread : undefined} />
            ) : (
              <TranscriptPanel lines={visibleLines} currentIndex={currentLine} />
            )}
          </div>
        </section>

        {/* Center: diagram + status */}
        <section className="order-2 flex min-h-0 min-w-0 flex-col gap-2" aria-label="Architecture">
          {raceOn && <OfferStrip roster={roster} statuses={offerStatuses} active={activeThread} onSelect={selectThread} />}
          <div className="replay-overlay relative flex min-h-0 flex-1 flex-col justify-center rounded-xl border border-panel-border bg-white p-2">
            <ArchitectureDiagram config={diagramConfig} panel="below" className="min-h-0 flex-1" activeHop={path.current} trail={path.trail} hopToken={path.token} />
          </div>
          <div className="[@media(max-height:799px)]:hidden">
            <StatusCard step={state.step} />
          </div>
        </section>

        {/* Right: schedule */}
        {hasSchedule && !rightOpen && <RailToggle side="right" label="Schedule" onClick={() => setRightOpen(true)} />}
        {hasSchedule && schedule && (
          <div className={cn("order-3 flex min-h-0 flex-col gap-2 [&>section]:flex-1", !rightOpen && "lg:hidden")}>
            <div className="hidden justify-start lg:flex">
              <CollapseButton label="Collapse schedule" onClick={() => setRightOpen(false)} right />
            </div>
            <SchedulePanel
              schedule={schedule}
              status={state.slotStatus}
              labels={state.slotLabel}
              touched={state.touched}
              title={meta.schedule_title ?? schedule.title ?? "Clinic schedule"}
              day={scheduleDay}
            />
          </div>
        )}
      </div>

      {/* Bottom: controls + scrubber */}
      <footer className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-panel-border bg-white px-3 py-2 shadow-sm sm:flex-nowrap">
        <button
          type="button"
          onClick={toggle}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-white hover:bg-primary-dark sm:h-9 sm:w-9"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? (
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><rect x="2" y="1" width="3.5" height="12" fill="currentColor" /><rect x="8.5" y="1" width="3.5" height="12" fill="currentColor" /></svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 1l10 6-10 6z" fill="currentColor" /></svg>
          )}
        </button>
        <span className="w-[4.5rem] shrink-0 text-xs tabular-nums text-muted">
          {fmtTime(t)} / {fmtTime(duration)}
        </span>
        <div className="flex shrink-0 gap-1 sm:hidden" role="group" aria-label="Step">
          {([-1, 1] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => jump(d)}
              aria-label={d < 0 ? "Previous step" : "Next step"}
              className="grid h-11 w-11 place-items-center rounded-full bg-panel text-primary"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={d < 0 ? "M9 3L5 7l4 4" : "M5 3l4 4-4 4"} />
              </svg>
            </button>
          ))}
        </div>
        <div className="order-last h-11 min-w-0 basis-full sm:order-none sm:h-14 sm:basis-auto sm:flex-1">
          <div ref={trackRef} className="relative mx-3 h-full">
            <div className="absolute inset-x-0 bottom-3 h-1.5 rounded-full bg-panel-border">
              <div className="h-full rounded-full bg-accent" style={{ width: `${pct(t)}%` }} />
            </div>
            <input
              type="range"
              min={0}
              max={duration}
              step={100}
              value={Math.round(t)}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="Seek"
              className="absolute inset-x-0 bottom-0 z-10 h-11 w-full cursor-pointer opacity-0 sm:h-8"
            />
            <div className="pointer-events-none absolute z-10 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-white bg-primary shadow" style={{ left: `${pct(t)}%`, bottom: 7 }} />
            {markers.map((m) => {
              const passed = markerPassed(m.idx);
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => {
                    pause();
                    seek(m.ms);
                  }}
                  title={m.tip}
                  aria-label={`Jump to ${m.tip} at ${fmtTime(m.ms)}`}
                  aria-current={markerCurrent(m.idx) ? "step" : undefined}
                  className="group absolute top-0 z-20 hidden h-7 -translate-x-1/2 items-start justify-center sm:flex"
                  style={{ left: m.x, width: grouping ? 24 : 12 }}
                >
                  <span
                    className={cn(
                      "grid place-items-center rounded-full border-2 border-white text-[11px] font-bold leading-none",
                      grouping ? "h-[22px] w-[22px]" : "h-3 w-3",
                      m.style === "failure"
                        ? passed ? "bg-[#b4402f] text-white" : "bg-[#fbe9e7] text-[#a03a2c] ring-1 ring-[#d98b80]"
                        : passed ? "bg-primary text-white" : "bg-[#e6ecee] text-[#3f5154] ring-1 ring-[#9fb3b5]",
                      markerCurrent(m.idx) && "ring-2 ring-accent ring-offset-1",
                    )}
                  >
                    {m.text}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex shrink-0 rounded-full bg-panel p-0.5 text-xs font-medium" role="group" aria-label="Speed">
          {RATES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => changeRate(r)}
              aria-pressed={rate === r}
              className={cn("min-h-[44px] min-w-[44px] rounded-full px-2.5 py-1 sm:min-h-0 sm:min-w-0", rate === r ? "bg-white text-primary shadow-sm" : "text-muted")}
            >
              {r}x
            </button>
          ))}
        </div>
        <span className="hidden shrink-0 text-xs text-muted xl:inline" aria-hidden>
          Space play · arrows step
        </span>
        <button
          type="button"
          onClick={openPresenter}
          title="Open the presenter view in a second window"
          className="hidden shrink-0 rounded-full bg-panel px-3 py-1.5 text-xs font-medium text-muted hover:text-primary sm:block"
        >
          Presenter
        </button>
      </footer>
    </div>
  );
}
