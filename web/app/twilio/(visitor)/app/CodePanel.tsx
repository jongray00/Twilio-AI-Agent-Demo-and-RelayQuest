"use client";

import { useMemo, useState } from "react";
import { tokenize, type CodeState } from "./codemap";
import { PSEUDO, PSEUDO_BY_ID } from "./pseudo";

type Props = {
  state: CodeState;
  /** True for a few seconds after the event that ran the current step. */
  fresh: boolean;
};

/**
 * "How it works": short pseudocode for one step at a time, with only the Twilio API lines highlighted. The
 * selector lists the steps of the latest turn; the newest step opens by itself, and a visitor can tap an
 * earlier step of the same turn until the next event arrives.
 */
export function CodePanel({ state, fresh }: Props) {
  const [picked, setPicked] = useState<{ id: string; at: number } | null>(null);
  const [open, setOpen] = useState(false); // phone widths only: the panel starts folded
  const id = picked && picked.at === state.at && state.steps.includes(picked.id) ? picked.id : state.cur;
  const step = PSEUDO_BY_ID[id] ?? PSEUDO[0];
  const lang = step.id === "function" ? "javascript" : "python";
  const lines = useMemo(() => step.lines.map((l) => ({ ...l, toks: tokenize(l.t, lang) })), [step, lang]);
  const live = fresh && id === state.cur;

  return (
    <section className={`cl-code cl-panel cl-panel-quiet ${open ? "is-open" : ""}`} aria-labelledby="code-h">
      <div className="cl-panel-head cl-code-head" data-tour="code">
        <h2 id="code-h" className="cl-panel-title">How it works</h2>
        <div className="cl-code-tabs" role="tablist" aria-label="Steps in your last turn">
          <span className="cl-code-tabs-k" aria-hidden="true">Last turn</span>
          {state.steps.map((s, i) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={s === id}
              className={`cl-code-tab ${s === id ? "is-on" : ""}`}
              onClick={() => setPicked({ id: s, at: state.at })}
            >
              <span className="cl-code-tab-n" aria-hidden="true">{i + 1}</span>
              {PSEUDO_BY_ID[s]?.title ?? s}
            </button>
          ))}
        </div>
        <button type="button" className="cl-code-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide the code" : "Show the code"}
        </button>
      </div>
      <div className="cl-code-body" role="tabpanel" aria-label={step.title} tabIndex={0}>
        <pre className="cl-pre">
          {lines.map((l, i) => (
            <div key={i} className={`cl-ln ${l.tw ? (live ? "is-hot" : "is-tw") : ""}`}>
              <span className="cl-ln-t">
                {l.toks.map(([k, t], j) => (k === "txt" ? t : <span key={j} className={`tk-${k}`}>{t}</span>))}
                {l.t === "" ? " " : null}
              </span>
            </div>
          ))}
        </pre>
      </div>
      <p className="cl-code-foot">
        <span className="cl-code-now">{live ? "Running" : "Last ran"}</span> {step.title}{" "}
        <span className="cl-code-path">pseudocode of {step.where}</span>
        <span className="cl-code-key">
          <span className="cl-code-swatch" aria-hidden="true" /> Twilio API
        </span>
      </p>
    </section>
  );
}
