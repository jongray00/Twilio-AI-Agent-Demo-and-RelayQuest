"use client";

import { useEffect, useMemo, useState } from "react";
import type { OpsEvent } from "@/lib/ops";
import { BOARDS, type BoardId } from "./boards";
import { cn } from "@/lib/cn";

const LIGHT_MS = 1500;

/**
 * A small dedicated board: the shared ArchitectureDiagram animates hops between two nodes, and here one event lights one node.
 * Lit for LIGHT_MS after the event arrived, then a faint "visited" trail stays for the session.
 */
export function LiveBoard({ events, arrivals }: { events: OpsEvent[]; arrivals: Map<number, number> }) {
  const [tab, setTab] = useState<BoardId>("ai");
  const [now, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const board = BOARDS.find((b) => b.id === tab)!;

  const { lit, visited } = useMemo(() => {
    const lit = new Set<string>();
    const visited = new Set<string>();
    for (const e of events) {
      const at = arrivals.get(e.id) ?? 0;
      for (const n of board.nodesFor(e)) {
        visited.add(n);
        if (now - at < LIGHT_MS) lit.add(n);
      }
    }
    return { lit, visited };
  }, [events, arrivals, board, now]);

  const { nodes, edges } = board.config;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const maxX = Math.max(...nodes.map((n) => n.x + n.w)) + 12;
  const maxY = Math.max(...nodes.map((n) => n.y + n.h)) + 12;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap gap-1 border-b border-panel-border p-2" role="tablist" aria-label="Architecture board">
        {BOARDS.map((b) => (
          <button
            key={b.id}
            type="button"
            role="tab"
            aria-selected={tab === b.id}
            onClick={() => setTab(b.id)}
            className={cn("min-h-9 rounded-full px-3 text-sm font-medium", tab === b.id ? "bg-primary text-white" : "bg-panel text-foreground hover:bg-[#e6ebec]")}
          >
            {b.tab}
          </button>
        ))}
        <span className="ml-auto self-center text-xs text-muted">Teal: an event arrived a moment ago. Pale: visited this session.</span>
      </div>
      <div className="min-h-0 flex-1 p-3">
        <svg viewBox={`-12 -12 ${maxX + 12} ${maxY + 12}`} className="h-full w-full" role="img" aria-label={`${board.tab} board`}>
          {edges.map((e) => {
            const a = byId.get(e.from)!;
            const b = byId.get(e.to)!;
            const on = lit.has(e.from) && lit.has(e.to);
            return (
              <line
                key={`${e.from}-${e.to}`}
                x1={a.x + a.w / 2}
                y1={a.y + a.h / 2}
                x2={b.x + b.w / 2}
                y2={b.y + b.h / 2}
                stroke={on ? "#2a9d8f" : "#c9d3d5"}
                strokeWidth={on ? 3 : 1.5}
              />
            );
          })}
          {nodes.map((n) => {
            const isLit = lit.has(n.id);
            const seen = visited.has(n.id);
            return (
              <g key={n.id}>
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx={10}
                  fill={isLit ? "#2a9d8f" : seen ? "#dcefec" : "#ffffff"}
                  stroke={isLit || seen ? "#0f5257" : "#c9d3d5"}
                  strokeWidth={isLit ? 2.5 : 1.5}
                  style={{ transition: "fill 300ms" }}
                />
                <text x={n.x + n.w / 2} y={n.y + 28} textAnchor="middle" fontSize={16} fontWeight={700} fill={isLit ? "#ffffff" : "#1b2b2d"}>
                  {n.label}
                </text>
                <text x={n.x + n.w / 2} y={n.y + 48} textAnchor="middle" fontSize={13.5} fill={isLit ? "#ffffff" : "#5b6b6e"}>
                  {n.sub}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
