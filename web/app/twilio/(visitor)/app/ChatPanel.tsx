"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VisitorStart } from "@/lib/visitor-api";
import type { Suggestion } from "./suggest";

// Chat with Ava through the visitor's own Conversation. The Conversations JS SDK (3.0.1) is loaded by dynamic import.
// Client events and methods checked against @twilio/conversations builds/lib.d.ts (initialized, initFailed,
// tokenExpired, getConversationBySid, messageAdded, sendMessage) and https://www.twilio.com/docs/conversations/sdk-overview.
// The backend webhook answers each visitor message as the author "Ava".

export type ChatMsg = { id: string; who: "you" | "ava"; text: string; /** said on a call, not typed */ voice?: boolean };
export type ChatStatus = "connecting" | "ready" | "failed" | "expired";

/** How long the panel waits for Ava before offering a way forward. */
export const REPLY_WAIT_MS = 20_000;

/** onAvaReply gets the round trip this browser measured: message sent to Ava's reply shown (null if unknown). */
type Hooks = { onAvaReply?: (roundTripMs: number | null) => void };

export function useChat(session: VisitorStart | null, hooks: Hooks) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [status, setStatus] = useState<ChatStatus>("connecting");
  const [waiting, setWaiting] = useState(false);
  const [stalled, setStalled] = useState(false);
  const sendRef = useRef<((t: string) => Promise<void>) | null>(null);
  const hooksRef = useRef(hooks);
  const waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef("");
  const sentAt = useRef<number | null>(null);
  // A new session (a restarted chat) starts with an empty log.
  const [forSession, setForSession] = useState(session);
  if (forSession !== session) {
    setForSession(session);
    setMessages([]);
    setStatus("connecting");
    setWaiting(false);
    setStalled(false);
  }
  useEffect(() => {
    hooksRef.current = hooks;
  });

  useEffect(() => {
    if (!session) return;
    let closed = false;
    let client: { shutdown: () => Promise<void> } | null = null;
    const seen = new Set<string>();
    const add = (m: { sid: string; author: string | null; body: string | null }, live: boolean) => {
      if (closed || seen.has(m.sid)) return;
      seen.add(m.sid);
      const who = m.author === session.identity ? "you" : "ava";
      setMessages((prev) => [...prev, { id: m.sid, who, text: m.body ?? "" }]);
      if (who === "ava" && live) {
        setWaiting(false);
        setStalled(false);
        if (waitTimer.current) clearTimeout(waitTimer.current);
        const ms = sentAt.current === null ? null : performance.now() - sentAt.current;
        sentAt.current = null;
        hooksRef.current.onAvaReply?.(ms);
      }
    };
    (async () => {
      try {
        const { Client } = await import("@twilio/conversations");
        if (closed) return;
        const c = new Client(session.token);
        client = c;
        await new Promise<void>((resolve, reject) => {
          c.on("initialized", () => resolve());
          c.on("initFailed", () => reject(new Error("init failed")));
          setTimeout(() => reject(new Error("init timeout")), 20_000);
        });
        c.on("tokenExpired", () => !closed && setStatus("expired"));
        const conv = await c.getConversationBySid(session.conversation_sid);
        if (closed) return;
        conv.on("messageAdded", (m) => add(m, true));
        for (const m of (await conv.getMessages(50)).items) add(m, false);
        sendRef.current = async (text: string) => {
          await conv.sendMessage(text);
        };
        if (!closed) setStatus("ready");
      } catch {
        if (!closed) setStatus("failed");
      }
    })();
    return () => {
      closed = true;
      sendRef.current = null;
      if (waitTimer.current) clearTimeout(waitTimer.current);
      void client?.shutdown().catch(() => undefined);
    };
  }, [session]);

  const send = useCallback(async (text: string): Promise<boolean> => {
    const t = text.trim().slice(0, 500);
    if (!t || !sendRef.current) return false;
    sentAt.current = performance.now();
    try {
      await sendRef.current(t);
    } catch {
      return false;
    }
    lastSent.current = t;
    setWaiting(true);
    setStalled(false);
    if (waitTimer.current) clearTimeout(waitTimer.current);
    waitTimer.current = setTimeout(() => setStalled(true), REPLY_WAIT_MS);
    return true;
  }, []);
  /** Send the last message again (a new message, so the webhook answers it afresh). */
  const resend = useCallback(async (): Promise<boolean> => (lastSent.current ? send(lastSent.current) : false), [send]);

  return { messages, status, waiting, stalled, send, resend };
}

type PanelProps = {
  messages: ChatMsg[];
  status: ChatStatus;
  waiting: boolean;
  stalled: boolean;
  onRestart: () => void;
  onResend?: () => void;
};

/** The conversation log. The composer is separate so voice mode can keep the log on screen. */
export function ChatLog({ messages, status, waiting, stalled, onRestart, onResend }: PanelProps) {
  const endRef = useRef<HTMLDivElement>(null);
  const lastText = messages[messages.length - 1]?.text; // a call line grows while Ava speaks
  useEffect(() => {
    const el = endRef.current?.parentElement;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastText, waiting, stalled]);
  return (
    <div className="cl-log" role="log" aria-live="polite" aria-label="Conversation with Ava">
      {status === "connecting" && messages.length === 0 ? <p className="cl-log-note">Connecting you to Ava&hellip;</p> : null}
      {messages.map((m) => (
        <div key={m.id} className={`cl-msg ${m.who === "you" ? "cl-msg-you" : "cl-msg-ava"} ${m.voice ? "cl-msg-voice" : ""}`}>
          <span className="cl-msg-who">{m.who === "you" ? "You" : "Ava"}{m.voice ? " \u00b7 on the call" : ""}</span>
          <p className="cl-msg-text">{m.text}</p>
        </div>
      ))}
      {waiting && !stalled ? (
        <p className="cl-typing" aria-label="Ava is typing">
          Ava is typing<span className="cl-dots" aria-hidden="true"><i /><i /><i /></span>
        </p>
      ) : null}
      {stalled ? (
        <div className="cl-log-warn" role="status">
          Ava is taking longer than usual.{" "}
          {onResend ? (
            <>
              <button type="button" className="cl-linkbtn" onClick={onResend}>
                Send again
              </button>{" "}
              or{" "}
            </>
          ) : null}
          <button type="button" className="cl-linkbtn" onClick={onRestart}>
            Start a new chat
          </button>
        </div>
      ) : null}
      {status === "failed" || status === "expired" ? (
        <div className="cl-log-warn" role="status">
          {status === "failed" ? "The chat could not connect." : "This chat session has expired."}{" "}
          <button type="button" className="cl-linkbtn" onClick={onRestart}>
            Start a new chat
          </button>
        </div>
      ) : null}
      <div ref={endRef} />
    </div>
  );
}

export function ChatComposer({
  draft,
  setDraft,
  onSend,
  disabled,
}: {
  draft: string;
  setDraft: (s: string) => void;
  onSend: (text: string) => Promise<boolean>;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || disabled || !draft.trim()) return;
    setBusy(true);
    const ok = await onSend(draft);
    setBusy(false);
    if (ok) setDraft("");
  };
  return (
    <form
      className="cl-composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor="chat-input" className="cl-sr">
        Message Ava
      </label>
      <input
        id="chat-input"
        className="cl-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={disabled ? "Connecting..." : "Type a message to Ava"}
        autoComplete="off"
        maxLength={500}
        disabled={disabled}
      />
      <button type="submit" className="cl-btn cl-btn-primary" disabled={disabled || busy || !draft.trim()}>
        Send
      </button>
    </form>
  );
}

/** Suggested replies: tap to send. The row follows the conversation (see suggest.ts). */
export function SuggestionRow({
  items,
  disabled,
  onSend,
  onVoice,
}: {
  items: Suggestion[];
  disabled: boolean;
  onSend: (text: string) => void;
  onVoice: () => void;
}) {
  return (
    <div className="cl-suggest" data-tour="suggest" role="group" aria-labelledby="suggest-h">
      <p id="suggest-h" className="cl-suggest-k">Tap to reply</p>
      {items.map((s) => (
        <button
          key={s.text}
          type="button"
          className={`cl-bubble ${s.kind === "voice" ? "cl-bubble-voice" : ""}`}
          data-tour={s.kind === "voice" ? "voice-bubble" : undefined}
          disabled={disabled && s.kind === "send"}
          onClick={() => (s.kind === "voice" ? onVoice() : onSend(s.text))}
        >
          {s.text}
        </button>
      ))}
    </div>
  );
}
