"use client";

import { useState } from "react";
import { PSEUDO_BY_ID, langOf, tokenize } from "./pseudo";

/**
 * The code beside the whiteboard: real, trimmed code for the step just drawn, with only the Twilio API lines
 * highlighted. A step with more than one piece of code (the handoff, the front desk) gets small tabs.
 */
export function CodeBeside({ ids, upNext }: { ids: string[]; upNext: boolean }) {
  const steps = ids.map((id) => PSEUDO_BY_ID[id]).filter(Boolean);
  const [pick, setPick] = useState(0);
  const step = steps[Math.min(pick, steps.length - 1)];
  if (!step) return null;
  const lines = step.lines.map((l) => ({ ...l, toks: tokenize(l.t, langOf(step)) }));
  return (
    <section className={`cl-codeb ${upNext ? "is-next" : ""}`} aria-label="The code for this step">
      <div className="cl-codeb-head">
        <h3 className="cl-codeb-title">{upNext ? "Up next: the code" : "The code"}</h3>
        {steps.length > 1 ? (
          <div className="cl-codeb-tabs" role="tablist" aria-label="Code for this step">
            {steps.map((s, i) => (
              <button key={s.id} type="button" role="tab" aria-selected={s === step} className="cl-codeb-tab" onClick={() => setPick(i)}>
                {s.title}
              </button>
            ))}
          </div>
        ) : (
          <span className="cl-codeb-name">{step.title}</span>
        )}
      </div>
      <pre className="cl-codeb-pre" tabIndex={0} aria-label={`${step.title}, code`}>
        {lines.map((l, i) => (
          <div key={i} className={`cl-codeb-ln ${l.tw ? "is-tw" : ""}`}>
            {l.toks.map(([kd, t], j) => (kd === "txt" ? t : <span key={j} className={`tk-${kd}`}>{t}</span>))}
            {l.t === "" ? " " : null}
          </div>
        ))}
      </pre>
      <p className="cl-codeb-foot">
        <span>trimmed from {step.where}</span>
        <span className="cl-codeb-key">
          <span className="cl-codeb-swatch" aria-hidden /> Twilio API
        </span>
      </p>
    </section>
  );
}
