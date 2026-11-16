"use client";

import { useState } from "react";
import { ChartFrame, Tip } from "./ChartFrame";
import { useWidth } from "./useWidth";
import { GRID, INK_MUTED, SURFACE, fmt, niceMax, seriesColor } from "./palette";

export type LineSeries = { name: string; values: number[] };

const H = 240, L = 44, R = 52, T = 12, B = 28;

/** Line chart, up to three series on one shared axis. Hover shows a crosshair and tooltip. */
export function LineChart({
  title, subtitle, labels, series, unit = "", yMin = 0,
}: {
  title: string; subtitle?: string; labels: string[]; series: LineSeries[]; unit?: string;
  /** Lower bound of the y axis. Set it when the data sit in a narrow band (e.g. 97 to 100). */
  yMin?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [boxRef, W] = useWidth<HTMLDivElement>();
  const dataMax = Math.max(...series.flatMap((s) => s.values));
  const max = yMin > 0 ? Math.ceil(dataMax) : niceMax(dataMax);
  const n = labels.length;
  const x = (i: number) => L + (n === 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - (v - yMin) / (max - yMin || 1)) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => yMin + f * (max - yMin));
  const step = Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 56)));

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={series.map((s) => s.name)}
      table={{ head: ["", ...series.map((s) => s.name)], rows: labels.map((l, i) => [l, ...series.map((s) => `${s.values[i]}${unit}`)]) }}
    >
      <div ref={boxRef} className="relative">
        <svg width={W} height={H} className="block" role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
              <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={12} fill={INK_MUTED}>{fmt(t)}{unit}</text>
            </g>
          ))}
          {labels.map((l, i) => i % step === 0 && (
            <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize={12} fill={INK_MUTED}>{l}</text>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke={INK_MUTED} strokeWidth={1} />}
          {series.map((s, si) => (
            <g key={s.name}>
              <polyline
                points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
                fill="none" stroke={seriesColor(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
              />
              <circle cx={x(n - 1)} cy={y(s.values[n - 1])} r={4.5} fill={seriesColor(si)} stroke={SURFACE} strokeWidth={2} />
              <text x={x(n - 1) + 9} y={y(s.values[n - 1]) + 4} fontSize={12} fontWeight={600} fill={INK_MUTED}>
                {fmt(s.values[n - 1])}{unit}
              </text>
              {hover !== null && (
                <circle cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={seriesColor(si)} stroke={SURFACE} strokeWidth={2} />
              )}
            </g>
          ))}
          {labels.map((_, i) => (
            <rect key={i} x={x(i) - (W - L - R) / (n - 1 || 1) / 2} y={T} width={(W - L - R) / (n - 1 || 1)} height={H - T - B}
              fill="transparent" onMouseEnter={() => setHover(i)} onMouseMove={() => setHover(i)} />
          ))}
        </svg>
        {hover !== null && (
          <Tip boxRef={boxRef} x={Math.min(Math.max((x(hover) / W) * 100, 12), 88)} y={4}>
            <p className="font-semibold text-foreground">{labels[hover]}</p>
            {series.map((s, si) => (
              <p key={s.name} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm" style={{ background: seriesColor(si) }} />
                {s.name}: {s.values[hover]}{unit}
              </p>
            ))}
          </Tip>
        )}
      </div>
    </ChartFrame>
  );
}
