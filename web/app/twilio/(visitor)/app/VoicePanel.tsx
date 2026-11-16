"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { DeskPhase } from "./bridge";
import { CallControls } from "../call-controls/CallControls";
import { Keypad } from "./Keypad";
import { checkMicrophone, connectVoice, MAX_CALL_S, MIC_DENIED_COPY, placeCall, type VoiceCall } from "./voice";

export type CallState = "idle" | "checking" | "connecting" | "live" | "ended" | "no-mic" | "error";

type Props = {
  token: string;
  accountNumber: string;
  /** The front desk part of the call: "gather" shows the keypad, "speaking" tells the visitor to listen. */
  desk: DeskPhase;
  onState?: (s: CallState) => void;
  onBackToChat: () => void;
  /** What to say next, from the call's progress (suggest.ts). Shown, never sent. */
  say: string[];
  /** Places the call as soon as the panel opens (the visitor already pressed a Call Ava button). */
  autoStart?: boolean;
  /** After a call: a link to the page that explains the build the call used. */
  buildHref?: string;
};

export const PhoneIcon = ({ size = 22 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <path d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" fill="currentColor" />
  </svg>
);

/** A small microphone with three bars that follow the input level; static (mid height) under reduced motion. */
function MicLevel({ level, muted, live }: { level: number; muted: boolean; live: boolean }) {
  const [still, setStill] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches), 0);
    return () => window.clearTimeout(t);
  }, []);
  const v = muted || !live ? 0 : Math.min(1, level * 4); // speech sits low on the SDK's 0 to 1 scale
  const h = (k: number) => (still ? 0.5 : Math.max(0.18, Math.min(1, v * (0.7 + k * 0.25))));
  return (
    <span className="cl-miclevel" role="img" aria-label={muted ? "Microphone muted" : "Microphone level"} data-testid="mic-level">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
        <path d="M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        {muted ? <path d="M4 3l16 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /> : null}
      </svg>
      <span className="cl-miclevel-bars" aria-hidden="true">
        {[0, 1, 2].map((k) => (
          <i key={k} style={{ transform: `scaleY(${h(k)})` }} />
        ))}
      </span>
    </span>
  );
}


export function VoicePanel({ token, accountNumber, desk, onState, onBackToChat, say, autoStart, buildHref }: Props) {
  const [state, setState] = useState<CallState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [secs, setSecs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [showPad, setShowPad] = useState(false);
  const [level, setLevel] = useState(0);
  const levelAt = useRef(0);
  const callRef = useRef<VoiceCall | null>(null);
  const onStateRef = useRef(onState);
  useEffect(() => {
    onStateRef.current = onState;
  });

  const go = (s: CallState) => {
    setState(s);
    onStateRef.current?.(s);
  };

  // Count up while live.
  useEffect(() => {
    if (state !== "live") return;
    const started = Date.now();
    const t = window.setInterval(() => setSecs(Math.floor((Date.now() - started) / 1000)), 500);
    return () => window.clearInterval(t);
  }, [state]);

  // Leaving the page, or this panel going away, always hangs up. `alive` also stops a call that would
  // start after the panel is gone (the microphone prompt can still be open when the visitor leaves).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const bye = () => callRef.current?.disconnect();
    window.addEventListener("pagehide", bye);
    return () => {
      alive.current = false;
      window.removeEventListener("pagehide", bye);
      bye();
    };
  }, []);

  const start = async () => {
    setError(null);
    setSecs(0);
    setMuted(false);
    setShowPad(false);
    go("checking");
    const placed = await placeCall({
      alive: () => alive.current,
      check: checkMicrophone,
      connect: () => {
        go("connecting");
        return connectVoice(token, {
          onLive: () => go("live"),
          onVolume: (i) => {
            const t = performance.now();
            if (t - levelAt.current > 90) {
              levelAt.current = t;
              setLevel(i);
            }
          },
          onEnd: (info) => {
            callRef.current = null;
            if (info.mic) go("no-mic");
            else if (info.error) {
              setError(info.error);
              go("error");
            } else go("ended");
          },
        });
      },
    });
    if (placed.cancelled) {
      // The panel left while the browser asked for the microphone: nothing was dialled. Next can keep a left
      // page's state for the Back button, so the panel comes back ready instead of stuck on "Waiting".
      go("idle");
      return;
    }
    if (placed.mic !== "ok") {
      go("no-mic");
      return;
    }
    callRef.current = placed.call;
  };

  // A Call Ava button outside this panel already asked for the call: place it once, on open.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    autoStarted.current = true;
    const t = window.setTimeout(() => void start(), 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  const hangUp = () => {
    callRef.current?.disconnect();
  };

  const padVisible = state === "live" && (desk === "gather" || showPad);

  return (
    <div className="cl-voice" aria-live="polite">
      {state === "idle" || state === "ended" || state === "error" ? (
        <div className="cl-voice-idle cl-voice-start">
          <span className="cl-voice-start-icon" aria-hidden="true"><PhoneIcon size={28} /></span>
          <p className="cl-voice-start-h">{state === "idle" ? "Talk to Ava" : "Call Ava again"}</p>
          {state === "ended" ? (
            <p className="cl-voice-note">
              Call ended. Ava keeps what you said: the call reaches Memory in about a minute and a half.
            </p>
          ) : null}
          {state === "ended" && buildHref ? (
            <Link href={buildHref} className="cl-btn cl-built-btn" data-testid="built-after-call">
              See how that call was built <span aria-hidden="true">&rarr;</span>
            </Link>
          ) : null}
          {state === "error" && error ? <p className="cl-voice-warn">{error}</p> : null}
          {state === "idle" ? (
            <p className="cl-voice-note">
              A real call from your browser. Your browser asks for the microphone; calls end on their own after 5 minutes.
            </p>
          ) : null}
          {state === "idle" && say.length ? (
            <p className="cl-voice-note cl-say-pre">Try saying &ldquo;{say[0]}&rdquo;</p>
          ) : null}
          <button type="button" className="cl-btn cl-btn-primary cl-btn-call" onClick={() => void start()}>
            <PhoneIcon size={20} /> {state === "idle" ? "Call Ava" : "Call again"}
          </button>
        </div>
      ) : null}

      {state === "checking" ? <p className="cl-voice-note">Waiting for the microphone. Choose Allow in your browser.</p> : null}

      {state === "no-mic" ? (
        <div className="cl-voice-idle">
          <p className="cl-voice-warn" role="status">
            {MIC_DENIED_COPY}
          </p>
          <div className="cl-row">
            <button type="button" className="cl-btn cl-btn-primary" onClick={onBackToChat}>
              Continue in chat
            </button>
            <button type="button" className="cl-btn" onClick={() => void start()}>
              Try again
            </button>
          </div>
        </div>
      ) : null}

      {state === "connecting" || state === "live" ? (
        <div className="cl-voice-live">
          <div className="cl-voice-status">
            <span className={`cl-live-dot ${state === "live" ? "is-on" : ""}`} aria-hidden="true" />
            <span>{state === "connecting" ? "Connecting to Ava…" : "On a call with Ava"}</span>
            <MicLevel level={level} muted={muted} live={state === "live"} />
          </div>
          <CallControls
            className="cc-light"
            live={state === "live"}
            secs={secs}
            maxS={MAX_CALL_S}
            call={() => callRef.current}
            micMuted={muted}
            onMicMuted={(on) => {
              callRef.current?.mute(on);
              setMuted(on);
            }}
            onHangUp={hangUp}
            keypad={{ open: padVisible, onToggle: () => setShowPad(!padVisible) }}
          />
          {state === "live" && !padVisible ? (
            <p className="cl-voice-note" data-testid="voice-note">
              {desk === "speaking" ? "Front desk is speaking" : "Speak now. Try saying:"}
            </p>
          ) : null}
          {state === "live" && !padVisible && desk !== "speaking" ? (
            <ul className="cl-say" aria-label="Things to say" data-tour="suggest">
              {say.map((t) => (
                <li key={t} className="cl-say-item">
                  &ldquo;{t}&rdquo;
                </li>
              ))}
            </ul>
          ) : null}
          {padVisible ? (
            <>
              <p className="cl-voice-note" data-testid="voice-note">
                {desk === "gather" ? "Front desk: enter your account number on the keypad" : "Tap a key to send it on the call."}
              </p>
              <Keypad accountNumber={accountNumber} onDigit={(d) => callRef.current?.sendDigits(d)} />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
