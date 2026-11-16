"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { BarChart, LineChart } from "@/components/charts";
import { ArchitectureDiagram } from "@/components/diagram";
import { useLivePath } from "@/components/diagram/usePath";
import type { DiagramConfig } from "@/components/diagram";
import { cn } from "@/lib/cn";
import type { Kpis } from "@/lib/ops";
import { useOps } from "./OpsProvider";
import type { PilotRanges, Tile } from "./types";

type Range = "today" | 7 | 30;
const RANGES: { id: Range; label: string }[] = [
  { id: "today", label: "Today" },
  { id: 7, label: "7 days" },
  { id: 30, label: "30 days" },
];

const pct = (v: number | null) => (v === null ? "-" : `${Number.isInteger(v) ? v : v.toFixed(1)}%`);

function todayTiles(k: Kpis): Tile[] {
  return [
    { label: "Conversations today", value: String(k.conversations) },
    { label: "Handled without staff", value: pct(k.contained) },
    { label: "Bookings changed", value: String(k.changed) },
    { label: "Slots refilled", value: String(k.refilled) },
    { label: "Handoffs", value: String(k.handoffs) },
  ];
}

function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-panel-border bg-white", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-panel-border px-4 py-2.5">
        <h2 className="text-sm font-semibold text-primary">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** Operations: KPI strip, the architecture lighting up with traffic, the activity feed, and one chart per range. */
export function Operations({ diagram, pilot }: { diagram: DiagramConfig; pilot: PilotRanges }) {
  const { config, mode, kpis, feed, counts, subscribe, setSiteLocked } = useOps();
  const [range, setRange] = useState<Range>("today");
  const { view, push } = useLivePath();

  // Each arriving event's hop draws in on the diagram, one hop at a time; the hops of one conversation stay lit.
  useEffect(
    () =>
      subscribe((e, h) => {
        if (h) push({ n: h.n, label: h.label, from: h.from, to: h.to, then: h.then, style: h.style }, e.conversation_id);
      }),
    [subscribe, push],
  );
  useEffect(() => () => setSiteLocked(false), [setSiteLocked]);

  const tiles = range === "today" ? todayTiles(kpis) : pilot[range].tiles;
  const pilotView = range === "today" ? null : pilot[range];

  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold text-primary">Operations</h1>
        <div className="flex items-center gap-3">
          {pilotView && (
            <span className="rounded-full bg-[#fff4e0] px-2.5 py-1 text-xs font-semibold text-[#8a5a00]" title="Weekly pilot figures from a seeded generator, interpolated to days.">
              Illustrative pilot data
            </span>
          )}
          <div className="flex rounded-full bg-white p-0.5 text-sm font-medium ring-1 ring-panel-border" role="group" aria-label="Time range">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setRange(r.id);
                  setSiteLocked(r.id !== "today");
                }}
                aria-pressed={range === r.id}
                className={cn("min-h-11 rounded-full px-4 sm:min-h-8", range === r.id ? "bg-primary text-white" : "text-foreground hover:bg-panel")}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5" aria-label="Key numbers">
        {tiles.map((t) => (
          <li key={t.label} className="rounded-xl border border-panel-border bg-white px-4 py-3">
            <p className="text-xs font-medium text-muted">{t.label}</p>
            <p className="mt-0.5 text-2xl font-semibold tabular-nums tracking-tight text-primary">{t.value}</p>
          </li>
        ))}
      </ul>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card title="Live architecture">
          <div className="flex p-2 sm:p-3">
            <ArchitectureDiagram config={diagram} panel="below" activeHop={view.current} trail={view.trail} hopToken={view.token} className="min-h-0 flex-1" />
          </div>
        </Card>
        <Card title="Activity" className="flex flex-col max-h-[360px] 2xl:max-h-[560px]">
          {feed.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted">No activity yet</p>
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-panel-border overflow-y-auto" aria-live="polite">
              {feed.map((l) => (
                <li key={l.id} className="feed-in">
                  <Link
                    href={feedHref(config.base, mode, l.conversationId)}
                    className="flex min-h-11 items-baseline gap-3 px-4 py-2.5 text-sm hover:bg-panel"
                  >
                    <span className="w-[4.5rem] shrink-0 text-xs tabular-nums text-muted">{l.time}</span>
                    <span className={cn("min-w-0", l.tone === "warn" && "font-medium text-[#8a3d0d]")}>{l.text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {pilotView ? (
        <LineChart
          title={pilotView.chart.title}
          subtitle={pilotView.chart.subtitle}
          labels={pilotView.chart.labels}
          series={pilotView.chart.series}
          unit={pilotView.chart.unit}
          yMin={pilotView.chart.yMin}
        />
      ) : (
        <BarChart
          title="Today by outcome"
          subtitle={mode === "live" ? "Events from live traffic" : "Events from recorded runs"}
          labels={counts.labels}
          series={[{ name: "Events", values: counts.values }]}
        />
      )}
    </main>
  );
}

function feedHref(base: string, mode: string, conversationId: string | null) {
  if (!conversationId) return `${base}/conversations`;
  if (mode === "live") return `${base}/conversations/live?c=${encodeURIComponent(conversationId)}`;
  return `${base}/replay/${conversationId.split("#")[0]}`;
}
