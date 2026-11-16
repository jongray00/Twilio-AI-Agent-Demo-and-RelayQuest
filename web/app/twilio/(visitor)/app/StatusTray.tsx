"use client";

import type { VisitorHandoff } from "@/lib/visitor-api";

const REASONS: Record<string, string> = {
  clinical: "Medical question",
  clinical_question: "Medical question",
  medical: "Medical question",
  medical_question: "Medical question",
  medication: "Medication question",
  billing: "Billing",
  urgent: "Urgent",
  other: "Needs a person",
};

/** A reason is a short code or the agent's own words (cut at 80 characters by the backend: end on a whole word). */
export function reasonText(code: string): string {
  if (REASONS[code]) return REASONS[code];
  let t = code.replace(/_/g, " ").trim();
  if (t.length >= 80) t = `${t.slice(0, t.lastIndexOf(" ") > 40 ? t.lastIndexOf(" ") : 80).replace(/[\s,(]+$/, "")}…`;
  return t.replace(/^\w/, (c) => c.toUpperCase());
}

type Props = {
  current?: string;
  verified: boolean;
  confirmed: string | null;
  handoffAsked: boolean;
  handoff: VisitorHandoff | null;
  inVoice: boolean;
  onTryVoice: () => void;
  /** Which row changed a moment ago (it glows briefly). */
  lit: { verify: boolean; confirm: boolean; staff: boolean };
};

/**
 * What changed for Maria, one line each, inside the chat card: the appointment (confirmed on screen, never by
 * text), the identity check (simulated Verify) and what the front desk receives on a handoff.
 */
export function StatusTray({ current, verified, confirmed, handoffAsked, handoff, inVoice, onTryVoice, lit }: Props) {
  return (
    <ul className="cl-tray" aria-label="Your visit">
      <li className={`cl-tray-row ${lit.confirm ? "is-lit" : ""}`} data-tour="confirm" data-testid="tray-appointment">
        <span className="cl-tray-k">Appointment</span>
        {confirmed ? (
          <span className="cl-tray-v">
            <span className="cl-tray-ok" aria-hidden="true">&#10003;</span> {confirmed} <span className="cl-tray-note">shown here, not by text</span>
          </span>
        ) : (
          <span className="cl-tray-v">{current ?? "Loading…"}</span>
        )}
      </li>
      {verified ? (
        <li className={`cl-tray-row ${lit.verify ? "is-lit" : ""}`} data-tour="verify">
          <span className="cl-tray-k">Identity</span>
          <span className="cl-tray-v">
            <span className="cl-tray-ok" aria-hidden="true">&#10003;</span> Checked <span className="cl-tray-note">simulated Verify: this demo sends no codes</span>
          </span>
        </li>
      ) : null}
      {handoffAsked ? (
        <li className={`cl-tray-row ${lit.staff ? "is-lit" : ""}`} data-tour="staff" data-testid="tray-staff">
          <span className="cl-tray-k">Front desk</span>
          <span className="cl-tray-v">
            <span className="cl-tray-clamp" title={handoff ? `${reasonText(handoff.reason)}. ${handoff.summary}` : undefined}>
              {handoff ? (
                <>
                  <strong>{reasonText(handoff.reason)}.</strong> {handoff.summary}
                </>
              ) : (
                "Handed off. Loading the summary…"
              )}
            </span>
            {!inVoice ? (
              <>
                {" "}
                <button type="button" className="cl-linkbtn" onClick={onTryVoice}>
                  Hear the front desk on a call
                </button>
              </>
            ) : null}
          </span>
        </li>
      ) : null}
    </ul>
  );
}
