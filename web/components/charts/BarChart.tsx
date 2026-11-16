"use client";

import { useState } from "react";
import { ChartFrame, Tip } from "./ChartFrame";
import { useWidth } from "./useWidth";
import { GRID, INK_MUTED, SURFACE, fmt, niceMax, seriesColor } from "./palette";

export type BarSeries = { name: string; values: number[] };
const H = 240, L = 44, R = 12, T = 18, B = 28;

/** Column chart. `stacked` stacks series (2px surface gaps); otherwise one series per bar group. */
export function BarChart({
  title, subtitle, labels, series, stacked = false,
}: { title: string; subtitle?: string; labels: string[]; series: BarSeries[]; stacked?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const [boxRef, W] = useWidth<HTMLDivElement>();
  const totals = labels.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
  const max = niceMax(stacked ? Math.max(...totals) : Math.max(...series.flatMap((s) => s.values)));
  const slot = (W - L - R) / labels.length;
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const base = H - B;
  const groupW = Math.min(slot * 0.7, stacked ? 40 : 28 * series.length + 2 * (series.length - 1));
  const barW = stacked ? groupW : (groupW - 2 * (series.length - 1)) / series.length;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);

  // Rounded top corners only (4px data end, square at the baseline).
  const colPath = (bx: number, top: number, bottom: number, round: boolean) => {
    const h = bottom - top;
    if (h <= 0) return "";
    const r = round ? Math.min(4, h, barW / 2) : 0;
    return `M${bx},${bottom} V${top + r} Q${bx},${top} ${bx + r},${top} H${bx + barW - r} Q${bx + barW},${top} ${bx + barW},${top + r} V${bottom} Z`;
  };

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={series.map((s) => s.name)}
      table={{ head: ["", ...series.map((s) => s.name)], rows: labels.map((l, i) => [l, ...series.map((s) => s.values[i])]) }}
    >
      <div ref={boxRef} className="relative">
        <svg width={W} height={H} className="block" role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
              <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={12} fill={INK_MUTED}>{fmt(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => {
            const gx = L + slot * i + (slot - groupW) / 2;
            let acc = 0;
            return (
              <g key={l} onMouseEnter={() => setHover(i)}>
                <rect x={L + slot * i} y={T} width={slot} height={H - T - B} fill={hover === i ? "#f3f5f6" : "transparent"} />
                <text x={L + slot * (i + 0.5)} y={H - 8} textAnchor="middle" fontSize={12} fill={INK_MUTED}>{l}</text>
                {series.map((s, si) => {
                  const v = s.values[i];
                  if (stacked) {
                    const bottom = y(acc) - (si > 0 ? 1 : 0);
                    acc += v;
                    const top = y(acc) + (si < series.length - 1 ? 1 : 0);
                    return <path key={s.name} d={colPath(gx, top, bottom, si === series.length - 1)} fill={seriesColor(si)} />;
                  }
                  return <path key={s.name} d={colPath(gx + si * (barW + 2), y(v), base, true)} fill={seriesColor(si)} />;
                })}
                {!stacked && series.length === 1 && (
                  <text x={L + slot * (i + 0.5)} y={y(series[0].values[i]) - 5} textAnchor="middle" fontSize={12} fill={INK_MUTED}>
                    {fmt(series[0].values[i])}
                  </text>
                )}
              </g>
            );
          })}
          <line x1={L} x2={W - R} y1={base} y2={base} stroke={GRID} strokeWidth={1} />
          <rect x={0} y={0} width={0} height={0} fill={SURFACE} />
        </svg>
        {hover !== null && (
          <Tip boxRef={boxRef} x={Math.min(Math.max(((L + slot * (hover + 0.5)) / W) * 100, 12), 88)} y={4}>
            <p className="font-semibold text-foreground">{labels[hover]}</p>
            {series.map((s, si) => (
              <p key={s.name} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm" style={{ background: seriesColor(si) }} />
                {s.name}: {s.values[hover]}
              </p>
            ))}
          </Tip>
        )}
      </div>
    </ChartFrame>
  );
}
