"use client";

import { useState } from "react";
import { ChartFrame } from "./ChartFrame";
import { INK_MUTED, OTHER, fmt, seriesColor } from "./palette";

export type BreakdownItem = { label: string; value: number };

/** Horizontal bar breakdown (one bar per category, sorted). Categories beyond maxItems (default three) fold into "Other". */
export function BreakdownChart({
  title, subtitle, items, unit = "", maxItems = 3,
}: {
  title: string; subtitle?: string; items: BreakdownItem[]; unit?: string;
  /** Categories shown before the rest fold into "Other". Pass items.length to show all. */
  maxItems?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const shown = sorted.slice(0, maxItems);
  const rest = sorted.slice(maxItems).reduce((a, b) => a + b.value, 0);
  const rows = rest > 0 ? [...shown, { label: "Other", value: rest }] : shown;
  const max = Math.max(...rows.map((r) => r.value), 1);
  const total = rows.reduce((a, r) => a + r.value, 0);

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      table={{ head: ["Category", "Value", "Share"], rows: rows.map((r) => [r.label, `${r.value}${unit}`, `${Math.round((r.value / total) * 100)}%`]) }}
    >
      <ul className="space-y-2.5">
        {rows.map((r, i) => (
          <li key={r.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className="text-xs">
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="text-foreground">{r.label}</span>
              <span className="tabular-nums" style={{ color: INK_MUTED }}>
                {fmt(r.value)}{unit}
                {hover === i && <span className="ml-1.5">({Math.round((r.value / total) * 100)}%)</span>}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-panel">
              <div
                className="h-full rounded-r-[4px] rounded-l-none"
                style={{ width: `${(r.value / max) * 100}%`, background: r.label === "Other" ? OTHER : seriesColor(i) }}
              />
            </div>
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}
