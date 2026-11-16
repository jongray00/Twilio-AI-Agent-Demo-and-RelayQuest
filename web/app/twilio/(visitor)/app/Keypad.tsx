"use client";

import { useState } from "react";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

type Props = {
  /** Sends one key to the call (Call.sendDigits). */
  onDigit: (digit: string) => void;
  /** The account number to show as a hint, for example "1001". */
  accountNumber?: string;
  className?: string;
};

/** On-screen phone keypad for a live call. Keyboard digits work too while it is focused. */
export function Keypad({ onDigit, accountNumber, className }: Props) {
  const [typed, setTyped] = useState("");
  const press = (k: string) => {
    onDigit(k);
    setTyped((t) => (t + k).slice(-8)); // k is one key or the whole account number
  };
  return (
    <div
      className={`cl-keypad ${className ?? ""}`}
      role="group"
      aria-label="Phone keypad"
      onKeyDown={(e) => {
        if (KEYS.includes(e.key) && !(e.target instanceof HTMLButtonElement && e.key === " ")) {
          e.preventDefault();
          press(e.key);
        }
      }}
    >
      {accountNumber ? (
        <>
          {/* One tap: the front desk's Gather waits only 6 s between keys, so typing slowly sends a partial number. */}
          <button type="button" className="cl-btn cl-btn-primary cl-keypad-send" onClick={() => press(accountNumber)}>
            Enter account number {accountNumber}
          </button>
          <p className="cl-keypad-hint">Or tap the keys quickly: the front desk waits about 6 seconds between keys.</p>
        </>
      ) : null}
      <output className="cl-keypad-typed" aria-live="polite" aria-label="Keys sent">
        {typed || " "}
      </output>
      <div className="cl-keypad-grid">
        {KEYS.map((k) => (
          <button key={k} type="button" className="cl-key" onClick={() => press(k)} aria-label={`Key ${k}`}>
            {k}
          </button>
        ))}
      </div>
    </div>
  );
}
