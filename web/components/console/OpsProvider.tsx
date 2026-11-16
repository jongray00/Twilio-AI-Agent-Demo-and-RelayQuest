"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Flow, FlowHop } from "@/lib/flows";
import {
  API_BASE,
  clockTime,
  conversationClinics,
  feedText,
  filterClinic,
  kpisFromEvents,
  kpisFromSummary,
  mirrorsClaim,
  outcomeCounts,
  outcomeOf,
  channelOf,
  flowOf,
  type Clinic,
  type FeedLine,
  type Kpis,
  type OpsEvent,
  type Summary,
} from "@/lib/ops";
import { liveHop } from "@/lib/hops";
import { buildTimeline, type RecordedRun } from "@/lib/recorded";
import type { ConsoleConfig } from "./types";

export type Mode = "connecting" | "live" | "recorded";
export type LiveConversation = { id: string; start: string; end: string; patient: string; channel: string; flow: string; outcome: string };
type Listener = (e: OpsEvent, hop: FlowHop | null) => void;

type Ops = {
  config: ConsoleConfig;
  runs: RecordedRun[];
  mode: Mode;
  clinic: Clinic;
  setClinic: (c: Clinic) => void;
  /** True on views (7 and 30 days) whose data cannot be filtered by site. */
  siteLocked: boolean;
  setSiteLocked: (v: boolean) => void;
  kpis: Kpis;
  feed: FeedLine[];
  counts: { labels: string[]; values: number[] };
  liveConversations: LiveConversation[];
  /** Called for every new event (live or recorded) so the diagram can pulse. Returns an unsubscribe. */
  subscribe: (cb: Listener) => () => void;
};

const Ctx = createContext<Ops | null>(null);
export const useOps = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOps must be used inside the console");
  return v;
};

const FEED_MAX = 40;
const WARM_MS = 40_000;
const PROBE_TIMEOUT_MS = 3500;
/** A probe that has not answered after this long gets a second request in parallel; the first answer wins. */
const HEDGE_MS = 900;
const RETRY_MS = [700, 1500, 3000, 6000, 12000];

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!API_BASE) throw new Error("no backend configured");
  const t = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const r = await fetch(`${API_BASE}${path}`, { cache: "no-store", signal: signal ? AbortSignal.any([signal, t]) : t });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
}

/** getJson with a second attempt started when the first is slow, so one stalled connection does not cost the full timeout. */
async function getJsonHedged<T>(path: string, signal: AbortSignal): Promise<T> {
  const a = new AbortController();
  const b = new AbortController();
  const stop = () => {
    a.abort();
    b.abort();
  };
  signal.addEventListener("abort", stop, { once: true });
  const first = getJson<T>(path, a.signal);
  const second = new Promise<T>((resolve, reject) => {
    const h = setTimeout(() => getJson<T>(path, b.signal).then(resolve, reject), HEDGE_MS);
    a.signal.addEventListener("abort", () => clearTimeout(h), { once: true });
  });
  try {
    return await Promise.any([first, second]);
  } finally {
    stop();
    signal.removeEventListener("abort", stop);
  }
}

export function OpsProvider({
  config,
  runs,
  flows,
  children,
}: {
  config: ConsoleConfig;
  runs: RecordedRun[];
  flows: Flow[];
  children: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>("connecting");
  const [clinic, setClinic] = useState<Clinic>("All sites");
  const [siteLocked, setSiteLocked] = useState(false);
  const [events, setEvents] = useState<OpsEvent[]>([]);
  const [feedAll, setFeedAll] = useState<FeedLine[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const listeners = useRef(new Set<Listener>());
  const modeRef = useRef<Mode>("connecting");
  const seen = useRef(new Set<number>());
  const nextId = useRef(1);
  const evRef = useRef<OpsEvent[]>([]);

  const setModeBoth = useCallback((m: Mode) => {
    modeRef.current = m;
    setMode(m);
  }, []);

  const subscribe = useCallback((cb: Listener) => {
    listeners.current.add(cb);
    return () => {
      listeners.current.delete(cb);
    };
  }, []);

  const lineFor = useCallback((e: OpsEvent, prior: OpsEvent[]): FeedLine | null => {
    if (mirrorsClaim(e, prior)) return null;
    const f = feedText(e);
    return f ? { id: e.id, conversationId: e.conversation_id, time: clockTime(e.t), text: f.text, tone: f.tone } : null;
  }, []);

  /** Append events: updates the event list and the feed (newest first). */
  const pushEvents = useCallback(
    (fresh: OpsEvent[]) => {
      const all = [...evRef.current];
      const add: FeedLine[] = [];
      for (const e of fresh) {
        const l = lineFor(e, all);
        if (l) add.unshift(l);
        all.push(e);
      }
      evRef.current = all;
      setEvents(all);
      if (add.length) setFeedAll((f) => [...add, ...f].slice(0, FEED_MAX));
    },
    [lineFor],
  );

  /** Replace everything with `rows` (oldest first). */
  const resetEvents = useCallback(
    (rows: OpsEvent[]) => {
      const lines: FeedLine[] = [];
      rows.forEach((e, i) => {
        const l = lineFor(e, rows.slice(0, i));
        if (l) lines.unshift(l);
      });
      evRef.current = rows;
      setEvents(rows);
      setFeedAll(lines.slice(0, FEED_MAX));
    },
    [lineFor],
  );

  // ---- live ----
  const loadSummary = useCallback(async () => {
    try {
      setSummary(await getJson<Summary>(`${config.opsPath}/summary`));
    } catch {
      /* keep the last numbers */
    }
  }, [config.opsPath]);

  const goLive = useCallback(
    async (backlog?: OpsEvent[]) => {
      let rows = backlog;
      if (!rows) {
        try {
          rows = (await getJson<{ events: OpsEvent[] }>(`${config.opsPath}/events?limit=200`)).events;
        } catch {
          rows = [];
        }
      }
      seen.current = new Set(rows.map((e) => e.id));
      resetEvents(rows);
      setModeBoth("live");
      void loadSummary();
      return seen.current;
    },
    [config.opsPath, loadSummary, resetEvents, setModeBoth],
  );

  const summaryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hopOf = useCallback(
    (e: OpsEvent): FlowHop | null => {
      const prior = e.conversation_id ? evRef.current.filter((x) => x.conversation_id === e.conversation_id) : [];
      const all = [...prior, e];
      const name = flowOf(all, config.flowNames, channelOf(all, config.liveChannel));
      return liveHop(prior, e, flows.find((f) => f.title === name));
    },
    [flows, config.flowNames, config.liveChannel],
  );
  const onLiveEvent = useCallback(
    (e: OpsEvent) => {
      if (seen.current.has(e.id)) return;
      const hop = hopOf(e);
      if (modeRef.current !== "live") {
        // First real event: leave the recording and load today's history.
        void goLive().then((ids) => {
          if (!ids.has(e.id)) {
            seen.current.add(e.id);
            pushEvents([e]);
          }
        });
        listeners.current.forEach((cb) => cb(e, hop));
        return;
      }
      seen.current.add(e.id);
      pushEvents([e]);
      listeners.current.forEach((cb) => cb(e, hop));
      if (summaryTimer.current) clearTimeout(summaryTimer.current);
      summaryTimer.current = setTimeout(() => void loadSummary(), 500);
    },
    [goLive, hopOf, loadSummary, pushEvents],
  );

  const stream = useRef<EventSource | null>(null);
  const connect = useCallback(() => {
    if (!API_BASE || stream.current || typeof EventSource === "undefined") return;
    const es = new EventSource(`${API_BASE}${config.opsPath}/stream`);
    es.onmessage = (m) => {
      try {
        onLiveEvent(JSON.parse(m.data) as OpsEvent);
      } catch {
        /* ignore a malformed frame */
      }
    };
    stream.current = es;
  }, [config.opsPath, onLiveEvent]);

  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retries = useRef(0);
  const probeAbort = useRef<AbortController | null>(null);
  const probeRef = useRef<() => Promise<void>>(async () => {});

  /** Ask the backend for today's numbers. Until it answers, keep trying with backoff; when it does, switch to Live. */
  const probe = useCallback(async () => {
    if (!API_BASE) {
      if (modeRef.current === "connecting") setModeBoth("recorded");
      return;
    }
    probeAbort.current?.abort();
    const ctl = new AbortController();
    probeAbort.current = ctl;
    try {
      const [s, ev] = await Promise.all([
        getJsonHedged<Summary>(`${config.opsPath}/summary`, ctl.signal),
        getJsonHedged<{ events: OpsEvent[] }>(`${config.opsPath}/events?limit=200`, ctl.signal),
      ]);
      if (ctl.signal.aborted) return;
      retries.current = 0;
      setSummary(s);
      connect();
      if (s.conversations > 0 || ev.events.length > 0) await goLive(ev.events);
      else if (modeRef.current === "connecting") setModeBoth("recorded");
    } catch {
      if (ctl.signal.aborted) return;
      if (modeRef.current === "connecting") setModeBoth("recorded");
      if (retryTimer.current) clearTimeout(retryTimer.current);
      const wait = RETRY_MS[Math.min(retries.current++, RETRY_MS.length - 1)];
      retryTimer.current = setTimeout(() => void probeRef.current(), wait);
    }
  }, [config.opsPath, connect, goLive, setModeBoth]);
  useEffect(() => {
    probeRef.current = probe;
  }, [probe]);

  useEffect(() => {
    const boot = setTimeout(() => void probe(), 0);
    // A backend started after the page opened is picked up when the tab regains focus.
    const onVisible = () => {
      if (document.visibilityState === "visible" && modeRef.current !== "live" && !stream.current) void probe();
    };
    // Close the stream when the page goes away so the next page does not queue behind it for a connection.
    const onHide = () => {
      stream.current?.close();
      stream.current = null;
    };
    const onShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) void probe();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      clearTimeout(boot);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      probeAbort.current?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      onHide();
      if (summaryTimer.current) clearTimeout(summaryTimer.current);
    };
  }, [probe]);

  // ---- recorded ----
  const timeline = useMemo(() => buildTimeline(runs, flows), [runs, flows]);
  useEffect(() => {
    if (mode !== "recorded" || timeline.items.length === 0) return;
    const { items, length } = timeline;
    let loop = 0;
    let idx = 0;
    let start = performance.now() - WARM_MS;
    const make = (i: number, stamp: number): OpsEvent => ({
      ...items[i].event,
      id: nextId.current++,
      conversation_id: `${items[i].runId}#${loop}`,
      t: new Date(stamp).toISOString(),
    });

    let timer: ReturnType<typeof setInterval> | undefined;
    const boot = setTimeout(() => {
      // Warm start: the first stretch of the loop is already on screen when the page opens.
      const warm: OpsEvent[] = [];
      const wallNow = Date.now();
      while (idx < items.length && items[idx].at <= WARM_MS) {
        warm.push(make(idx, wallNow - (WARM_MS - items[idx].at)));
        idx++;
      }
      resetEvents(warm);

      timer = setInterval(() => {
        const now = performance.now() - start;
        if (now >= length) {
          loop++;
          idx = 0;
          start = performance.now();
          evRef.current = [];
          setEvents([]);
          return;
        }
        const fresh: Array<{ e: OpsEvent; hop: FlowHop | null }> = [];
        while (idx < items.length && items[idx].at <= now) {
          fresh.push({ e: make(idx, Date.now()), hop: items[idx].hop });
          idx++;
        }
        if (!fresh.length) return;
        pushEvents(fresh.map((f) => f.e));
        for (const { e, hop } of fresh) listeners.current.forEach((cb) => cb(e, hop));
      }, 100);
    }, 0);
    return () => {
      clearTimeout(boot);
      if (timer) clearInterval(timer);
    };
  }, [mode, timeline, pushEvents, resetEvents]);

  // ---- derived ----
  const filtered = useMemo(() => filterClinic(events, clinic), [events, clinic]);
  const kpis = useMemo(
    () => (mode === "live" && clinic === "All sites" && summary ? kpisFromSummary(summary) : kpisFromEvents(filtered)),
    [mode, clinic, summary, filtered],
  );
  const feed = useMemo(() => {
    if (clinic === "All sites") return feedAll;
    const by = conversationClinics(events);
    return feedAll.filter((l) => l.conversationId && by.get(l.conversationId) === clinic);
  }, [feedAll, events, clinic]);
  const counts = useMemo(() => outcomeCounts(filtered), [filtered]);
  const liveConversations = useMemo<LiveConversation[]>(() => {
    if (mode !== "live") return [];
    const by = new Map<string, OpsEvent[]>();
    for (const e of filtered) if (e.conversation_id) by.set(e.conversation_id, [...(by.get(e.conversation_id) ?? []), e]);
    // A web session nobody has spoken in yet (only its setup events: consent check, reminder, lookup, audit) is not a conversation.
    const setupOnly = (evs: OpsEvent[]) =>
      evs.every(
        (e) =>
          e.type === "call.started" || e.type === "audit.written" || e.type === "consent.checked" ||
          (e.type === "sms.sent" && String(e.payload.kind ?? "").startsWith("reminder")) ||
          ((e.type === "tool.called" || e.type === "tool.result") && (e.label === "list_appointments" || e.label === "consent_check")),
      );
    return [...by.entries()]
      .filter(([id, evs]) => !(id.startsWith("web-") && setupOnly(evs)))
      .map(([id, evs]) => ({
        id,
        start: evs[0].t,
        end: evs[evs.length - 1].t,
        patient: String(evs.find((e) => e.payload.patient_label)?.payload.patient_label ?? "Caller"),
        channel: channelOf(evs, config.liveChannel),
        flow: flowOf(evs, config.flowNames, channelOf(evs, config.liveChannel)),
        outcome: outcomeOf(evs),
      }))
      .sort((a, b) => b.start.localeCompare(a.start));
  }, [mode, filtered, config.liveChannel, config.flowNames]);

  const value = useMemo<Ops>(
    () => ({ config, runs, mode, clinic, setClinic, siteLocked, setSiteLocked, kpis, feed, counts, liveConversations, subscribe }),
    [config, runs, mode, clinic, siteLocked, kpis, feed, counts, liveConversations, subscribe],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
