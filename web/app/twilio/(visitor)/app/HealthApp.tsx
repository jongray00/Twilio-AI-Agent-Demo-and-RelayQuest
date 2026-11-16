"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Spotlight, initialTour, isFinished, loadTour, saveTour, tourReducer, type TourAction, type TourState } from "@/components/tour";
import { getVisitorId } from "@/lib/visitor-id";
import { visitorApi, VisitorApiError, type VisitorCallTranscript, type VisitorEventRow, type VisitorHandoff, type VisitorStart } from "@/lib/visitor-api";
import { deskPhase, type DeskPhase } from "./bridge";
import { ChatComposer, ChatLog, SuggestionRow, useChat, type ChatMsg } from "./ChatPanel";
import { startsTurn } from "./codemap";
import { captionFor, edgesFor, LIT_MS, type FlowEdgeId } from "./flow";
import { FlowDiagram } from "./FlowDiagram";
import { initialLatency, latencyReducer, type LatencyState } from "./latency";
import { PageChrome } from "../PageChrome";
import { RestingView } from "./RestingView";
import { STEPS, stepVisible } from "./steps";
import { StatusTray } from "./StatusTray";
import { callStage, chatSuggestions, SCENARIOS, spokenSuggestions } from "./suggest";
import { PhoneIcon, VoicePanel, type CallState } from "./VoicePanel";

const api = visitorApi("/twilio/visitor");
const ARCH_HREF = "/twilio/architecture";
const POLL_MS = 1500;
/** Studio and status events carry Twilio's own timestamps and can land slightly in the past, so each poll looks back. */
const LOOKBACK_MS = 60_000;

type Phase = "loading" | "ready" | "resting" | "unavailable";
type Mode = "chat" | "voice";

/** A saved guide from an older version of this page (other step ids) starts over. */
function restoreGuide(): TourState | null {
  const t = loadTour();
  if (!t) return null;
  const ids = new Set(STEPS.map((s) => s.id));
  return t.done.every((id) => ids.has(id) || id === "architecture") ? t : null;
}

const ChatIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
    <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-4 3.5V17H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" fill="currentColor" />
  </svg>
);

export function HealthApp() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [restingWhy, setRestingWhy] = useState<"rest" | "busy">("rest");
  const [visitorId, setVisitorId] = useState<string | null>(null);
  const [session, setSession] = useState<VisitorStart | null>(null);
  const [mode, setMode] = useState<Mode>("chat");
  const [voiceOk, setVoiceOk] = useState(true);
  const [tour, setTour] = useState<TourState>(initialTour);
  const tourRef = useRef<TourState>(tour);
  const [litAt, setLitAt] = useState<Partial<Record<FlowEdgeId, number>>>({});
  const [now, setNow] = useState(0);
  const [caption, setCaption] = useState<string | null>(null);
  const [latency, setLatency] = useState<LatencyState>(initialLatency);
  const [verified, setVerified] = useState(false);
  const [verifiedAt, setVerifiedAt] = useState(0);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [confirmedAt, setConfirmedAt] = useState(0);
  const [handoffAsked, setHandoffAsked] = useState(false);
  const [handoffAt, setHandoffAt] = useState(0);
  const [handoff, setHandoff] = useState<VisitorHandoff | null>(null);
  const [desk, setDesk] = useState<DeskPhase>("none");
  const [callState, setCallState] = useState<CallState>("idle");
  const [call, setCall] = useState({ offered: false, held: false });
  const [draft, setDraft] = useState("");
  const [narrow, setNarrow] = useState(false);
  const [callout, setCallout] = useState(false);
  const [autoCall, setAutoCall] = useState(false);
  /** A scenario chip tapped on the Voice tab: shown first in the call's "Try saying" line. */
  const [sayPick, setSayPick] = useState<string | null>(null);
  /** The current or last call, as transcript lines for the chat window. */
  const [callLog, setCallLog] = useState<VisitorCallTranscript | null>(null);
  /** How many Ava replies there were when the visitor closed the voice banner: it comes back after the next one. */
  const [ctaClosedAt, setCtaClosedAt] = useState(-1);

  // ---------- guide ----------
  const dispatch = useCallback((a: TourAction) => {
    const next = tourReducer(STEPS, tourRef.current, a);
    if (next === tourRef.current) return;
    tourRef.current = next;
    saveTour(next);
    setTour(next);
  }, []);
  useEffect(() => {
    dispatch({ kind: "restore", state: restoreGuide() });
  }, [dispatch]);

  // ---------- start ----------
  const begin = useCallback(async (vid: string) => {
    setPhase("loading");
    try {
      const st = await api.status(vid).catch(() => null);
      if (st?.resting) {
        setRestingWhy("rest");
        setPhase("resting");
        return;
      }
      const s = await api.start(vid);
      setSession(s);
      setVoiceOk(s.voice_allowed !== false);
      setPhase("ready");
      setLitAt((prev) => ({ ...prev, "e-token": Date.now() })); // the Access Token was minted for this page
      setCaption("Signed in: Access Token with ChatGrant and VoiceGrant");
    } catch (e) {
      if (e instanceof VisitorApiError && e.status === 429) {
        setRestingWhy(e.code === "resting" ? "rest" : "busy");
        setPhase("resting");
      } else setPhase("unavailable");
    }
  }, []);

  useEffect(() => {
    const vid = getVisitorId();
    let forced = false;
    try {
      forced = new URLSearchParams(window.location.search).get("resting") === "1";
    } catch {
      /* ignore */
    }
    // Deferred so the first paint is the loading state, then the network work starts.
    const t = window.setTimeout(() => {
      setVisitorId(vid);
      if (forced) setPhase("resting");
      else void begin(vid);
    }, 0);
    return () => window.clearTimeout(t);
  }, [begin]);

  // ---------- events ----------
  const handle = useCallback(
    (e: VisitorEventRow) => {
      const t = Date.now();
      const edges = edgesFor(e);
      const turn = startsTurn(e); // the diagram shows only the latest turn
      if (edges.length || turn) {
        setLitAt((prev) => {
          const next = turn ? {} : { ...prev };
          edges.forEach((id) => (next[id] = t));
          return next;
        });
      }
      const line = captionFor(e);
      if (line) setCaption(line);
      setLatency((l) => latencyReducer(l, e));
      const display = typeof e.payload?.display === "string" ? (e.payload.display as string) : null;
      switch (e.type) {
        case "verify.simulated":
          setVerified(true);
          setVerifiedAt(t);
          break;
        case "booking.confirmed":
        case "appointment.rescheduled":
        case "appointment.booked":
          if (display) {
            setConfirmed(display);
            setConfirmedAt(t);
          }
          break;
        case "handoff.requested":
          setHandoffAsked(true);
          setHandoffAt(t);
          break;
        case "tool.called":
          if (e.label === "find_slots") setCall((c) => ({ ...c, offered: true }));
          if (e.label === "hold_slot") setCall((c) => ({ ...c, held: true }));
          break;
      }
      setDesk((d) => deskPhase(d, e));
      dispatch({ kind: "event", type: e.type });
    },
    [dispatch],
  );

  useEffect(() => {
    if (phase !== "ready" || !visitorId || !session) return;
    let stop = false;
    const seen = new Set<number>();
    let newest = 0;
    let baseline = true; // the first read only records what already happened before this page view
    let timer: number | undefined;
    const tick = async () => {
      if (document.hidden) {
        // A background tab does not poll; the next visible tick catches up through the lookback.
        if (!stop) timer = window.setTimeout(tick, POLL_MS);
        return;
      }
      try {
        const since = newest ? new Date(newest - LOOKBACK_MS).toISOString() : undefined;
        const rows = await api.events(visitorId, since);
        if (stop) return;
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
        /* a missed poll is retried on the next tick */
      }
      if (!stop) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [phase, visitorId, session, handle]);

  // The front desk summary is fetched once a handoff is reported (it may take a moment to be written).
  useEffect(() => {
    if (!handoffAsked || !visitorId) return;
    let stop = false;
    (async () => {
      // Keeps trying until the summary is there or the page goes away: 1.5 s, doubling, at most 15 s apart.
      for (let wait = 1500; !stop; wait = Math.min(wait * 2, 15_000)) {
        try {
          const h = await api.handoff(visitorId);
          if (h) {
            if (!stop) setHandoff(h);
            return;
          }
        } catch {
          /* retry */
        }
        await new Promise((r) => setTimeout(r, wait));
      }
    })();
    return () => {
      stop = true;
    };
  }, [handoffAsked, visitorId]);

  // On a phone the guide's bubbles sit above their targets, so the composer below them stays free.
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023.98px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const guideSteps = useMemo(() => (narrow ? STEPS.map((s) => (s.id === "diagram" ? { ...s, target: "architecture-link" } : { ...s, placement: "above" as const })) : STEPS), [narrow]);

  // The lit state fades on a clock.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(t);
  }, []);

  // ---------- chat ----------
  const chat = useChat(session, {
    onAvaReply: (ms) => {
      if (ms !== null) setLatency((l) => latencyReducer(l, { type: "browser.roundtrip", ms }));
    },
  });
  const sendChat = useCallback(
    async (text: string) => {
      const ok = await chat.send(text);
      if (ok) dispatch({ kind: "event", type: "visitor.sent" });
      return ok;
    },
    [chat, dispatch],
  );
  const restartChat = useCallback(() => {
    if (!visitorId) return;
    setSession(null);
    void begin(visitorId);
  }, [visitorId, begin]);

  const lastAva = useMemo(() => [...chat.messages].reverse().find((m) => m.who === "ava")?.text ?? "", [chat.messages]);
  const avaReplies = useMemo(() => chat.messages.filter((m) => m.who === "ava").length, [chat.messages]);
  // A chat exchange has run its course when Ava has answered something the visitor said and is not in the
  // middle of a task (offering times, holding a slot, asking to confirm).
  const lastWho = chat.messages[chat.messages.length - 1]?.who;
  const youSent = chat.messages.some((m) => m.who === "you");
  // Ava ending on a question ("Do you want a new day or time?") is still mid-task: the voice banner waits.
  const midTask = /\?\s*$/.test(lastAva) || /\n\s*1\.|which (one|time)|should i|shall i|would you like me to|go ahead|keep the current/i.test(lastAva);
  const settled = youSent && !chat.waiting && lastWho === "ava" && !midTask;
  const showCta = mode === "chat" && voiceOk && avaReplies > ctaClosedAt && (!!confirmed || handoffAsked || settled);
  const inCall = callState === "checking" || callState === "connecting" || callState === "live";
  const chatReady = !!session && chat.status === "ready";

  // During a call, poll the transcript once a second so the chat window fills in as the caller and Ava speak.
  // One last read after the call ends picks up the final turn.
  useEffect(() => {
    if (!visitorId || mode !== "voice" || (!inCall && callState !== "ended")) return;
    let stop = false;
    // The greeting lives in the server's call state, gone once the call ends: keep the one already shown.
    const read = () => api.callTranscript(visitorId).then((t) => {
      if (!stop) setCallLog((prev) => (prev && prev.call_sid === t.call_sid && !t.greeting ? { ...t, greeting: prev.greeting } : t));
    }).catch(() => undefined);
    void read();
    if (!inCall) return () => { stop = true; };
    const timer = window.setInterval(read, 1000);
    return () => { stop = true; window.clearInterval(timer); };
  }, [visitorId, mode, inCall, callState]);
  const callLines = useMemo<ChatMsg[]>(() => {
    if (!callLog?.call_sid) return [];
    const sid = callLog.call_sid;
    const out: ChatMsg[] = [];
    if (callLog.greeting) out.push({ id: `${sid}-g`, who: "ava", text: callLog.greeting, voice: true });
    for (const t of [...callLog.turns, ...(callLog.live ? [callLog.live] : [])]) {
      if (t.caller) out.push({ id: `${sid}-${t.turn}-you`, who: "you", text: t.caller, voice: true });
      if (t.ava) out.push({ id: `${sid}-${t.turn}-ava`, who: "ava", text: t.ava, voice: true });
    }
    return out;
  }, [callLog]);

  // A finished call may have used the visitor's last call for the hour.
  useEffect(() => {
    if (callState !== "ended" || !visitorId) return;
    void api.status(visitorId).then((st) => {
      if (st.voice_allowed === false) setVoiceOk(false);
    }).catch(() => undefined);
  }, [callState, visitorId]);

  const toVoice = useCallback((call = false) => {
    if (!voiceOk) return;
    setAutoCall(call);
    setMode("voice");
    dispatch({ kind: "event", type: "mode.voice" });
  }, [voiceOk, dispatch]);

  const suggestions = useMemo(
    () => chatSuggestions({ lastAva, confirmed: !!confirmed, handoff: handoffAsked, voiceOk }),
    [lastAva, confirmed, handoffAsked, voiceOk],
  );
  const say = useMemo(
    () => spokenSuggestions(callStage({ ...call, confirmed: !!confirmed, handoff: handoffAsked })),
    [call, confirmed, handoffAsked],
  );

  if (phase === "resting") return (<><PageChrome page="app" /><RestingView why={restingWhy} /></>);

  const currentVisit = session ? session.visits?.[0]?.display ?? "None upcoming" : undefined;
  const stepId = isFinished(STEPS, tour) ? null : STEPS[tour.index]?.id ?? null;
  const showGuide = phase === "ready" && stepVisible(stepId, { avaReplies, waiting: chat.waiting, confirmed: !!confirmed, handoff: handoffAsked, mode, voiceOk });
  const fresh = (t: number) => now - t < LIT_MS;

  return (
    <div className="cl-app cl-app-live">
      <PageChrome page="app" />
      <div className="cl-app-head">
        <h1 className="cl-app-title">Lakeshore Health App</h1>
        <p className="cl-app-sub">
          Chat or talk with Ava, the clinic&rsquo;s AI receptionist, and watch each turn light up the build.{" "}
          <span className="cl-app-who">{session ? "Signed in as a synthetic patient." : "Signing you in as a synthetic patient."}</span>
        </p>
      </div>

      {phase === "unavailable" ? (
        <div className="cl-banner" role="alert">
          <p>Ava is not available right now.</p>
          <div className="cl-row">
            <button type="button" className="cl-btn cl-btn-primary" onClick={() => visitorId && void begin(visitorId)}>
              Try again
            </button>
            <a className="cl-btn" href="?resting=1">
              Watch a recorded run
            </a>
          </div>
        </div>
      ) : null}

      <div className="cl-app-grid">
        <section className="cl-convo" data-tour="chat" aria-label="Conversation with Ava">
          <div className="cl-panel-head cl-convo-head" data-tour="convo-head">
            <span className="cl-avatar" aria-hidden="true">A</span>
            <span className="cl-convo-who">
              <strong>Ava</strong>
              <span>AI receptionist</span>
            </span>
            <div className="cl-switch" role="tablist" aria-label="How to talk to Ava" data-tour="mode-switch">
              {(["chat", "voice"] as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  className={`cl-switch-btn ${mode === m ? "is-on" : ""}`}
                  disabled={(inCall && mode !== m) || (m === "voice" && !voiceOk)}
                  onClick={() => (m === "voice" ? toVoice() : setMode("chat"))}
                >
                  {m === "chat" ? <ChatIcon /> : <PhoneIcon size={18} />}
                  {m === "chat" ? "Chat" : "Voice"}
                </button>
              ))}
            </div>
          </div>
          {!voiceOk ? <p className="cl-voice-note cl-voice-paused" role="status">Voice calls are paused for this visit. Chat still works.</p> : null}
          <StatusTray
            current={currentVisit}
            verified={verified}
            confirmed={confirmed}
            handoffAsked={handoffAsked}
            handoff={handoff}
            inVoice={mode === "voice"}
            onTryVoice={() => toVoice()}
            lit={{ verify: verified && fresh(verifiedAt), confirm: !!confirmed && fresh(confirmedAt), staff: handoffAsked && fresh(handoffAt) }}
          />
          {showCta ? (
            <div className="cl-voice-cta" role="region" aria-label="Try Ava by voice" data-testid="voice-cta">
              <span className="cl-voice-cta-icon" aria-hidden="true"><PhoneIcon size={22} /></span>
              <span className="cl-voice-cta-text">
                <strong>{handoffAsked ? "Hear the handoff on a call" : confirmed ? "Now try it by voice" : "Ask Ava out loud"}</strong>
                <span>Same Ava, on a real call from your browser.</span>
              </span>
              <button type="button" className="cl-btn cl-btn-primary cl-voice-cta-btn" onClick={() => toVoice(true)}>
                <PhoneIcon size={18} /> Call Ava
              </button>
              <button type="button" className="cl-voice-cta-x" aria-label="Dismiss" onClick={() => setCtaClosedAt(avaReplies)}>&times;</button>
            </div>
          ) : null}
          <ChatLog messages={mode === "voice" ? [...chat.messages, ...callLines] : chat.messages} status={phase === "loading" ? "connecting" : chat.status} waiting={chat.waiting} stalled={chat.stalled} onRestart={restartChat} onResend={() => void chat.resend()} />
          <div className="cl-try" role="group" aria-label="Conversations to try">
            <span className="cl-try-k">Try</span>
            {SCENARIOS.map((sc) => (
              <button
                key={sc.say}
                type="button"
                className={`cl-try-chip ${mode === "voice" && sayPick === sc.say ? "is-on" : ""}`}
                title={sc.hint}
                disabled={mode === "chat" && (!chatReady || chat.waiting)}
                onClick={() => (mode === "chat" ? void sendChat(sc.say) : setSayPick(sc.say))}
              >
                {sc.label}
              </button>
            ))}
          </div>
          {mode === "chat" ? (
            <>
              <SuggestionRow items={suggestions} disabled={!chatReady || chat.waiting} onSend={(t) => void sendChat(t)} onVoice={() => toVoice()} />
              <ChatComposer draft={draft} setDraft={setDraft} onSend={sendChat} disabled={!chatReady} />
            </>
          ) : session ? (
            <VoicePanel
              token={session.token}
              accountNumber={session.account_number}
              desk={desk}
              say={sayPick ? [sayPick, ...say.filter((t) => t !== sayPick)] : say}
              autoStart={autoCall}
              buildHref={ARCH_HREF}
              onState={(s) => {
                setCallState(s);
                // Every finished call points at the build it just used.
                if (s === "ended") setCallout(true);
                if (s === "connecting") setCallout(false);
                if (s === "connecting") {
                  setDesk("none");
                  setCall({ offered: false, held: false });
                }
              }}
              onBackToChat={() => {
                setAutoCall(false);
                setMode("chat");
              }}
            />
          ) : (
            <p className="cl-voice-note">Connecting&hellip;</p>
          )}
        </section>

        <div className="cl-app-side">
          <FlowDiagram
            litAt={litAt}
            now={now}
            caption={caption}
            latency={latency}
            mode={mode}
            architectureHref={ARCH_HREF}
            callout={callout}
            onCalloutDismiss={() => setCallout(false)}
            onArchitecture={() => {
              // The architecture page greets a visitor who used this page's guide with its own last step.
              const t = tourRef.current;
              if (!t.done.includes("architecture")) saveTour({ ...t, done: [...t.done, "architecture"] });
            }}
          />
        </div>
      </div>

      {showGuide ? (
        <Spotlight
          steps={guideSteps}
          state={tour}
          dim={false}
          onNext={() => dispatch({ kind: "next" })}
          onSkip={() => dispatch({ kind: "skip" })}
          onHint={() => undefined}
          onTargetClick={(target) => dispatch({ kind: "click", target })}
        />
      ) : null}
    </div>
  );
}
