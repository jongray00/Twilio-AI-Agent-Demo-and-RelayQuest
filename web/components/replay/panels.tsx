"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import type { OfferStatus, Thread } from "@/lib/threads";
import {
  CALL_STEPS,
  type CallStep,
  type ReplayMessage,
  type ScheduleData,
  type SlotStatus,
  type TranscriptLine,
} from "@/lib/replay";

function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return ref;
}

/** One patient's phone. `messages` must already be that patient's thread only. */
export function PhoneMockup({ messages, tag, patient }: { messages: ReplayMessage[]; tag?: string; patient?: string }) {
  const ref = useStickToBottom(messages.length);
  return (
    <div className="mx-auto flex h-full min-h-[300px] w-full max-w-[290px] flex-col rounded-[2rem] border-[6px] border-[#1b2b2d] bg-white shadow-md">
      <div className="mx-auto mt-1.5 h-1.5 w-16 rounded-full bg-[#1b2b2d]/80" />
      <div className="px-4 pb-2 pt-2 text-center">
        <p className="text-xs font-semibold text-foreground">{tag ?? "Lakeshore Family Health"}</p>
        <p className="text-xs text-muted">{patient ? `Text message · ${patient}'s phone` : "Text message"}</p>
      </div>
      <div ref={ref} className="flex-1 space-y-2 overflow-y-auto bg-panel px-3 py-3" aria-live="polite">
        {messages.length === 0 && <p className="pt-6 text-center text-xs text-muted">No messages yet</p>}
        {messages.map((m, i) => (
          <div key={i} className={cn("flex", m.direction === "inbound" ? "justify-end" : "justify-start")}>
            <p
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-[13px] leading-snug shadow-sm",
                m.direction === "inbound"
                  ? "rounded-br-sm bg-primary text-white"
                  : "rounded-bl-sm border border-panel-border bg-white text-foreground",
              )}
            >
              {m.body}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

const SPEAKER: Record<TranscriptLine["speaker"], string> = {
  patient: "Patient",
  agent: "Agent",
  staff: "Staff",
};

export function TranscriptPanel({ lines, currentIndex }: { lines: TranscriptLine[]; currentIndex: number }) {
  const ref = useStickToBottom(currentIndex);
  return (
    <div ref={ref} className="h-full space-y-2 overflow-y-auto rounded-xl border border-panel-border bg-white p-3" aria-live="polite">
      {lines.length === 0 && <p className="pt-6 text-center text-xs text-muted">Transcript starts with the call</p>}
      {lines.map((l, i) => (
        <div
          key={i}
          className={cn(
            "rounded-lg px-3 py-2 text-[13px] leading-snug transition-colors",
            i === currentIndex ? "bg-accent/15 ring-1 ring-accent/50" : "bg-panel text-foreground/80",
          )}
        >
          <p className={cn("text-xs font-semibold uppercase tracking-wide", l.speaker === "patient" ? "text-muted" : "text-primary")}>
            {SPEAKER[l.speaker]}
          </p>
          <p>{l.text}</p>
        </div>
      ))}
    </div>
  );
}

const SLOT_STYLE: Record<SlotStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-white text-muted border-panel-border" },
  held: { label: "Held", cls: "bg-[#fff4e0] text-[#8a5a00] border-[#e0a43a]" },
  booked: { label: "Booked", cls: "bg-accent/15 text-primary border-accent" },
  offered: { label: "Offered", cls: "bg-[#ece9f7] text-[#4a3d8a] border-[#6b5ba8]" },
  cancelled: { label: "Cancelled", cls: "bg-[#fbe9e7] text-[#a03a2c] border-[#d98b80]" },
};

export function SchedulePanel({
  schedule,
  status,
  labels,
  touched,
  title,
  day,
}: {
  schedule: ScheduleData;
  status: Map<string, SlotStatus>;
  labels?: Map<string, string>;
  touched: Set<string>;
  title: string;
  day?: string;
}) {
  return (
    <section className="flex min-h-0 flex-col rounded-xl border border-panel-border bg-white" aria-label={title}>
      <header className="border-b border-panel-border px-3 py-2">
        <h2 className="text-sm font-semibold text-primary">{title}</h2>
        {day && <p className="text-xs text-muted">{day}</p>}
      </header>
      <ul className="min-h-0 flex-1 divide-y divide-panel-border overflow-y-auto">
        {schedule.rows.map((r) => {
          const key = String(r.slot_id);
          const s = status.get(key) ?? r.status;
          const st = SLOT_STYLE[s];
          const label = labels?.get(key) ?? r.label;
          return (
            <li
              key={key}
              className={cn("flex items-center gap-2 px-3 py-2 transition-colors", touched.has(key) && "bg-accent/10")}
            >
              <span className="w-[4.2rem] shrink-0 text-xs font-semibold tabular-nums text-foreground">{r.time}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-foreground">{r.provider}</span>
                {label && <span className="block truncate text-xs text-muted">{label}</span>}
              </span>
              <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium", st.cls)}>
                {st.label}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function StatusCard({ step }: { step: CallStep | null }) {
  const idx = CALL_STEPS.findIndex((s) => s.id === step);
  return (
    <section className="rounded-xl border border-panel-border bg-white px-3 py-2" aria-label="Status">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Status</h2>
        <p className="text-sm font-semibold text-primary" aria-live="polite">
          {idx >= 0 ? CALL_STEPS[idx].label : "Waiting"}
        </p>
      </div>
      <ol className="mt-2 flex gap-1">
        {CALL_STEPS.map((s, i) => (
          <li key={s.id} className="min-w-0 flex-1" aria-current={i === idx ? "step" : undefined}>
            <div className={cn("h-1.5 rounded-full", i === idx ? "bg-accent" : i < idx ? "bg-primary/60" : "bg-panel-border")} />
            <p className={cn("mt-1 truncate text-xs", i === idx ? "font-semibold text-primary" : "text-muted")}>{s.label}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Chips that switch which patient's phone is shown. A dot marks a thread with messages not yet viewed. */
export function ThreadTabs({
  threads,
  active,
  unread,
  onSelect,
}: {
  threads: { id: string }[];
  active: string;
  unread: Set<string>;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Patient threads">
      {threads.map((th) => (
        <button
          key={th.id}
          role="tab"
          type="button"
          aria-selected={active === th.id}
          onClick={() => onSelect(th.id)}
          className={cn(
            "relative inline-flex min-h-[44px] items-center rounded-full border px-3 text-xs font-medium sm:min-h-0 sm:py-1",
            active === th.id ? "border-primary bg-primary text-white" : "border-panel-border bg-white text-primary hover:bg-panel",
          )}
        >
          {th.id}
          {unread.has(th.id) && (
            <span
              className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#d9772b]"
              role="img"
              aria-label="New messages"
            />
          )}
        </button>
      ))}
    </div>
  );
}

const OFFER_STYLE: Record<OfferStatus, { label: string; cls: string }> = {
  waiting: { label: "Waiting", cls: "border-panel-border bg-white text-muted" },
  sent: { label: "Offer sent", cls: "border-[#e0a43a] bg-[#fff4e0] text-[#8a5a00]" },
  YES: { label: "YES", cls: "border-accent bg-accent/15 text-primary" },
  booked: { label: "Booked", cls: "border-primary bg-primary text-white" },
  filled: { label: "Filled", cls: "border-[#d98b80] bg-[#fbe9e7] text-[#a03a2c]" },
};

/** The waitlist race: each offered patient and where their offer stands. Clicking a chip opens that patient's phone. */
export function OfferStrip({
  roster,
  statuses,
  active,
  onSelect,
}: {
  roster: Thread[];
  statuses: Record<string, OfferStatus>;
  active: string;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="rounded-xl border border-panel-border bg-white px-3 py-2" aria-label="Waitlist offers">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted [@media(max-height:799px)]:sr-only">Waitlist offers</h2>
      <ul className="mt-1.5 flex [@media(max-height:799px)]:mt-0 flex-wrap gap-2" aria-live="polite">
        {roster.map((th) => {
          const st = OFFER_STYLE[statuses[th.id] ?? "waiting"];
          return (
            <li key={th.id}>
              <button
                type="button"
                onClick={() => onSelect(th.id)}
                aria-current={active === th.id}
                className={cn(
                  "inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-2.5 text-sm sm:min-h-0 sm:py-1",
                  active === th.id ? "border-primary" : "border-panel-border",
                )}
              >
                <span className="font-medium text-foreground">{th.id}</span>
                <span className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold", st.cls)}>{st.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
