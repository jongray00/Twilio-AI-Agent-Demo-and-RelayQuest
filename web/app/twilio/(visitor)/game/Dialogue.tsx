"use client";
// Conversation overlay: typewriter text (Space or Enter reveals, then continues), choices by 1-4 or click/tap,
// a hint after a wrong answer, an explanation after the right one.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Lesson, Question } from "./content";
import { isInteractiveTarget } from "./keys";
import { sfx } from "./sfx";

export type DialogueStep = { kind: "line"; text: string; tone?: "win"; lesson?: Lesson } | { kind: "question"; q: Question };

type Props = {
  speaker: string;
  place: string;
  frame: number; // portrait frame in characters.png
  steps: DialogueStep[];
  onAnswer(q: Question, choice: number): boolean;
  onClose(finished: boolean): void;
};

const CPS = 70; // characters per second

export function Portrait({ frame, size = 64 }: { frame: number; size?: number }) {
  const scale = size / 16;
  const col = frame % 12;
  const row = Math.floor(frame / 12);
  return (
    <span
      className="lt-portrait"
      aria-hidden
      style={{
        width: size, height: size,
        backgroundSize: `${192 * scale}px ${176 * scale}px`,
        backgroundPosition: `-${col * 16 * scale}px -${row * 16 * scale}px`,
      }}
    />
  );
}

export function Dialogue({ speaker, place, frame, steps, onAnswer, onClose }: Props) {
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(0);
  const [wrong, setWrong] = useState<number[]>([]);
  const [solved, setSolved] = useState(false);
  const openedAt = useRef(0);
  const step = steps[Math.min(i, steps.length - 1)];
  const text = step.kind === "line" ? step.text : step.q.prompt;
  const revealing = shown < text.length;

  useEffect(() => {
    openedAt.current = performance.now();
  }, []);

  useEffect(() => {
    if (shown >= text.length) return;
    const t = window.setTimeout(() => {
      setShown((n) => Math.min(text.length, n + 2));
      if (shown % 6 === 0) sfx.blip();
    }, 2000 / CPS);
    return () => window.clearTimeout(t);
  }, [shown, text]);

  const next = useCallback(() => {
    if (i + 1 >= steps.length) { onClose(true); return; }
    setI(i + 1);
    setShown(0);
    setWrong([]);
    setSolved(false);
  }, [i, steps.length, onClose]);

  const choose = useCallback((idx: number) => {
    if (step.kind !== "question" || solved || wrong.includes(idx) || idx >= step.q.choices.length) return;
    setShown(text.length);
    if (onAnswer(step.q, idx)) { setSolved(true); sfx.correct(); }
    else { setWrong((w) => [...w, idx]); sfx.wrong(); }
  }, [step, solved, wrong, onAnswer, text.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(false); return; }
      // A focused button or field keeps its own Space/Enter behaviour (native click); only free keys drive the dialogue.
      if (isInteractiveTarget(e.target)) return;
      if (performance.now() - openedAt.current < 200) return;
      if (e.key === " " || e.key === "Enter" || e.key === "e" || e.key === "E") {
        e.preventDefault();
        if (e.repeat) return;
        if (revealing) setShown(text.length);
        else if (step.kind === "line" || solved) next();
        return;
      }
      const n = Number(e.key);
      if (step.kind === "question" && n >= 1 && n <= 4) { e.preventDefault(); choose(n - 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [revealing, text.length, step, solved, next, choose, onClose]);

  const box = useRef<HTMLDivElement>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const continueReady = !revealing && (step.kind === "line" || solved);
  useEffect(() => {
    // After a choice is clicked, focus sits on that choice; move it to Continue so Space/Enter carries on.
    if (continueReady && box.current?.contains(document.activeElement)) nextBtn.current?.focus();
  }, [continueReady, i]);

  const q = step.kind === "question" ? step.q : null;
  const showChoices = q && !revealing;
  const lastWrong = wrong.length > 0 && !solved;
  const canContinue = !revealing && (step.kind === "line" || solved);
  const isLast = i + 1 >= steps.length;

  return (
    <div ref={box} className="lt-dialogue" role="dialog" aria-label={`Talking with ${speaker}`}>
      <div className="lt-dialogue-head">
        <Portrait frame={frame} />
        <div>
          <div className="lt-speaker">{speaker}</div>
          <div className="lt-place">{place}</div>
        </div>
        <span className="lt-step">{i + 1} / {steps.length}</span>
        <button type="button" className="lt-close" aria-label="Close conversation" onClick={() => onClose(false)}>×</button>
      </div>
      <p
        className={`lt-say${step.kind === "line" && step.tone === "win" ? " lt-say-win" : ""}`}
        aria-live="polite"
        onClick={() => { if (revealing) setShown(text.length); }}
      >
        {text.slice(0, shown)}
        <span className="lt-say-rest" aria-hidden>{text.slice(shown)}</span>
      </p>
      {showChoices && (
        <ol className="lt-choices">
          {q.choices.map((c, idx) => {
            const isWrong = wrong.includes(idx);
            const isRight = solved && idx === q.correct;
            return (
              <li key={idx}>
                <button
                  type="button"
                  className={`lt-choice${isWrong ? " lt-choice-wrong" : ""}${isRight ? " lt-choice-right" : ""}`}
                  disabled={isWrong || (solved && !isRight)}
                  onClick={() => choose(idx)}
                >
                  <span className="lt-key">{idx + 1}</span>
                  <span>{c}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {step.kind === "line" && step.lesson && !revealing && (
        <div className="lt-lesson">
          <p><strong>In plain words:</strong> {step.lesson.plain}</p>
          <p className="lt-tech"><strong>Technically:</strong> {step.lesson.technical}</p>
        </div>
      )}
      {q && lastWrong && <p className="lt-hint" role="status"><strong>Hint:</strong> {q.hint}</p>}
      {q && solved && (
        <div className="lt-explain" role="status">
          <p><strong>Right!</strong> {q.plain}</p>
          <p className="lt-tech"><strong>Technically:</strong> {q.explain}</p>
        </div>
      )}
      <div className="lt-dialogue-foot">
        {canContinue ? (
          <button ref={nextBtn} type="button" className="lt-next" onClick={next}>
            {isLast ? "Done" : "Continue"} <span className="lt-keyhint">Space</span>
          </button>
        ) : (
          <span className="lt-foot-hint">
            {revealing ? "Space to show all" : q ? "Pick an answer: 1 to " + q.choices.length + ", or tap" : ""}
          </span>
        )}
      </div>
    </div>
  );
}
