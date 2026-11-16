"use client";

import { useEffect, useRef } from "react";
import type { Goal } from "@/lib/discovery";
import { LENS_LABEL, type LensCard, type LensId } from "@/lib/lenses";
import { BOARD, FONT, INK, MUTED, PROD, RED } from "./palette";

const LENSES: LensId[] = ["flow", "interfaces", "security"];

/** Flow | Interfaces | Security toggle. One lens at a time; buttons, so Tab and Enter or Space work. */
export function LensBar({ lens, onChange }: { lens: LensId; onChange: (l: LensId) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-full border-2 p-1" style={{ borderColor: INK }} role="group" aria-label="Lens">
      {LENSES.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={l === lens}
          onClick={(ev) => {
            ev.stopPropagation();
            onChange(l);
          }}
          className="cursor-pointer rounded-full px-4 leading-none"
          style={{ fontFamily: FONT, fontWeight: 700, fontSize: 26, paddingTop: 5, paddingBottom: 7, background: l === lens ? INK : "transparent", color: l === lens ? BOARD : INK }}
        >
          {LENS_LABEL[l]}
        </button>
      ))}
    </div>
  );
}

/** Click-open side card. Focus moves to Close; Escape (handled by the board) closes it. */
export function LensCardView({ card, side, offset, top, onClose }: { card: LensCard; side: "left" | "right"; offset: number; top: number; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [card]);
  return (
    <section
      role="dialog"
      aria-label={card.title}
      className="absolute z-10 cursor-default overflow-y-auto rounded-xl border-2 p-4"
      style={{ top, [side]: 20 + offset, width: 330, maxHeight: `calc(100% - ${top + 64}px)`, background: "#fffdf8", borderColor: card.future ? PROD : INK, borderStyle: card.future ? "dashed" : "solid", boxShadow: "4px 5px 0 rgba(31,59,87,0.14)", color: INK, fontFamily: FONT }}
      onClick={(ev) => ev.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p style={{ fontSize: 20, fontWeight: 700, color: card.future ? PROD : MUTED, lineHeight: 1 }}>{card.kicker}{card.future ? " (future)" : ""}</p>
          <p style={{ fontSize: 32, fontWeight: 700, lineHeight: 1.05 }}>{card.title}</p>
        </div>
        <button ref={closeRef} type="button" aria-label="Close details" onClick={onClose} className="cursor-pointer rounded-full leading-none" style={{ fontSize: 30, fontWeight: 700, color: MUTED, width: 36, height: 36 }}>
          ×
        </button>
      </div>
      <dl className="mt-2 space-y-1.5">
        {card.rows.map((r) => (
          <div key={r.k}>
            <dt style={{ fontSize: 19, fontWeight: 700, color: r.future ? PROD : RED, lineHeight: 1.05 }}>{r.k}{r.future ? " (future)" : ""}</dt>
            <dd style={{ fontSize: 21, fontWeight: 600, lineHeight: 1.15 }}>{r.v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Collapsible discovery panel: the customer's goals (click to light the boxes that serve one) and the first questions. */
export function DiscoveryPanel({ id, goals, questions, goalId, onGoal, top }: { id: string; goals: Goal[]; questions: string[]; goalId: string | null; onGoal: (id: string | null) => void; top: number }) {
  return (
    <aside
      id={id}
      aria-label="Discovery"
      className="absolute z-10 cursor-default overflow-y-auto rounded-xl border-2 p-4"
      style={{ top, right: 16, bottom: 64, width: 330, background: "#fffdf8", borderColor: INK, color: INK, fontFamily: FONT, boxShadow: "4px 5px 0 rgba(31,59,87,0.14)" }}
      onClick={(ev) => ev.stopPropagation()}
    >
      <h2 style={{ fontSize: 30, fontWeight: 700, lineHeight: 1 }}>Customer goals</h2>
      <p style={{ fontSize: 19, fontWeight: 600, color: MUTED }}>Click one to light the boxes that serve it.</p>
      <ul className="mt-2 space-y-2">
        {goals.map((g) => {
          const on = g.id === goalId;
          return (
            <li key={g.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onGoal(on ? null : g.id)}
                className="w-full cursor-pointer rounded-lg border-2 px-3 py-1.5 text-left"
                style={{ borderColor: on ? RED : INK, background: on ? RED : "transparent", color: on ? BOARD : INK, fontFamily: FONT }}
              >
                <span className="block" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.05 }}>{g.title}</span>
                <span className="block" style={{ fontSize: 19, fontWeight: 600, lineHeight: 1.1, opacity: 0.9 }}>{g.detail}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <h2 className="mt-4" style={{ fontSize: 30, fontWeight: 700, lineHeight: 1 }}>First questions</h2>
      <ol className="mt-1.5 list-decimal space-y-1 pl-6" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.15 }}>
        {questions.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ol>
    </aside>
  );
}
