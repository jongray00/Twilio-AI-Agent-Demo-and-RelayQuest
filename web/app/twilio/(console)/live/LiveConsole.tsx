"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { API_BASE, type OpsEvent } from "@/lib/ops";
import { LiveBoard } from "./LiveBoard";
import { Softphone } from "./Softphone";
import { CAPTURES, loadCapture, type Capture } from "./replay";
import { GROUPS, chipClass, describe, groupOf, latencies, stamp, type Group, type TranscriptItem } from "./view";
import { adminHeaders, rejectAdminToken } from "./admin-token";

/**
 * Endpoints this page relies on (all on the backend at NEXT_PUBLIC_API_BASE). Every one except
 * /status sends the presenter's X-Admin-Token (entered once in LiveGate):
 *   GET  /twilio/live/status            -> {controls, target, staff_client, public_base_url_set}
 *   POST /twilio/live/target {target}   -> studio | studio-http | studio-ai | raw | relay | tac | stream
 *   GET  /twilio/live/transcript?since= -> {items: TranscriptItem[]}
 *   GET  /twilio/live/events?since=&limit=1000 -> {events: OpsEvent[]}
 *   POST /twilio/interactive/reset
 * Polling, not SSE: the stream does not pass the tunnel that remote viewers use.
 */
const TARGETS = [
  { id: "studio", label: "Studio + Function" },
  { id: "studio-http", label: "Studio + HTTP widget" },
  { id: "raw", label: "Raw webhooks" },
  { id: "studio-ai", label: "AI: Studio widget" },
  { id: "tac", label: "AI: TAC" },
  { id: "relay", label: "AI: hand-written relay" },
  { id: "stream", label: "Media stream" },
] as const;

type Status = { controls: boolean; target: string | null };
const SINCE_KEY = "live-since";
const POLL_MS = 1000;
const DEFAULT_WINDOW_MS = 15 * 60_000;

async function api<T>(path: string, post?: unknown): Promise<T> {
  if (!API_BASE) throw new Error("no backend");
  const r = await fetch(`${API_BASE}${path}`, {
    method: post === undefined ? "GET" : "POST",
    cache: "no-store",
    headers: adminHeaders(post === undefined ? undefined : { "Content-Type": "application/json" }),
    body: post === undefined ? undefined : JSON.stringify(post),
    signal: AbortSignal.timeout(8000),
  });
  if (r.status === 401) rejectAdminToken();
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
}

/** A scroll container pinned to its newest row until the viewer scrolls up. `dep` changes when rows are added. */
function Stick({ dep, className, children, ...rest }: { dep: unknown; className: string; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return (
    <div
      ref={ref}
      onScroll={() => {
        const el = ref.current;
        if (el) stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={className}
      {...rest}
    >
      {children}
    </div>
  );
}

const BTN = "min-h-9 rounded-lg border border-panel-border bg-white px-3 text-sm font-medium text-foreground hover:bg-panel disabled:opacity-50";

export function LiveConsole() {
  const sinceRef = useRef<string>("");
  const [status, setStatus] = useState<Status | null>(null);
  const [events, setEvents] = useState<OpsEvent[]>([]);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [arrivals, setArrivals] = useState<Map<number, number>>(new Map());
  const arrivalsRef = useRef(new Map<number, number>());
  const primed = useRef(false);
  const [down, setDown] = useState(false);
  const [pane, setPane] = useState<"timeline" | "architecture">("timeline");
  const [groups, setGroups] = useState<Set<Group>>(new Set(GROUPS.map((g) => g.id)));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const [cap, setCap] = useState<Capture | null>(null);
  const [speed, setSpeed] = useState<1 | 4>(1);
  const [pos, setPos] = useState(0);
  const [replayPick, setReplayPick] = useState<string>(CAPTURES[0].slug);

  /** Replace the visible events; ids seen for the first time start their board highlight now (the first load of a session does not light). */
  const applyEvents = useCallback((rows: OpsEvent[]) => {
    const fresh = rows.filter((e) => !arrivalsRef.current.has(e.id));
    if (fresh.length) {
      const at = primed.current ? Date.now() : 0;
      for (const e of fresh) arrivalsRef.current.set(e.id, at);
      setArrivals(new Map(arrivalsRef.current));
    }
    primed.current = true;
    setEvents(rows);
  }, []);

  const clearView = useCallback(() => {
    arrivalsRef.current = new Map();
    primed.current = false;
    setArrivals(new Map());
    setEvents([]);
    setTranscript([]);
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api<Status>("/twilio/live/status"));
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      let s: string | null = null;
      try {
        s = sessionStorage.getItem(SINCE_KEY);
      } catch {
        /* storage can be blocked */
      }
      sinceRef.current = s ?? new Date(Date.now() - DEFAULT_WINDOW_MS).toISOString();
      void refreshStatus();
    }, 0);
    const poll = setInterval(() => void refreshStatus(), 5000);
    return () => {
      clearTimeout(t);
      clearInterval(poll);
    };
  }, [refreshStatus]);

  // Live polling, paused while a recorded capture plays.
  useEffect(() => {
    if (cap) return;
    let stop = false;
    let fails = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stop) return;
      if (sinceRef.current) {
        const q = encodeURIComponent(sinceRef.current);
        try {
          const [ev, tr] = await Promise.all([
            api<{ events: OpsEvent[] }>(`/twilio/live/events?since=${q}&limit=1000`),
            api<{ items: TranscriptItem[] }>(`/twilio/live/transcript?since=${q}`),
          ]);
          if (stop) return;
          const byId = new Map(ev.events.map((e) => [e.id, e]));
          applyEvents([...byId.values()].sort((a, b) => a.t.localeCompare(b.t) || a.id - b.id));
          setTranscript(tr.items);
          fails = 0;
          setDown(false);
        } catch {
          if (++fails >= 2) setDown(true);
        }
      }
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    timer = setTimeout(() => void tick(), 0);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [cap, applyEvents]);

  // Recorded playback: reveal items whose offset from the first event has passed.
  const t0 = useMemo(() => (cap ? Math.min(...cap.events.map((e) => Date.parse(e.t)), ...cap.transcript.map((x) => Date.parse(x.t))) : 0), [cap]);
  const total = useMemo(() => (cap ? Math.max(...cap.events.map((e) => Date.parse(e.t)), ...cap.transcript.map((x) => Date.parse(x.t))) - t0 : 0), [cap, t0]);
  const posRef = useRef(0);
  useEffect(() => {
    if (!cap) return;
    const t = setInterval(() => {
      const p = Math.min(total + 500, posRef.current + 100 * speed);
      posRef.current = p;
      setPos(p);
      applyEvents(cap.events.filter((e) => Date.parse(e.t) - t0 <= p));
      setTranscript(cap.transcript.filter((x) => Date.parse(x.t) - t0 <= p));
    }, 100);
    return () => clearInterval(t);
  }, [cap, speed, total, t0, applyEvents]);

  const startReplay = async () => {
    setNote("");
    const c = await loadCapture(replayPick);
    if (!c) {
      setNote("No capture found in that folder yet.");
      return;
    }
    clearView();
    posRef.current = 0;
    setPos(0);
    setCap(c);
  };
  const leaveReplay = () => {
    clearView();
    setCap(null);
  };

  const newSession = () => {
    const now = new Date().toISOString();
    sinceRef.current = now;
    try {
      sessionStorage.setItem(SINCE_KEY, now);
    } catch {
      /* storage can be blocked */
    }
    setCap(null);
    clearView();
  };

  const resetData = async () => {
    setNote("");
    try {
      await api("/twilio/interactive/reset", {});
      setNote("Demo data reset.");
    } catch {
      setNote("Could not reset the demo data.");
    }
  };

  const pick = async (target: string) => {
    setBusy(true);
    setNote("");
    try {
      await api("/twilio/live/target", { target });
    } catch {
      setNote("Could not switch the main line.");
    }
    await refreshStatus();
    setBusy(false);
  };

  const lat = useMemo(() => latencies(events), [events]);
  const shown = useMemo(
    () => events.filter((e) => {
      const g = groupOf(e.component);
      return g === null || groups.has(g);
    }),
    [events, groups],
  );
  const handoff = useMemo(() => [...events].reverse().find((e) => e.type === "handoff.requested") ?? null, [events]);
  const controls = status?.controls === true;
  const targetLabel = TARGETS.find((t) => t.id === status?.target)?.label ?? (status?.target ?? "unknown");

  return (
    <main className="flex min-h-0 w-full flex-1 flex-col gap-2 p-3 lg:h-[calc(100dvh-3.5rem)] lg:flex-none lg:overflow-hidden">
      <header className="flex flex-col gap-2 rounded-lg border border-panel-border bg-white p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-lg font-semibold text-primary">Live call</h1>
          <p className="text-sm text-muted">
            Main line now goes to: <strong className="text-foreground">{status ? targetLabel : "unknown (backend not reachable)"}</strong>
          </p>
          <span className="rounded-full bg-[#fdeede] px-3 py-1 text-xs font-semibold text-[#8a4a0b]">Synthetic data. No real patients.</span>
          {cap && <span className="rounded-full bg-[#eceff0] px-3 py-1 text-xs font-semibold text-[#47585b]">Recorded{cap.simulated ? ", simulated sample" : ""}</span>}
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" className={BTN} onClick={newSession}>
              New session
            </button>
            <button type="button" className={BTN} onClick={() => void resetData()} disabled={!status}>
              Reset demo data
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap rounded-full bg-panel p-0.5 text-sm font-medium" role="group" aria-label="Main line path">
            {TARGETS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={status?.target === t.id}
                disabled={!controls || busy}
                onClick={() => void pick(t.id)}
                className={cn("min-h-9 rounded-full px-3 disabled:opacity-60", status?.target === t.id ? "bg-primary text-white" : "text-foreground enabled:hover:bg-white")}
              >
                {t.label}
              </button>
            ))}
          </div>
          {status && !controls && <p className="text-sm text-muted">Switching is off. LIVE_CONTROLS_ENABLED=1 on the backend turns it on.</p>}
          {note && <p className="text-sm text-muted" role="status">{note}</p>}
          <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
            {cap ? (
              <>
                <button type="button" className={BTN} onClick={() => setSpeed(speed === 1 ? 4 : 1)}>
                  Speed {speed}x
                </button>
                <span className="text-muted tabular-nums">
                  {Math.min(Math.round(pos / 1000), Math.round(total / 1000))} / {Math.round(total / 1000)} s
                </span>
                <button type="button" className={BTN} onClick={leaveReplay}>
                  Back to live
                </button>
              </>
            ) : (
              <>
                <select aria-label="Recorded session" value={replayPick} onChange={(e) => setReplayPick(e.target.value)} className="h-9 rounded-lg border border-panel-border bg-white px-2 text-sm">
                  {CAPTURES.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button type="button" className={BTN} onClick={() => void startReplay()}>
                  Replay
                </button>
              </>
            )}
          </div>
        </div>
        {down && !cap && (
          <p role="alert" className="rounded-md bg-[#fbe6e3] px-3 py-2 text-sm text-[#9a2a20]">
            The backend is not reachable{API_BASE ? ` at ${API_BASE}` : " (no API base is set)"}, so nothing live can show. Pick a recorded session and press Replay to run the page without it.
          </p>
        )}
      </header>

      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className="flex min-h-[420px] flex-col gap-2 lg:min-h-0" aria-label="Conversation">
          <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-panel-border bg-white">
            <h2 className="border-b border-panel-border px-3 py-2 text-sm font-semibold text-primary">Conversation</h2>
            <Stick dep={transcript.length} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3" aria-live="polite">
              {transcript.length === 0 && <p className="m-auto max-w-xs text-center text-sm text-muted">Waiting for a call or a text. Dial the clinic line from the Dev Phone.</p>}
              {transcript.map((m, i) => (
                <div key={`${m.t}-${i}`} className={cn("flex max-w-[85%] flex-col gap-0.5", m.speaker === "patient" ? "self-end items-end" : "self-start items-start")}>
                  <span className="text-xs text-muted">
                    {m.speaker === "patient" ? "Caller" : m.speaker === "staff" ? "Front desk" : "Agent"} <span className="rounded bg-panel px-1 py-px font-semibold">{m.channel === "sms" ? "SMS" : "Voice"}</span>
                  </span>
                  <p
                    className={cn(
                      "rounded-2xl px-3 py-2 text-sm",
                      m.speaker === "patient" ? "bg-primary text-white" : m.speaker === "staff" ? "border border-[#e6b98a] bg-[#fdf3e7]" : "bg-panel",
                    )}
                  >
                    {m.text}
                  </p>
                </div>
              ))}
            </Stick>
          </div>
          <Softphone controls={controls} handoff={handoff} />
        </section>

        <section className="flex min-h-[420px] flex-col rounded-lg border border-panel-border bg-white lg:min-h-0" aria-label="What happened">
          <div className="flex flex-wrap items-center gap-2 border-b border-panel-border px-3 py-2">
            <h2 className="text-sm font-semibold text-primary">What happened</h2>
            <div className="ml-auto flex rounded-full bg-panel p-0.5 text-sm font-medium" role="group" aria-label="Right pane">
              {(["timeline", "architecture"] as const).map((p) => (
                <button key={p} type="button" aria-pressed={pane === p} onClick={() => setPane(p)} className={cn("min-h-8 rounded-full px-3", pane === p ? "bg-primary text-white" : "hover:bg-white")}>
                  {p === "timeline" ? "Timeline" : "Architecture"}
                </button>
              ))}
            </div>
          </div>
          {pane === "architecture" ? (
            <LiveBoard events={events} arrivals={arrivals} />
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5 border-b border-panel-border px-3 py-2" role="group" aria-label="Filter by source">
                {GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={groups.has(g.id)}
                    onClick={() => setGroups((s) => {
                      const n = new Set(s);
                      if (n.has(g.id)) n.delete(g.id);
                      else n.add(g.id);
                      return n;
                    })}
                    className={cn("min-h-8 rounded-full border px-3 text-xs font-semibold", groups.has(g.id) ? "border-primary bg-primary/10 text-primary" : "border-panel-border text-muted line-through")}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <Stick dep={shown.length} className="min-h-0 flex-1 overflow-y-auto">
                {shown.length === 0 ? (
                  <p className="p-6 text-center text-sm text-muted">{events.length ? "Every source is filtered out." : "No events yet in this session."}</p>
                ) : (
                  <ol>
                    {shown.map((e) => {
                      const l = lat.get(e.id);
                      return (
                        <li key={e.id} className="grid grid-cols-[6.5rem_6.5rem_minmax(0,1fr)_4.5rem] items-baseline gap-2 border-b border-panel-border px-3 py-1.5 text-sm">
                          <time className="font-mono text-xs text-muted tabular-nums">{stamp(e.t)}</time>
                          <span className={cn("w-fit rounded-full px-2 py-0.5 text-xs font-semibold", chipClass(e.component))}>{e.component}</span>
                          <span className="min-w-0 break-words">{describe(e)}</span>
                          <span className="text-right text-xs text-muted tabular-nums" title={l?.measured ? "Measured by the step" : "Gap since the previous event in this conversation"}>
                            {l ? `${l.measured ? "" : "+"}${l.ms} ms` : ""}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </Stick>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
