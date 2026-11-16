"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import type { Flow } from "@/lib/flows";
import { groupHops, hopText } from "@/lib/hops";
import { fmtTime, type ReplayEvent, type ReplayMeta } from "@/lib/replay";
import { channelName, getJson, type ClockMessage } from "./load";

/**
 * Second-window presenter view. It owns no clock: it follows the replay window over BroadcastChannel,
 * so the projector shows only the product and the notes live on the laptop screen.
 */
export function PresenterView({ basePath, flow }: { basePath: string; flow?: Flow | null }) {
  const base = basePath.replace(/\/$/, "");
  const [meta, setMeta] = useState<ReplayMeta | null>(null);
  const [events, setEvents] = useState<ReplayEvent[]>([]);
  const [clock, setClock] = useState<{ t: number; playing: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [m, e] = await Promise.all([getJson<ReplayMeta>(`${base}/meta.json`), getJson<ReplayEvent[]>(`${base}/events.json`)]);
      if (cancelled) return;
      setMeta(m);
      setEvents([...(e ?? [])].sort((a, b) => a.t_ms - b.t_ms));
    })();
    return () => {
      cancelled = true;
    };
  }, [base]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(channelName(base));
    ch.onmessage = (ev: MessageEvent<ClockMessage>) => {
      if (ev.data?.kind === "clock") setClock({ t: ev.data.t, playing: ev.data.playing });
    };
    ch.postMessage({ kind: "hello" });
    return () => ch.close();
  }, [base]);

  const grouping = useMemo(() => groupHops(events, flow), [events, flow]);
  const t = clock?.t ?? 0;
  let ei = -1;
  for (let i = 0; i < events.length && events[i].t_ms <= t; i++) ei = i;
  const hopIdx = grouping && ei >= 0 ? grouping.hopOfEvent[ei] : -1;
  const cur = grouping && hopIdx >= 0 ? grouping.groups[hopIdx].hop : null;
  const next = grouping ? grouping.groups[hopIdx + 1]?.hop ?? null : null;
  const event = ei >= 0 ? events[ei] : null;
  const duration = meta?.duration_ms ?? 0;
  const points = meta?.talking_points ?? [];
  // Talking points are not tied to timestamps in the data; spread them evenly across the run.
  const activePoint = points.length && duration > 0 ? Math.min(points.length - 1, Math.floor((t / duration) * points.length)) : -1;

  return (
    // Fixed full-window layer: the popup shows only the presenter view, not the route header.
    <div className="fixed inset-0 z-50 overflow-y-auto bg-white">
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-5 p-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Presenter</p>
        <h1 className="text-lg font-semibold text-primary">{meta?.title ?? "Replay"}</h1>
        <p className="mt-1 text-sm text-muted" aria-live="polite">
          {clock
            ? `${clock.playing ? "Playing" : "Paused"} · ${fmtTime(t)} of ${fmtTime(duration)}`
            : "Waiting for the replay window. Open the replay and press play there."}
        </p>
        {duration > 0 && (
          <div className="mt-2 h-1.5 rounded-full bg-panel-border" aria-hidden>
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (t / duration) * 100)}%` }} />
          </div>
        )}
      </header>

      <section aria-label="Current hop" className="rounded-2xl border border-panel-border bg-white p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{grouping ? "Now" : "Current event"}</h2>
        <p className="mt-1 text-2xl font-semibold text-primary">
          {cur ? hopText(cur) : event ? (event.label ?? event.type) : "Not started"}
        </p>
        {grouping && (
          <p className="mt-3 text-sm text-muted">
            <span className="font-semibold uppercase tracking-wide">Next </span>
            <span className="text-base font-medium text-foreground">{next ? hopText(next) : "End of run"}</span>
          </p>
        )}
      </section>

      {points.length > 0 && (
        <section aria-label="Talking points">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Talking points</h2>
          <ol className="mt-2 space-y-2">
            {points.map((p, i) => (
              <li
                key={i}
                className={cn(
                  "rounded-xl border px-3 py-2 text-base leading-snug",
                  i === activePoint ? "border-accent bg-accent/10 font-semibold text-foreground" : "border-panel-border text-foreground/80",
                )}
              >
                {p}
              </li>
            ))}
          </ol>
        </section>
      )}

      <details className="rounded-xl border border-panel-border bg-panel p-3 text-sm">
        <summary className="cursor-pointer font-medium text-muted">Details</summary>
        <p className="mt-2 text-xs text-muted">{event ? `${fmtTime(event.t_ms)} · ${event.type}${event.label ? ` · ${event.label}` : ""}` : "No event yet"}</p>
        <pre className="mt-1 max-h-72 overflow-auto rounded-lg bg-white p-2 text-xs leading-snug">
          {event ? JSON.stringify(event.payload ?? {}, null, 2) : ""}
        </pre>
      </details>
    </main>
    </div>
  );
}
