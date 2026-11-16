"use client";

import Link from "next/link";
import { redirect, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { API_BASE, clockTime, stepText, type OpsEvent } from "@/lib/ops";
import { useOps } from "./OpsProvider";

/** A live conversation as plain steps (one per tool call), split into one thread per patient it touched. */
export function LiveConversation() {
  const { config } = useOps();
  const id = useSearchParams().get("c");
  if (!id) redirect(`${config.base}/conversations`);
  const [events, setEvents] = useState<OpsEvent[] | null>(null);
  const [pick, setPick] = useState<string>("all");

  useEffect(() => {
    let cancelled = false;
    // No backend configured: nothing to fetch (a static deploy never reaches this page from a live row).
    if (!API_BASE) {
      const t = setTimeout(() => setEvents([]), 0);
      return () => clearTimeout(t);
    }
    fetch(`${API_BASE}${config.opsPath}/events?conversation_id=${encodeURIComponent(id)}&limit=500`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((j: { events: OpsEvent[] }) => !cancelled && setEvents(j.events))
      .catch(() => !cancelled && setEvents([]));
    return () => {
      cancelled = true;
    };
  }, [id, config.opsPath]);

  const steps = useMemo(
    () =>
      (events ?? [])
        .map((e) => ({ id: e.id, t: e.t, who: String(e.payload.patient_label ?? "Caller"), text: stepText(e) }))
        .filter((s): s is { id: number; t: string; who: string; text: string } => s.text !== null),
    [events],
  );
  const people = useMemo(() => [...new Set(steps.map((s) => s.who))], [steps]);
  const shown = pick === "all" || !people.includes(pick) ? steps : steps.filter((s) => s.who === pick);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
      <Link href={`${config.base}/conversations`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
        Conversations
      </Link>
      <h1 className="text-xl font-semibold text-primary">{people.length === 1 ? people[0] : "Conversation"}</h1>
      {people.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Patients">
          {["all", ...people].map((p) => (
            <button
              key={p}
              role="tab"
              type="button"
              aria-selected={pick === p}
              onClick={() => setPick(p)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-3 text-sm font-medium",
                pick === p ? "border-primary bg-primary text-white" : "border-panel-border bg-white text-primary hover:bg-panel",
              )}
            >
              {p === "all" ? "All" : p}
            </button>
          ))}
        </div>
      )}
      {events === null ? (
        <p className="text-sm text-muted">Loading</p>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-panel-border bg-white px-4 py-6 text-sm text-muted">No steps yet</p>
      ) : (
        <ol className="divide-y divide-panel-border rounded-xl border border-panel-border bg-white">
          {shown.map((s) => (
            <li key={s.id} className="flex gap-3 px-4 py-2.5 text-sm">
              <span className="w-[4.5rem] shrink-0 text-xs tabular-nums text-muted">{clockTime(s.t)}</span>
              <span>{s.text}</span>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
