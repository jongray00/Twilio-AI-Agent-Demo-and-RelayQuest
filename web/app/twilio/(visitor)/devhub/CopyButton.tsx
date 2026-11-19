"use client";

import { useState } from "react";

/** Copies `text` to the clipboard and says so for two seconds. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      /* clipboard blocked: the text is still on screen to select */
    }
  };
  return (
    <button type="button" className="dh-copy" onClick={copy} aria-label={label}>
      {done ? "Copied" : "Copy"}
    </button>
  );
}
