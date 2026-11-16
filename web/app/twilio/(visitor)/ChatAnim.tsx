"use client";

import { useEffect, useState } from "react";

const MSGS = [
  { who: "me", text: "Can I move my next appointment?" },
  { who: "ava", text: "Sure. I have Monday at 11:00 or 1:40. Which works?" },
  { who: "me", text: "Monday at 11:00 works" },
  { who: "ava", text: "Done. Your visit is now Monday at 11:00. The confirmation is on your screen." },
] as const;
const CHIPS = ["ConversationRelay", "Agent Connect", "Tools"];

type View = { shown: number; typing: boolean; chip: number; fade: boolean };
// [view, ms to wait before the next step]
const STEPS: [View, number][] = [
  [{ shown: 0, typing: false, chip: -1, fade: false }, 700],
  [{ shown: 1, typing: false, chip: -1, fade: false }, 1200],
  [{ shown: 1, typing: true, chip: 0, fade: false }, 1400],
  [{ shown: 2, typing: false, chip: 0, fade: false }, 1500],
  [{ shown: 3, typing: false, chip: -1, fade: false }, 1200],
  [{ shown: 3, typing: true, chip: 2, fade: false }, 1500],
  [{ shown: 4, typing: false, chip: 2, fade: false }, 3000],
  [{ shown: 4, typing: false, chip: -1, fade: true }, 900],
];

/** Looping simulated chat between a customer and Ava. Static (full conversation) under reduced motion. */
export function ChatAnim() {
  const [v, setV] = useState<View>({ shown: MSGS.length, typing: false, chip: -1, fade: false });

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let i = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const [view, wait] = STEPS[i];
      setV(view);
      i = (i + 1) % STEPS.length;
      timer = setTimeout(run, wait);
    };
    const onVis = () => {
      clearTimeout(timer);
      if (!document.hidden) run();
    };
    if (!document.hidden) run();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <div className="cl-chat" role="img" aria-label="A simulated chat: a customer asks Ava to move an appointment and Ava reschedules it to Monday at 11:00">
      <div className={"cl-chat-log" + (v.fade ? " is-fade" : "")} aria-hidden="true">
        {MSGS.slice(0, v.shown).map((m, k) => (
          <div key={k} className={"cl-bub cl-bub-" + m.who}>
            <span className="cl-bub-who">{m.who === "me" ? "Customer" : "Ava"}</span>
            {m.text}
          </div>
        ))}
        {v.typing && (
          <div className="cl-bub cl-bub-ava cl-typing" key="t">
            <span /><span /><span />
          </div>
        )}
      </div>
      <div className="cl-chat-chips" aria-hidden="true">
        {CHIPS.map((c, k) => (
          <span key={c} className={"cl-chat-chip" + (v.chip === k ? " is-on" : "")}>{c}</span>
        ))}
      </div>
    </div>
  );
}
