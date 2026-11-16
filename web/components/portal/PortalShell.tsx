"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { CallConn, ChatConn, ChatMsg, PortalAdapter, PortalInfo, PortalPatient } from "./types";

const PATIENTS: { id: PortalPatient; label: string }[] = [
  { id: "maria", label: "Maria" },
  { id: "james", label: "James" },
];
const CALL_LIMIT_SECONDS = 300;
type CallState = "idle" | "connecting" | "live" | "error";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const reason = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");

/** A mock Lakeshore patient portal: signed-in greeting, upcoming visits, a chat bubble and a Call us button. */
export function PortalShell({ adapter }: { adapter: PortalAdapter }) {
  const [patient, setPatient] = useState<PortalPatient>("maria");
  const [info, setInfo] = useState<PortalInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [chatState, setChatState] = useState<"idle" | "connecting" | "ready" | "error">("idle");
  const [draft, setDraft] = useState("");
  const [call, setCall] = useState<CallState>("idle");
  const [callNote, setCallNote] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [canMute, setCanMute] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const chatRef = useRef<ChatConn | null>(null);
  const callRef = useRef<CallConn | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const epoch = useRef(0);

  const endCall = useCallback((note?: string) => {
    callRef.current?.hangup();
    callRef.current = null;
    setCall("idle");
    setMuted(false);
    setSeconds(0);
    setCallNote(note ?? null);
  }, []);

  const resetSessions = useCallback(() => {
    epoch.current += 1;
    chatRef.current?.close();
    chatRef.current = null;
    callRef.current?.hangup();
    callRef.current = null;
    setMsgs([]);
    setChatState("idle");
    setCall("idle");
    setCallNote(null);
    setMuted(false);
    setSeconds(0);
  }, []);

  useEffect(() => {
    let live = true;
    adapter
      .loadPortal(patient)
      .then((i) => live && (setInfo(i), setLoadError(null)))
      .catch((e) => live && (setInfo(null), setLoadError(reason(e))));
    return () => {
      live = false;
    };
  }, [adapter, patient]);

  useEffect(() => () => {
    chatRef.current?.close();
    callRef.current?.hangup();
  }, []);

  // The call clock, and the automatic hang-up at the limit.
  useEffect(() => {
    if (call !== "live") return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [call]);
  useEffect(() => {
    if (call === "live" && seconds >= CALL_LIMIT_SECONDS) endCall("The call reached its 5 minute limit.");
  }, [call, seconds, endCall]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, chatOpen]);

  const onMessage = useCallback((m: ChatMsg) => {
    setMsgs((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m]));
  }, []);

  const openChat = useCallback(async () => {
    setChatOpen(true);
    if (chatRef.current || chatState === "connecting") return;
    const mine = epoch.current;
    setChatState("connecting");
    try {
      const conn = await adapter.openChat(patient, (m) => mine === epoch.current && onMessage(m));
      if (mine !== epoch.current) return conn.close();
      chatRef.current = conn;
      setChatState("ready");
    } catch (e) {
      if (mine !== epoch.current) return;
      setChatState("error");
      setMsgs((cur) => [...cur, { id: `err-${cur.length}`, who: "note", text: reason(e) }]);
    }
  }, [adapter, patient, chatState, onMessage]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || !chatRef.current) return;
    setDraft("");
    try {
      await chatRef.current.send(text);
    } catch (e) {
      setMsgs((cur) => [...cur, { id: `err-${cur.length}`, who: "note", text: reason(e) }]);
    }
  }, [draft]);

  const startCall = useCallback(async () => {
    const mine = epoch.current;
    setCall("connecting");
    setCallNote(null);
    try {
      const conn = await adapter.startCall(patient, {
        onLive: () => mine === epoch.current && setCall("live"),
        onEnd: (why) => mine === epoch.current && endCall(why),
      });
      if (mine !== epoch.current) return conn.hangup();
      callRef.current = conn;
      setCanMute(!!conn.mute);
    } catch (e) {
      if (mine !== epoch.current) return;
      setCall("error");
      setCallNote(reason(e));
    }
  }, [adapter, patient, endCall]);

  const pick = (p: PortalPatient) => {
    if (p === patient) return;
    resetSessions();
    setInfo(null);
    setPatient(p);
  };

  const busy = call === "connecting" || call === "live";
  return (
    <div className="min-h-dvh bg-[#f6f8f8] text-foreground">
      <header className="border-b border-panel-border bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-3 px-4 py-3">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary text-base font-bold text-white" aria-hidden>L</span>
          <div className="min-w-0">
            <p className="text-base font-semibold text-primary">Lakeshore Family Health</p>
            <p className="text-sm text-muted">{adapter.title}</p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <Link href={adapter.backHref} className="text-sm text-muted underline hover:text-primary">Back to console</Link>
            <p className="text-base font-semibold text-primary">Hi, {info?.firstName ?? PATIENTS.find((p) => p.id === patient)?.label}</p>
            <div className="flex rounded-full bg-panel p-0.5 text-sm font-medium" role="group" aria-label="Signed in as">
              {PATIENTS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === patient}
                  onClick={() => pick(p.id)}
                  className={cn("min-h-11 rounded-full px-3 sm:min-h-8", p.id === patient ? "bg-primary text-white" : "text-foreground hover:bg-white")}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-4xl gap-4 p-4 sm:grid-cols-2 sm:p-6">
        <section aria-label="Upcoming visits" className="rounded-2xl border border-panel-border bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Upcoming visits</h2>
          {loadError ? (
            <p className="mt-3 text-sm text-[#8a3d0d]">{loadError}</p>
          ) : !info ? (
            <p className="mt-3 text-sm text-muted">Loading</p>
          ) : info.visits.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No upcoming visits.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {info.visits.map((v) => (
                <li key={v.display} className="rounded-xl border border-panel-border bg-panel px-3 py-2 text-[15px] text-foreground">{v.display}</li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label="Contact us" className="rounded-2xl border border-panel-border bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Need to move a visit?</h2>
          <p className="mt-3 text-sm text-foreground">Chat with Ava, our AI assistant, or call from this page. This call may be recorded.</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {!busy ? (
              <button type="button" onClick={startCall} className="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-dark">
                Call us
              </button>
            ) : (
              <>
                {canMute && (
                  <button
                    type="button"
                    aria-pressed={muted}
                    disabled={call !== "live"}
                    onClick={() => {
                      callRef.current?.mute?.(!muted);
                      setMuted(!muted);
                    }}
                    className="min-h-11 rounded-full border border-panel-border bg-white px-4 text-sm font-semibold text-primary disabled:opacity-50"
                  >
                    {muted ? "Unmute" : "Mute"}
                  </button>
                )}
                <button type="button" onClick={() => endCall()} className="min-h-11 rounded-full bg-[#b3261e] px-5 text-sm font-semibold text-white">
                  Hang up
                </button>
              </>
            )}
            <p className="text-sm text-muted" role="status" aria-live="polite">
              {call === "connecting" ? "Connecting" : call === "live" ? `On the call ${clock(seconds)}` : ""}
            </p>
          </div>
          {callNote && <p className="mt-3 text-sm text-[#8a3d0d]">{callNote}</p>}
        </section>
      </main>

      {!chatOpen && (
        <button
          type="button"
          aria-label="Open chat"
          onClick={openChat}
          className="fixed bottom-5 right-5 z-20 grid h-14 w-14 place-items-center rounded-full bg-primary text-white shadow-lg hover:bg-primary-dark"
        >
          <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
            <path d="M3 4h14v9H8l-4 3v-3H3z" />
          </svg>
        </button>
      )}
      {chatOpen && (
        <section aria-label="Chat with Ava" className="fixed bottom-5 right-5 z-20 flex h-[min(32rem,calc(100dvh-2.5rem))] w-[min(22rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-panel-border bg-white shadow-xl">
          <div className="flex items-center justify-between bg-primary px-4 py-3 text-white">
            <p className="text-sm font-semibold">Ava, Lakeshore assistant</p>
            <button type="button" aria-label="Close chat" onClick={() => setChatOpen(false)} className="grid h-8 w-8 place-items-center rounded-full hover:bg-primary-dark">
              <svg width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M5 5l10 10M15 5L5 15" /></svg>
            </button>
          </div>
          <div ref={logRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-panel px-3 py-3" aria-live="polite">
            {chatState === "connecting" && <p className="px-2 text-center text-[13px] text-muted">Connecting</p>}
            {msgs.map((m) =>
              m.who === "note" ? (
                <p key={m.id} className="px-2 text-center text-[13px] text-[#8a3d0d]">{m.text}</p>
              ) : (
                <div key={m.id} className={cn("flex", m.who === "patient" ? "justify-end" : "justify-start")}>
                  <p className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[14px] leading-snug shadow-sm", m.who === "patient" ? "rounded-br-sm bg-primary text-white" : "rounded-bl-sm border border-panel-border bg-white text-foreground")}>
                    {m.text}
                  </p>
                </div>
              ),
            )}
          </div>
          <form
            className="flex gap-2 border-t border-panel-border bg-white p-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={500}
              disabled={chatState !== "ready"}
              aria-label="Message"
              placeholder={chatState === "ready" ? "Type a message" : "Chat is not connected"}
              className="min-h-11 min-w-0 flex-1 rounded-full border border-panel-border px-4 text-sm disabled:bg-panel"
            />
            <button type="submit" disabled={chatState !== "ready" || !draft.trim()} className="min-h-11 rounded-full bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50">
              Send
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
