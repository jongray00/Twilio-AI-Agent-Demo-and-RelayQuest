"use client";

import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { INK_MUTED, seriesColor } from "./palette";

export function Legend({ names }: { names: string[] }) {
  if (names.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-foreground">
      {names.map((n, i) => (
        <li key={n} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: seriesColor(i) }} aria-hidden />
          {n}
        </li>
      ))}
    </ul>
  );
}

/** Title, optional subtitle/legend, the chart, and a table view for the same data. */
export function ChartFrame({
  title,
  subtitle,
  legend,
  table,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  legend?: string[];
  table: { head: string[]; rows: (string | number)[][] };
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cn("min-w-0 rounded-2xl border border-panel-border bg-white p-4", className)}>
      <figcaption className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-primary">{title}</h3>
          {subtitle && <p className="text-xs" style={{ color: INK_MUTED }}>{subtitle}</p>}
        </div>
        {legend && <Legend names={legend} />}
      </figcaption>
      {children}
      <details className="mt-2 text-xs">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted sm:min-h-0">View as table</summary>
        <table className="mt-1 w-full text-left tabular-nums">
          <thead>
            <tr>{table.head.map((h) => <th key={h} className="py-0.5 pr-3 font-medium text-muted">{h}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i} className="border-t border-panel-border">
                {r.map((c, j) => <td key={j} className="py-0.5 pr-3">{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/**
 * Hover tooltip rendered in a portal on document.body (position: fixed), so no ancestor overflow can clip it.
 * x, y are percentages of the chart box; the box is measured from `boxRef`.
 */
export function Tip({ boxRef, x, y, children }: { boxRef: RefObject<HTMLElement | null>; x: number; y: number; children: ReactNode }) {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      left: Math.min(Math.max(r.left + (r.width * x) / 100, 90), window.innerWidth - 90),
      top: Math.max(r.top + (r.height * y) / 100, 72),
    });
  }, [boxRef, x, y]);
  if (!pos) return null;
  return createPortal(
    <div
      className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-panel-border bg-white px-2.5 py-1.5 text-[13px] shadow-md"
      style={{ left: pos.left, top: pos.top }}
      role="tooltip"
    >
      {children}
    </div>,
    document.body,
  );
}
