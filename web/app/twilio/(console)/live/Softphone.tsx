"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE, type OpsEvent } from "@/lib/ops";
import { cn } from "@/lib/cn";
import { adminHeaders, rejectAdminToken } from "./admin-token";

type Phase = "off" | "connecting" | "ready" | "ringing" | "incall";
type Token = { token: string; identity: string; ttl: number };
// Only the parts of the Voice SDK this card touches, so the dynamic import stays the only dependency on it.
type VoiceCall = { accept: () => void; reject: () => void; disconnect: () => void; on: (ev: string, cb: () => void) => void };
type VoiceDevice = {
  on: (ev: string, cb: (arg?: never) => void) => void;
  register: () => Promise<void>;
  updateToken: (t: string) => void;
  destroy: () => void;
};

async function fetchToken(): Promise<Token> {
  if (!API_BASE) throw new Error("No backend is configured.");
  const r = await fetch(`${API_BASE}/twilio/live/staff-token`, { method: "POST", cache: "no-store", headers: adminHeaders({ "Content-Type": "application/json" }), body: "{}" });
  if (r.status === 401) {
    rejectAdminToken();
    throw new Error("The admin token was not accepted.");
  }
  if (r.status === 404) throw new Error("Live controls are off. Start the backend with LIVE_CONTROLS_ENABLED=1.");
  if (!r.ok) throw new Error(`The token request failed (${r.status}).`);
  return (await r.json()) as Token;
}

type Context = { reason: string; summary: string };

/** The handoff summary comes from a gated endpoint, never from the public event feed. */
function useHandoffContext(handoff: OpsEvent | null, controls: boolean): Context | null {
  const [ctx, setCtx] = useState<Context | null>(null);
  const conv = handoff?.conversation_id ?? null;
  useEffect(() => {
    if (!conv || !controls || !API_BASE) return;
    let alive = true;
    fetch(`${API_BASE}/twilio/live/handoff/${encodeURIComponent(conv)}`, { cache: "no-store", headers: adminHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: Context | null) => {
        if (alive) setCtx(body);
      })
      .catch(() => {
        if (alive) setCtx(null);
      });
    return () => {
      alive = false;
    };
  }, [conv, controls]);
  return conv ? ctx : null;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** "Front desk softphone": registers a Voice SDK client for incoming calls and shows the handoff context when one arrives. */
export function Softphone({ controls, handoff }: { controls: boolean; handoff: OpsEvent | null }) {
  const [phase, setPhase] = useState<Phase>("off");
  const context = useHandoffContext(handoff, controls);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const device = useRef<VoiceDevice | null>(null);
  const call = useRef<VoiceCall | null>(null);

  const stop = useCallback(() => {
    device.current?.destroy();
    device.current = null;
    call.current = null;
    setPhase("off");
  }, []);

  useEffect(() => () => device.current?.destroy(), []);

  useEffect(() => {
    if (phase !== "incall") return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  const goOnDuty = useCallback(async () => {
    setError("");
    setPhase("connecting");
    try {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
      } catch {
        throw new Error("The browser blocked the microphone. Allow it in the address bar, then try again.");
      }
      const first = await fetchToken();
      const { Device } = await import("@twilio/voice-sdk"); // loaded when someone goes on duty
      const d = new Device(first.token, { logLevel: "error" }) as unknown as VoiceDevice;
      device.current = d;
      d.on("tokenWillExpire", () => {
        // Tokens last 600 s; ask for a new one before this one lapses.
        void fetchToken().then((t) => d.updateToken(t.token), () => setError("Could not refresh the token. Go off duty and on again."));
      });
      d.on("incoming", ((c: VoiceCall) => {
        call.current = c;
        setSeconds(0);
        setPhase("ringing");
        const over = () => {
          call.current = null;
          setPhase("ready");
        };
        c.on("cancel", over);
        c.on("disconnect", over);
        c.on("reject", over);
      }) as never);
      d.on("error", ((e: { message?: string }) => setError(e?.message ?? "The softphone reported an error.")) as never);
      await d.register();
      setPhase("ready");
    } catch (e) {
      device.current?.destroy();
      device.current = null;
      setError(e instanceof Error ? e.message : "Could not go on duty.");
      setPhase("off");
    }
  }, []);

  const answer = () => {
    call.current?.accept();
    setPhase("incall");
  };

  return (
    <section className="rounded-lg border border-panel-border bg-white p-3" aria-label="Front desk softphone">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-primary">Front desk softphone</h2>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-semibold",
            phase === "off" ? "bg-[#eceff0] text-[#47585b]" : phase === "ringing" ? "bg-[#fdeede] text-[#8a4a0b]" : "bg-[#e1f3e8] text-[#14663c]",
          )}
        >
          {phase === "off" ? "Off duty" : phase === "connecting" ? "Connecting" : phase === "ready" ? "On duty" : phase === "ringing" ? "Ringing" : `In call ${clock(seconds)}`}
        </span>
        <div className="ml-auto flex gap-2">
          {phase === "off" && (
            <button type="button" onClick={() => void goOnDuty()} disabled={!controls} className="min-h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-white disabled:opacity-50">
              Go on duty
            </button>
          )}
          {(phase === "ready" || phase === "connecting") && (
            <button type="button" onClick={stop} className="min-h-9 rounded-lg border border-panel-border px-3 text-sm font-medium hover:bg-panel">
              Go off duty
            </button>
          )}
          {phase === "ringing" && (
            <>
              <button type="button" onClick={answer} className="min-h-9 rounded-lg bg-[#14663c] px-3 text-sm font-semibold text-white">
                Answer
              </button>
              <button type="button" onClick={() => call.current?.reject()} className="min-h-9 rounded-lg border border-[#9a2a20] px-3 text-sm font-semibold text-[#9a2a20]">
                Decline
              </button>
            </>
          )}
          {phase === "incall" && (
            <button type="button" onClick={() => call.current?.disconnect()} className="min-h-9 rounded-lg bg-[#9a2a20] px-3 text-sm font-semibold text-white">
              Hang up
            </button>
          )}
        </div>
      </div>
      {!controls && phase === "off" && <p className="mt-2 text-sm text-muted">Going on duty needs live controls. Set LIVE_CONTROLS_ENABLED=1 on the backend.</p>}
      {error && (
        <p role="alert" className="mt-2 text-sm text-[#9a2a20]">
          {error}
        </p>
      )}
      <div className="mt-2 rounded-md bg-panel p-2.5 text-sm" aria-live="polite">
        {handoff ? (
          <>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Handoff context</p>
            <p className="mt-0.5 font-medium text-foreground">{(context?.reason ?? String(handoff.payload.reason ?? "handoff")).replaceAll("_", " ")}</p>
            {context?.summary && <p className="mt-1 text-foreground">{context.summary}</p>}
          </>
        ) : (
          <p className="text-muted">When a call is handed to the front desk, its context lands here.</p>
        )}
      </div>
    </section>
  );
}
