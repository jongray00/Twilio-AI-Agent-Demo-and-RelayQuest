"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArchitectureDiagram } from "@/components/diagram";
import type { DiagramConfig } from "@/components/diagram";
import { useLivePath } from "@/components/diagram/usePath";
import { SchedulePanel } from "@/components/replay/panels";
import { cn } from "@/lib/cn";
import type { Flow } from "@/lib/flows";
import { hopSequence } from "@/lib/hops";
import { scheduleFromEvents } from "@/lib/live-schedule";
import { API_BASE, type OpsEvent } from "@/lib/ops";
import { useOps } from "./OpsProvider";

type Chan = "text" | "voice";
type Who = "patient" | "agent" | "note";
type Msg = { id: number; who: Who; text: string };
type Status = { enabled: boolean; text: "ok" | "unavailable"; voice: "ok" | "unavailable"; reason?: string };
type Sess = { sessionId: string; conversationId: string; msgs: Msg[]; ended: boolean; waiting: boolean };

const PATIENTS = [
  { id: "maria", label: "Maria L." },
  { id: "james", label: "James C." },
] as const;
const UNAVAILABLE = "Agent unavailable";
const TABS: { id: Chan; label: string }[] = [
  { id: "text", label: "Text" },
  { id: "voice", label: "Voice (typed)" },
];

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: { body?: unknown }): Promise<T> {
  if (!API_BASE) throw new ApiError(0, UNAVAILABLE);
  let r: Response;
  try {
    r = await fetch(`${API_BASE}${path}`, {
      method: init ? "POST" : "GET",
      cache: "no-store",
      headers: init ? { "Content-Type": "application/json" } : undefined,
      body: init ? JSON.stringify(init.body ?? {}) : undefined,
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new ApiError(0, UNAVAILABLE);
  }
  if (!r.ok) {
    let msg = "";
    try {
      msg = ((await r.json()) as { message?: string }).message ?? "";
    } catch {
      /* no body */
    }
    throw new ApiError(r.status, msg);
  }
  return (await r.json()) as T;
}

let nextMsg = 1;
const msg = (who: Who, text: string): Msg => ({ id: nextMsg++, who, text });

/** The reason a message could not be sent, in a sentence a person can act on. */
function failText(e: unknown, c: Chan): string {
  const agent = `The ${c === "text" ? "text" : "voice"} agent is not available.`;
  if (e instanceof ApiError) {
    if (e.status === 429) return e.message || "Message limit reached. Reset the demo to start over.";
    if (e.status === 503) return agent;
    if (e.status === 404) return "That session expired.";
  }
  return agent;
}

function Typing() {
  return (
    <div className="flex justify-start" role="status" aria-label="Agent is typing">
      <span className="inline-flex gap-1 rounded-2xl rounded-bl-sm border border-panel-border bg-white px-3 py-3 shadow-sm">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 150}ms` }} />
        ))}
      </span>
    </div>
  );
}

function Bubbles({ msgs, waiting }: { msgs: Msg[]; waiting: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, waiting]);
  return (
    <div ref={ref} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-panel px-3 py-3" aria-live="polite">
      {msgs.map((m) =>
        m.who === "note" ? (
          <p key={m.id} className="px-2 text-center text-[13px] text-[#8a3d0d]">{m.text}</p>
        ) : (
          <div key={m.id} className={cn("flex", m.who === "patient" ? "justify-end" : "justify-start")}>
            <p
              className={cn(
                "max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[14px] leading-snug shadow-sm",
                m.who === "patient" ? "rounded-br-sm bg-primary text-white" : "rounded-bl-sm border border-panel-border bg-white text-foreground",
              )}
            >
              {m.text}
            </p>
          </div>
        ),
      )}
      {waiting && <Typing />}
    </div>
  );
}

type CallState = "idle" | "live" | "ended";

function Transcript({ msgs, waiting, state, onStart, onEnd }: { msgs: Msg[]; waiting: boolean; state: CallState; onStart: () => void; onEnd: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, waiting]);
  return (
    <>
      <div className={cn("flex items-center justify-between gap-2 border-b border-panel-border px-3 py-2", state === "live" ? "bg-[#e8f6ef]" : "bg-panel")}>
        <p className={cn("flex items-center gap-2 text-sm font-semibold", state === "live" ? "text-[#14663c]" : "text-[#47585b]")}>
          <span className={cn("h-2 w-2 rounded-full", state === "live" ? "bg-[#1f9d55]" : "bg-[#7b8c8f]")} aria-hidden />
          {state === "live" ? "Call connected" : state === "ended" ? "Call ended" : "Not connected"}
        </p>
        {state === "live" ? (
          <button type="button" onClick={onEnd} className="min-h-11 rounded-full bg-[#b4402f] px-4 text-sm font-semibold text-white hover:bg-[#9c3526] lg:min-h-9">
            End call
          </button>
        ) : (
          <button type="button" onClick={onStart} className="min-h-11 rounded-full bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark lg:min-h-9">
            {state === "ended" ? "Start new call" : "Start call"}
          </button>
        )}
      </div>
      <div ref={ref} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-white px-3 py-3" aria-live="polite">
        {msgs.map((m) =>
          m.who === "note" ? (
            <p key={m.id} className="text-center text-[13px] text-[#8a3d0d]">{m.text}</p>
          ) : (
            <p key={m.id} className={cn("rounded-lg px-3 py-2 text-[14px] leading-snug", m.who === "agent" ? "bg-panel" : "bg-accent/10")}>
              <span className={cn("block text-[13px] font-semibold uppercase tracking-wide", m.who === "agent" ? "text-primary" : "text-muted")}>
                {m.who === "agent" ? "Agent" : "Patient"}
              </span>
              {m.text}
            </p>
          ),
        )}
        {waiting && (
          <p className="rounded-lg bg-panel px-3 py-2 text-[14px]" role="status">
            <span className="block text-[13px] font-semibold uppercase tracking-wide text-primary">Agent</span>
            <span className="text-muted">Speaking...</span>
          </p>
        )}
      </div>
    </>
  );
}

/**
 * Interactive mode: a phone panel where the person types as a demo patient and the real agent answers, with the
 * architecture lighting up hop by hop from the session's own events and the schedule following them.
 * `flows` maps each channel to the route's flow used to turn events into hops; `chips` are the starter messages.
 * Nothing starts until the first message (or Start): opening the page creates no session.
 */
export function Interactive({ diagram, flows, chips }: { diagram: DiagramConfig; flows: Record<Chan, Flow | null>; chips: Record<Chan, string[]> }) {
  const { config, subscribe } = useOps();
  const [status, setStatus] = useState<Status | "loading" | "down">("loading");
  const [tab, setTab] = useState<Chan>("text");
  const [patient, setPatient] = useState<(typeof PATIENTS)[number]["id"]>("maria");
  const [sess, setSess] = useState<Record<Chan, Sess | null>>({ text: null, voice: null });
  const [draft, setDraft] = useState("");
  const [resetting, setResetting] = useState(false);
  const [booting, setBooting] = useState<Chan | null>(null);
  const [schedOpen, setSchedOpen] = useState(true);
  const starting = useRef<Record<Chan, boolean>>({ text: false, voice: false });

  // ---- availability ----
  useEffect(() => {
    let off = false;
    call<Status>(`${config.base}/interactive/status`)
      .then((s) => !off && setStatus(s))
      .catch(() => !off && setStatus("down"));
    return () => {
      off = true;
    };
  }, [config.base]);

  const avail = useMemo(() => {
    if (status === "loading") return { text: false, voice: false, reason: "" };
    if (status === "down" || !status.enabled) return { text: false, voice: false, reason: status === "down" || !API_BASE ? UNAVAILABLE : (status.reason ?? UNAVAILABLE) };
    return { text: status.text === "ok", voice: status.voice === "ok", reason: status.reason ?? UNAVAILABLE };
  }, [status]);
  const anyOk = avail.text || avail.voice;
  // Land on a tab that works.
  const effectiveTab: Chan = !avail[tab] && avail[tab === "text" ? "voice" : "text"] ? (tab === "text" ? "voice" : "text") : tab;
  const cur = sess[effectiveTab];
  const flow = flows[effectiveTab];
  const conv = cur?.conversationId || null;

  // ---- live events of the active session ----
  const { view, sync, reset: resetPath } = useLivePath();
  const [events, setEvents] = useState<OpsEvent[]>([]);
  const evRef = useRef<{ conv: string | null; list: OpsEvent[]; ids: Set<number> }>({ conv: null, list: [], ids: new Set() });
  const flowRef = useRef(flow);
  useEffect(() => {
    flowRef.current = flow;
  }, [flow]);

  // Events come from the stream and the backlog in any order; the list is kept sorted by id and the whole hop sequence is
  // recomputed from it, so the path never depends on arrival timing.
  const ingest = useCallback(
    (convId: string, fresh: OpsEvent[]) => {
      const st = evRef.current;
      if (st.conv !== convId) return;
      const add = fresh.filter((e) => e.conversation_id === convId && !st.ids.has(e.id));
      if (!add.length) return;
      for (const e of add) st.ids.add(e.id);
      st.list = [...st.list, ...add].sort((a, b) => a.id - b.id);
      setEvents(st.list);
      const seq = hopSequence(st.list, flowRef.current);
      sync(
        seq.map((x) => ({ key: x.key, round: x.round, hop: { n: x.hop.n, label: x.hop.label, from: x.hop.from, to: x.hop.to, then: x.hop.then, style: x.hop.style } })),
        convId,
      );
    },
    [sync],
  );

  const backlog = useCallback(
    async (convId: string) => {
      try {
        const j = await call<{ events: OpsEvent[] }>(`${config.opsPath}/events?conversation_id=${encodeURIComponent(convId)}&limit=200`);
        ingest(convId, j.events);
      } catch {
        /* the stream is the primary path */
      }
    },
    [config.opsPath, ingest],
  );

  useEffect(() => {
    evRef.current = { conv, list: [], ids: new Set() };
    resetPath();
    const t = setTimeout(() => setEvents([]), 0);
    if (!conv) return () => clearTimeout(t);
    const off = subscribe((e) => {
      if (e.conversation_id === conv) ingest(conv, [e]);
    });
    void backlog(conv);
    return () => {
      clearTimeout(t);
      off();
    };
  }, [conv, subscribe, ingest, resetPath, backlog]);

  // While the agent is thinking, also poll the backlog so hops appear even if the stream lags.
  const waiting = cur?.waiting ?? false;
  useEffect(() => {
    if (!waiting || !conv) return;
    const id = setInterval(() => void backlog(conv), 1500);
    return () => clearInterval(id);
  }, [waiting, conv, backlog]);

  // ---- sessions ----
  const patch = useCallback((c: Chan, fn: (s: Sess) => Sess) => setSess((all) => (all[c] ? { ...all, [c]: fn(all[c] as Sess) } : all)), []);

  /** Create the session for a channel; resolves to it, or null when the agent could not start. */
  const start = useCallback(
    async (c: Chan): Promise<Sess | null> => {
      if (starting.current[c]) return null;
      starting.current[c] = true;
      setBooting(c);
      try {
        const r = await call<{ session_id: string; conversation_id: string; greeting: string | null }>(`${config.base}/interactive/session`, { body: { channel: c, patient } });
        const next: Sess = { sessionId: r.session_id, conversationId: r.conversation_id, msgs: r.greeting ? [msg("agent", r.greeting)] : [], ended: false, waiting: false };
        setSess((all) => ({ ...all, [c]: next }));
        return next;
      } catch (e) {
        setSess((all) => ({ ...all, [c]: { sessionId: "", conversationId: "", msgs: [msg("note", failText(e, c))], ended: true, waiting: false } }));
        return null;
      } finally {
        starting.current[c] = false;
        setBooting(null);
      }
    },
    [config.base, patient],
  );

  const fresh = useCallback((c?: Chan) => setSess((all) => (c ? { ...all, [c]: null } : { text: null, voice: null })), []);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      const c = effectiveTab;
      let s = sess[c];
      if (!text || booting || s?.waiting || s?.ended) return;
      setDraft("");
      if (!s || !s.sessionId) {
        s = await start(c);
        if (!s) return;
      }
      const live = s;
      patch(c, (x) => ({ ...x, msgs: [...x.msgs, msg("patient", text)], waiting: true }));
      try {
        const r = await call<{ conversation_id: string; replies: { text: string }[]; ended: boolean }>(`${config.base}/interactive/message`, { body: { session_id: live.sessionId, text } });
        patch(c, (x) => ({ ...x, msgs: [...x.msgs, ...r.replies.map((p) => msg("agent", p.text))], ended: r.ended, waiting: false }));
        void backlog(live.conversationId);
      } catch (e) {
        patch(c, (x) => ({ ...x, msgs: [...x.msgs, msg("note", failText(e, c))], waiting: false, ended: x.ended || (e instanceof ApiError && e.status === 404) }));
      }
    },
    [effectiveTab, sess, booting, start, patch, config.base, backlog],
  );

  const resetDemo = useCallback(async () => {
    setResetting(true);
    try {
      await call(`${config.base}/interactive/reset`, { body: {} });
    } catch {
      /* the sessions restart either way */
    }
    fresh();
    setResetting(false);
  }, [config.base, fresh]);

  const live = useMemo(() => scheduleFromEvents(events), [events]);
  const patientMsgs = cur?.msgs.some((m) => m.who === "patient") ?? false;
  const callState: CallState = !cur || !cur.sessionId ? (cur?.ended ? "ended" : "idle") : cur.ended ? "ended" : "live";
  const canType = anyOk && !booting && !(cur?.waiting) && !(cur?.ended);
  const nRows = live.schedule.rows.length;

  return (
    <main className="mx-auto w-full max-w-[1700px] p-3 sm:p-4">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start">
        <section className="flex min-h-[520px] flex-col gap-2 lg:h-[calc(100dvh-7rem)]" aria-label="Phone">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-full bg-panel p-0.5 text-sm font-medium" role="group" aria-label="Patient">
              {PATIENTS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={patient === p.id}
                  disabled={!anyOk}
                  onClick={() => {
                    if (p.id === patient) return;
                    setPatient(p.id);
                    fresh();
                  }}
                  className={cn("min-h-11 rounded-full px-3 disabled:opacity-50 lg:min-h-8", patient === p.id ? "bg-white text-primary shadow-sm" : "text-muted")}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void resetDemo()}
              disabled={!anyOk || resetting}
              className="ml-auto min-h-11 rounded-full border border-panel-border bg-white px-3 text-sm font-medium text-primary hover:bg-panel disabled:opacity-50 lg:min-h-8"
            >
              Reset demo
            </button>
          </div>

          <div className="flex gap-1 rounded-full bg-panel p-1 text-sm font-medium" role="tablist">
            {TABS.map((t) => {
              const ok = avail[t.id];
              return (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={effectiveTab === t.id}
                  disabled={!ok}
                  title={ok ? undefined : avail.reason}
                  onClick={() => setTab(t.id)}
                  className={cn("min-h-11 flex-1 rounded-full px-3 leading-tight lg:min-h-8", effectiveTab === t.id ? "bg-white text-primary shadow-sm" : "text-muted", !ok && "cursor-not-allowed opacity-70")}
                >
                  {t.label}
                  {!ok && status !== "loading" && <span className="block text-[13px] font-normal text-[#8a3d0d]">{UNAVAILABLE}</span>}
                </button>
              );
            })}
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-panel-border bg-white shadow-sm">
            {status === "loading" ? (
              <p className="p-6 text-center text-sm text-muted">Checking the agent</p>
            ) : !anyOk ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-base font-semibold text-primary">{UNAVAILABLE}</p>
                <p className="text-sm text-muted">{avail.reason === UNAVAILABLE ? "Interactive mode needs the live backend." : avail.reason}</p>
                <Link href={`${config.base}/conversations`} className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-medium text-white hover:bg-primary-dark">
                  Back to Presentation
                </Link>
              </div>
            ) : effectiveTab === "voice" ? (
              <Transcript
                msgs={cur?.msgs ?? []}
                waiting={cur?.waiting ?? false}
                state={callState}
                onStart={() => {
                  fresh("voice");
                  void start("voice");
                }}
                onEnd={() => patch("voice", (x) => ({ ...x, ended: true }))}
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-panel-border px-4 py-2">
                  <div>
                    <p className="text-xs font-semibold text-foreground">Lakeshore Family Health</p>
                    <p className="text-xs text-muted">Text message · {PATIENTS.find((p) => p.id === patient)?.label}</p>
                  </div>
                  {callState !== "live" && (
                    <button
                      type="button"
                      disabled={booting === "text"}
                      onClick={() => {
                        fresh("text");
                        void start("text");
                      }}
                      className="min-h-11 rounded-full bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50 lg:min-h-9"
                    >
                      {callState === "ended" ? "Start new conversation" : "Start"}
                    </button>
                  )}
                </div>
                <Bubbles msgs={cur?.msgs ?? []} waiting={cur?.waiting ?? false} />
              </>
            )}
            {anyOk && (
              <div className="border-t border-panel-border bg-white p-2">
                {!patientMsgs && !cur?.ended && (
                  <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Starters">
                    {chips[effectiveTab].map((c) => (
                      <button
                        key={c}
                        type="button"
                        disabled={!canType}
                        onClick={() => void send(c)}
                        className="min-h-11 rounded-full border border-panel-border bg-white px-3 text-[13px] font-medium text-primary hover:bg-panel disabled:opacity-50 lg:min-h-8"
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(draft);
                  }}
                >
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={!canType}
                    aria-label={effectiveTab === "voice" ? "Say something" : "Type a message"}
                    placeholder={effectiveTab === "voice" ? "Say something" : "Type a message"}
                    maxLength={500}
                    className="min-h-11 min-w-0 flex-1 rounded-full border border-panel-border px-4 text-[15px] disabled:bg-panel lg:min-h-10"
                  />
                  <button
                    type="submit"
                    disabled={!canType || !draft.trim()}
                    className="min-h-11 rounded-full bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50 lg:min-h-10"
                  >
                    Send
                  </button>
                </form>
              </div>
            )}
          </div>
        </section>

        <div className="flex min-w-0 flex-col gap-3">
          <section className="min-w-0 rounded-xl border border-panel-border bg-white p-2" aria-label="Architecture">
            <ArchitectureDiagram config={diagram} panel="below" activeHop={view.current} trail={view.trail} hopToken={view.token} />
          </section>
          <section className="rounded-xl border border-panel-border bg-white" aria-label="Schedule changes">
            <button
              type="button"
              onClick={() => setSchedOpen((o) => !o)}
              aria-expanded={schedOpen}
              className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left"
            >
              <span className="text-sm font-semibold text-primary">
                Schedule changes{nRows > 0 && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold">{nRows}</span>}
              </span>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cn("text-muted transition-transform", schedOpen && "rotate-180")} aria-hidden>
                <path d="M3 5l4 4 4-4" />
              </svg>
            </button>
            {schedOpen &&
              (nRows === 0 ? (
                <p className="border-t border-panel-border px-3 py-4 text-sm text-muted">Changes appear here as the agent works.</p>
              ) : (
                <div className="max-h-56 overflow-y-auto border-t border-panel-border [&>section]:border-0 [&>section>header]:hidden">
                  <SchedulePanel schedule={live.schedule} status={live.status} labels={live.labels} touched={live.touched} title="Schedule changes" />
                </div>
              ))}
          </section>
        </div>
      </div>
    </main>
  );
}
