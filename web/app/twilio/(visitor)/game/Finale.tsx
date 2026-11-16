"use client";
// The phone box: recap, a real browser call to the AI Agent that lights the town, or a recorded call, then the completion screen.
// Calls reuse the health app's voice helper (mic check before dialling, 300 s client cap, hang up on pagehide and unmount).
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { getVisitorId } from "@/lib/visitor-id";
import { visitorApi, VisitorApiError, type VisitorEventRow } from "@/lib/visitor-api";
import type { ZoneId } from "@/lib/visitor-events";
import { Keypad } from "../app/Keypad";
import { CallControls } from "../call-controls/CallControls";
import { checkMicrophone, connectVoice, MAX_CALL_S, placeCall, type VoiceCall } from "../app/voice";
import { CREDIT, RECAP, ZONES } from "./content";
import {
  attemptGuard, currentPrompt, FINALE_COPY, keepPolling, POLL_AFTER_CALL_MS, FINALE_PROMPTS, initialPrompts, promptReducer, replaySchedule, zonesFor,
  type CaptureEvent, type CaptureLine, type PromptState,
} from "./FinalePrompts";
import type { Finale as FinaleState, GameState } from "./progress";
import type { TownApi } from "./scenes/Town";
import { sfx } from "./sfx";

const api = visitorApi("/twilio/visitor");
const CAPTURE = "/replays/twilio/visitor-capture";
const POLL_MS = 1500;
const LOOKBACK_MS = 60_000;
const LIGHT_MS = 6000;
const FOCUS_GAP_MS = 1600;

type Phase = "recap" | "starting" | "checking" | "connecting" | "live" | "nomic" | "resting" | "capped" | "replay" | "done";
type Line = { speaker: string; text: string };
const SPEAKER: Record<string, string> = { agent: "AI Agent", patient: "Customer", staff: "Human Agent" };

type Props = {
  state: GameState;
  town: () => TownApi | null;
  onFinale(f: FinaleState): void;
  /** Zones glowing right now, for the HUD pips. */
  onLit(zones: ZoneId[]): void;
  onClose(): void;
};

async function getList<T>(url: string, key: string): Promise<T[]> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return [];
    const j = (await r.json()) as T[] | Record<string, T[]>;
    return Array.isArray(j) ? j : j[key] ?? [];
  } catch {
    return [];
  }
}

export function Finale({ state, town, onFinale, onLit, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>("recap");
  const [error, setError] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<PromptState>(initialPrompts);
  const [used, setUsed] = useState<ZoneId[]>([]);
  const [secs, setSecs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [showPad, setShowPad] = useState(false);
  const [padHidden, setPadHidden] = useState(false); // the visitor closed the keypad with the Keypad button
  const [account, setAccount] = useState("1001");
  const [lines, setLines] = useState<Line[]>([]);
  const [how, setHow] = useState<"call" | "replay">("call");
  const [capped, setCapped] = useState(false);
  // The visitor and attempt whose events light the town; null while idle or while a recording plays.
  const [poll, setPoll] = useState<{ vid: string; attempt: number } | null>(null);

  const alive = useRef(true);
  const callRef = useRef<VoiceCall | null>(null);
  const attempts = useRef(attemptGuard()); // one call attempt at a time
  const pollStopAt = useRef(Infinity); // event polling ends this long after the call
  const leaving = useRef(false); // pagehide: the tab is closing or navigating away
  const litUntil = useRef<Partial<Record<ZoneId, number>>>({});
  const lastFocus = useRef(0);
  const focusTimer = useRef<number | undefined>(undefined);
  const steer = useRef(false); // the camera follows the lights only while a call or recording plays
  const latest = useRef({ onFinale, onLit, onClose, town });
  const getCall = useCallback(() => callRef.current, []);
  useEffect(() => {
    latest.current = { onFinale, onLit, onClose, town };
  });

  // ---------- lights ----------
  const glow = useCallback((zones: ZoneId[], ms = LIGHT_MS) => {
    if (!zones.length) return;
    const t = latest.current.town();
    const until = Date.now() + ms;
    // The camera moves only to a building that was dark: replies relight the tower and the house on every turn.
    const fresh = zones.filter((z) => (litUntil.current[z] ?? 0) < Date.now());
    zones.forEach((z) => {
      t?.light(z, ms);
      litUntil.current[z] = until;
    });
    setUsed((u) => (zones.every((z) => u.includes(z)) ? u : [...u, ...zones.filter((z) => !u.includes(z))]));
    latest.current.onLit(Object.keys(litUntil.current) as ZoneId[]);
    if (!fresh.length || !steer.current) return;
    sfx.badge();
    const target = fresh[fresh.length - 1];
    window.clearTimeout(focusTimer.current);
    const wait = Math.max(0, lastFocus.current + FOCUS_GAP_MS - Date.now());
    focusTimer.current = window.setTimeout(() => {
      lastFocus.current = Date.now();
      latest.current.town()?.focus(target);
    }, wait);
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [z, until] of Object.entries(litUntil.current)) {
        if ((until ?? 0) < now) {
          delete litUntil.current[z as ZoneId];
          changed = true;
        }
      }
      if (changed) latest.current.onLit(Object.keys(litUntil.current) as ZoneId[]);
    }, 500);
    return () => window.clearInterval(t);
  }, []);

  const handle = useCallback((e: { type: string; label?: string; component?: string }) => {
    setPrompts((p) => promptReducer(p, e));
    glow(zonesFor(e));
  }, [glow]);

  // ---------- leaving always hangs up ----------
  useEffect(() => {
    alive.current = true;
    const guard = attempts.current;
    // Leaving the page mid-call is not finishing the game: the saved "calling" becomes "ready" on the next load.
    const bye = () => {
      if (!callRef.current) return;
      leaving.current = true;
      callRef.current.disconnect();
    };
    // Back to a page kept in the back-forward cache: the call is gone, so the phone box is ready again.
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted || !leaving.current) return;
      leaving.current = false;
      latest.current.onFinale("ready");
      setPhase((p) => (p === "done" || p === "replay" ? p : "recap"));
    };
    window.addEventListener("pagehide", bye);
    window.addEventListener("pageshow", back);
    return () => {
      alive.current = false;
      guard.cancel();
      window.removeEventListener("pagehide", bye);
      window.removeEventListener("pageshow", back);
      callRef.current?.disconnect();
      window.clearTimeout(focusTimer.current);
      latest.current.onLit([]);
      latest.current.town()?.focus(null);
    };
  }, []);

  // ---------- events for this visitor (the live call) ----------
  useEffect(() => {
    if (!poll) return;
    const visitorId = poll.vid;
    let stop = false;
    const seen = new Set<number>();
    let newest = 0;
    let baseline = true; // the first read only records what happened before this call
    let timer: number | undefined;
    const tick = async () => {
      if (document.hidden) {
        // A background tab does not poll; the next visible tick catches up through the lookback.
        if (!stop && keepPolling(pollStopAt.current, Date.now())) timer = window.setTimeout(tick, POLL_MS);
        return;
      }
      try {
        const since = newest ? new Date(newest - LOOKBACK_MS).toISOString() : undefined;
        const rows: VisitorEventRow[] = await api.events(visitorId, since);
        if (stop) return;
        if (!keepPolling(pollStopAt.current, Date.now())) return;
        rows.sort((a, b) => a.id - b.id);
        for (const r of rows) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
          const t = Date.parse(r.t);
          if (Number.isFinite(t)) newest = Math.max(newest, t);
          if (!baseline) handle(r);
        }
        baseline = false;
      } catch {
        /* retried on the next tick */
      }
      if (!stop && keepPolling(pollStopAt.current, Date.now())) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [poll, handle]);

  useEffect(() => {
    if (phase !== "live") return;
    const started = Date.now();
    const t = window.setInterval(() => setSecs(Math.floor((Date.now() - started) / 1000)), 500);
    return () => window.clearInterval(t);
  }, [phase]);

  const finish = useCallback((h: "call" | "replay", wasCapped = false) => {
    steer.current = false;
    window.clearTimeout(focusTimer.current);
    setHow(h);
    setCapped(wasCapped);
    setPhase("done");
    latest.current.onFinale("done");
    latest.current.town()?.focus(null);
    sfx.open();
  }, []);

  // ---------- live call ----------
  const call = async () => {
    const my = attempts.current.begin();
    const current = () => alive.current && attempts.current.isCurrent(my);
    steer.current = true;
    setError(null);
    setPrompts(initialPrompts());
    setUsed([]);
    setSecs(0);
    setMuted(false);
    setShowPad(false);
    setPadHidden(false);
    setPoll(null);
    setPhase("starting");
    const vid = getVisitorId();
    const st = await api.status(vid).catch(() => null);
    if (!current()) return;
    if (st?.resting) return setPhase("resting");
    if (st?.voice_allowed === false) return setPhase("capped");
    let session: Awaited<ReturnType<typeof api.start>>;
    try {
      session = await api.start(vid);
    } catch (e) {
      if (!current()) return;
      if (e instanceof VisitorApiError && e.status === 429) return setPhase("resting");
      setError("The AI Agent is not available right now. Try again, or watch a recorded call.");
      return setPhase("recap");
    }
    if (!current()) return;
    if (session.voice_allowed === false) return setPhase("capped");
    const token = session.token;
    setAccount(session.account_number || "1001");
    pollStopAt.current = Infinity;
    setPoll({ vid, attempt: my });
    setPhase("checking");
    let wasLive = false;
    let mine: VoiceCall | null = null;
    const placed = await placeCall({
      alive: current,
      check: checkMicrophone,
      connect: () => {
        setPhase("connecting");
        latest.current.onFinale("calling");
        return connectVoice(token, {
          onLive: () => {
            if (!current()) return;
            wasLive = true;
            setPhase("live");
            glow(["relay"]);
          },
          onEnd: (info) => {
            if (mine && callRef.current === mine) callRef.current = null;
            // A stale attempt (hung up before the answer, or replaced) changes nothing on screen.
            if (!current() || leaving.current) return;
            pollStopAt.current = Date.now() + POLL_AFTER_CALL_MS;
            if (info.mic) {
              latest.current.onFinale("ready");
              setPhase("nomic");
            } else if (wasLive) finish("call", !!info.capped);
            else {
              latest.current.onFinale("ready");
              setError(info.error ?? "The call did not connect. Please try again.");
              setPhase("recap");
            }
          },
        });
      },
    });
    if (placed.cancelled || !current()) {
      placed.call?.disconnect();
      return;
    }
    if (placed.mic !== "ok") {
      setPoll(null);
      return setPhase("nomic");
    }
    mine = placed.call;
    callRef.current = placed.call;
  };

  /** Hang up: a live call ends normally (completion screen); before the answer it quietly goes back to the recap. */
  const hangUp = () => {
    if (phase === "live" && callRef.current) {
      callRef.current.disconnect();
      return;
    }
    attempts.current.cancel();
    const c = callRef.current;
    callRef.current = null;
    c?.disconnect();
    pollStopAt.current = Date.now();
    setPoll(null);
    latest.current.onFinale("ready");
    setPhase("recap");
  };

  // ---------- recorded call ----------
  const replay = async () => {
    // Live events must not mix into the recording.
    pollStopAt.current = Date.now();
    setPoll(null);
    steer.current = true;
    setError(null);
    setPrompts(initialPrompts());
    setUsed([]);
    setLines([]);
    setPhase("replay");
  };

  useEffect(() => {
    if (phase !== "replay") return;
    let stop = false;
    const timers: number[] = [];
    (async () => {
      const [events, transcript] = await Promise.all([
        getList<CaptureEvent>(`${CAPTURE}/events.json`, "events"),
        getList<CaptureLine>(`${CAPTURE}/transcript.json`, "items"),
      ]);
      if (stop) return;
      if (!events.length) {
        setError("The recorded call could not be loaded.");
        setPhase("recap");
        return;
      }
      const sched = replaySchedule(events, transcript);
      for (const item of sched) {
        timers.push(window.setTimeout(() => {
          if (item.event) handle(item.event);
          const ln = item.line;
          if (ln && ln.text.trim()) setLines((l) => [...l.slice(-1), { speaker: ln.speaker, text: ln.text }]);
        }, item.at + 600));
      }
      const end = (sched[sched.length - 1]?.at ?? 0) + 3000;
      timers.push(window.setTimeout(() => finish("replay"), end));
    })();
    return () => {
      stop = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [phase, handle, finish]);

  // ---------- keys ----------
  const inCall = phase === "starting" || phase === "checking" || phase === "connecting" || phase === "live";
  useEffect(() => {
    if (inCall) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") latest.current.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inCall]);

  // On the completion screen every building the call used glows for a while.
  useEffect(() => {
    if (phase !== "done") return;
    const t = window.setTimeout(() => used.forEach((z) => latest.current.town()?.light(z, 20_000)), 300);
    return () => window.clearTimeout(t);
    // only when the screen opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const cur = currentPrompt(prompts);
  const checklist = (
    <ol className="lt-prompts" aria-label="What to do on the call">
      {FINALE_PROMPTS.map((p, i) => (
        <li key={p.id} className={prompts.done.includes(p.id) ? "lt-prompt-done" : i === cur ? "lt-prompt-now" : ""}>
          {p.text}
        </li>
      ))}
    </ol>
  );

  if (state.finale === "locked") {
    return (
      <div className="lt-card lt-phone" role="dialog" aria-label="Phone box">
        <h2>The phone box</h2>
        <p>Open every gate along the road first. Then the phone box connects you to the AI Agent.</p>
        <button type="button" className="lt-link" onClick={onClose}>Back to town</button>
      </div>
    );
  }

  if (phase === "recap" || phase === "nomic" || phase === "resting" || phase === "capped") {
    return (
      <div className="lt-card lt-phone lt-phone-wide" role="dialog" aria-label="Phone box">
        <h2>{phase === "recap" ? "Ready to call the AI Agent" : "Watch a recorded call"}</h2>
        {phase === "recap" ? (
          <>
            <p>Here is what you learned on the way. Every part is about to work together in one call.</p>
            <ul className="lt-recap">
              {ZONES.map((z) => (
                <li key={z.id}>
                  <strong>{z.building}</strong>
                  <span>{RECAP[z.id]}</span>
                </li>
              ))}
            </ul>
            {error ? <p className="lt-warn" role="status">{error}</p> : null}
            <div className="lt-row">
              <button type="button" className="lt-go" onClick={() => void call()} autoFocus>
                {state.finale === "done" ? "Call the AI Agent again" : "Call the AI Agent"}
              </button>
              <button type="button" className="lt-link" onClick={() => void replay()}>Watch a recorded call instead</button>
              <button type="button" className="lt-link" onClick={onClose}>Back to town</button>
            </div>
            <p className="lt-small">
              You are the Customer. For this demo the live AI Agent is set up as a clinic receptionist. Your browser
              asks for the microphone, and the call ends on its own after 5 minutes.
            </p>
          </>
        ) : (
          <>
            <p className="lt-warn" role="status">{phase === "nomic" ? FINALE_COPY.noMic : phase === "capped" ? FINALE_COPY.paused : FINALE_COPY.resting}</p>
            <p>The town lights up the same way as the recording plays.</p>
            <div className="lt-row">
              <button type="button" className="lt-go" onClick={() => void replay()} autoFocus>Watch a recorded call</button>
              {phase === "nomic" ? (
                <button type="button" className="lt-link" onClick={() => void call()}>Try the microphone again</button>
              ) : null}
              <button type="button" className="lt-link" onClick={onClose}>Back to town</button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (phase === "done") {
    return (
      <div className="lt-card lt-phone lt-phone-wide lt-done" role="dialog" aria-label="You finished RelayQuest">
        <h2>{how === "call" ? "You called the AI Agent!" : "You watched the call!"}</h2>
        <p>
          {how === "call"
            ? "Every building your call used lit up along the lake. That is a whole Twilio AI Agent, working in one call."
            : "Every building the call used lit up along the lake. That is a whole Twilio AI Agent, working in one call."}
          {capped ? ` ${FINALE_COPY.capped}` : ""}
        </p>
        <ul className="lt-lit-list" aria-label="Buildings the call used">
          {ZONES.map((z) => (
            <li key={z.id} className={used.includes(z.id) ? "lt-lit-on" : ""}>
              <strong>{z.building}</strong> <span>{z.component}</span>
            </li>
          ))}
        </ul>
        {state.badges.length ? (
          <div className="lt-done-badges" aria-label="Your badges">
            {state.badges.map((b) => (
              <span key={b} className="lt-badge"><span className="lt-badge-icon" aria-hidden />{b}</span>
            ))}
          </div>
        ) : null}
        {how === "call" ? <p className="lt-small">{FINALE_COPY.memory}</p> : null}
        <div className="lt-row">
          <Link className="lt-go" href="/twilio/architecture">See the whole build</Link>
          <Link className="lt-link" href="/twilio">Back to the start</Link>
          <button type="button" className="lt-link" onClick={onClose}>Back to town</button>
        </div>
        <p className="lt-credit">{CREDIT} Town tiles by Kenney (kenney.nl), CC0.</p>
      </div>
    );
  }

  if (phase === "replay") {
    return (
      <div className="lt-card lt-call" role="dialog" aria-label="Recorded call">
        <div className="lt-call-status"><span className="lt-live-dot lt-live-on" aria-hidden /> A recorded run of this demo</div>
        <div className="lt-lines" aria-live="polite">
          {lines.length === 0 ? <p className="lt-small">The AI Agent answers the phone…</p> : null}
          {lines.map((l, i) => (
            <p key={`${i}-${l.text}`} className={l.speaker === "patient" ? "lt-line-maria" : "lt-line-ava"}>
              <strong>{SPEAKER[l.speaker] ?? "Customer"}:</strong> {l.text}
            </p>
          ))}
        </div>
        <p className="lt-small">Front desk lines shown from the flow&rsquo;s script.</p>
        {checklist}
        <div className="lt-row">
          <button type="button" className="lt-next" onClick={() => finish("replay")}>Skip to the end</button>
          <button type="button" className="lt-link" onClick={onClose}>Back to town</button>
        </div>
      </div>
    );
  }

  // starting, checking, connecting, live: the controls sit on the lake, the prompts stay in the card.
  const padVisible = phase === "live" && (showPad || (prompts.keypad && !padHidden));
  return (
    <>
      <CallControls
        className="lt-callbar"
        live={phase === "live"}
        secs={secs}
        maxS={MAX_CALL_S}
        call={getCall}
        micMuted={muted}
        onMicMuted={(on) => { callRef.current?.mute(on); setMuted(on); }}
        onHangUp={hangUp}
        keypad={{ open: padVisible, onToggle: () => { setShowPad(!padVisible); setPadHidden(padVisible); } }}
      />
      <div className="lt-card lt-call" role="dialog" aria-label="Call with the AI Agent" aria-live="polite">
        <div className="lt-call-status">
          <span className={`lt-live-dot${phase === "live" ? " lt-live-on" : ""}`} aria-hidden />
          {phase === "live"
            ? "On a call with the AI Agent"
            : phase === "checking"
              ? "Waiting for the microphone. Choose Allow in your browser."
              : "Connecting to the AI Agent…"}
        </div>
        {phase === "live" ? (
          <p className="lt-prompt-big" data-testid="finale-prompt">
            {cur >= 0 ? FINALE_PROMPTS[cur].text : FINALE_COPY.allDone}
          </p>
        ) : null}
        {padVisible ? (
          <div className="lt-pad">
            <p className="lt-small">{FINALE_COPY.keypad}</p>
            <Keypad accountNumber={account} onDigit={(d) => callRef.current?.sendDigits(d)} />
          </div>
        ) : (
          checklist
        )}
      </div>
    </>
  );
}
