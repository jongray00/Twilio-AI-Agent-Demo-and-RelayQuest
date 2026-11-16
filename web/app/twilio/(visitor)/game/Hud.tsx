"use client";
// Cabinet HUD: status bar in the bezel, zone markers over the lake, and the objective and badge side cards.
import type { ZoneId } from "@/lib/visitor-events";
import { ZONES } from "./content";
import { progressLabel, type GameState } from "./progress";

export const OBJECTIVE = "Learn how an AI Agent is built, then call one at the phone box.";

const zoneKeys = (state: GameState) => Math.min(state.zone, ZONES.length);

/** One line above the screen: zone counter, keys earned, sound toggle. */
export function HudBar({ state, muted, onToggleSound }: { state: GameState; muted: boolean; onToggleSound(): void }) {
  const allOpen = state.zone >= ZONES.length;
  const here = allOpen ? "Phone box" : ZONES[state.zone].building;
  return (
    <div className="lt-hudbar" aria-label="Game status" role="group">
      <span className={`lt-hud-zone${allOpen ? " lt-hud-done" : ""}`}>
        <span data-testid="progress">{progressLabel(state)}</span>
        <span className="lt-hud-here"> &middot; {here}</span>
      </span>
      <span className="lt-hud-keys">Keys {zoneKeys(state)}/{ZONES.length}</span>
      <button type="button" className="lt-sound" onClick={onToggleSound} aria-pressed={!muted}>
        <span aria-hidden>&#9835; </span>Sound {muted ? "off" : "on"}
      </button>
    </div>
  );
}

/** Zone markers floating on the lake at the bottom of the screen. Only the chips take pointer input. */
export function ZoneOverlay({ state, lit = [] }: { state: GameState; lit?: ZoneId[] }) {
  const allOpen = state.zone >= ZONES.length;
  const phone = state.finale === "done" ? "done" : allOpen ? "now" : "lock";
  return (
    <ol className="lt-zones" aria-label="Zones">
      {ZONES.map((z, i) => {
        const st = i < state.zone ? "done" : i === state.zone ? "now" : "lock";
        const word = st === "done" ? "cleared" : st === "now" ? "current" : "not open yet";
        return (
          <li
            key={z.id}
            className={`lt-zb lt-zb-${st}${lit.includes(z.id) ? " lt-zb-lit" : ""}`}
            title={`Zone ${i + 1}: ${z.building} (${word})`}
            aria-current={st === "now" ? "step" : undefined}
          >
            <span className="lt-zb-b" aria-hidden>{st === "done" ? "✓" : i + 1}</span>
            <span className="lt-zb-n">
              <span className="lt-sr">Zone {i + 1}: </span>{z.building}<span className="lt-sr">, {word}</span>
            </span>
          </li>
        );
      })}
      <li className={`lt-zb lt-zb-${phone} lt-zb-phone`} title="Phone box" aria-current={phone === "now" ? "step" : undefined}>
        <span className="lt-zb-b" aria-hidden>&#9742;</span>
        <span className="lt-zb-n">Phone box<span className="lt-sr">{phone === "done" ? ", done" : phone === "now" ? ", open" : ", locked"}</span></span>
      </li>
    </ol>
  );
}

/** Left card: objective and controls. */
export function ObjectiveCard() {
  return (
    <aside className="lt-side lt-side-obj" aria-label="Objective and controls">
      <h2 className="lt-side-h">Objective</h2>
      <p data-testid="objective">{OBJECTIVE}</p>
      <h3 className="lt-side-k">Controls</h3>
      <p><kbd>&larr;</kbd><kbd>&uarr;</kbd><kbd>&darr;</kbd><kbd>&rarr;</kbd> or <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> to walk</p>
      <p><kbd>E</kbd> or <kbd>Space</kbd> to talk</p>
      <p><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> to answer</p>
      <p className="lt-side-note">On touch: tap to walk, tap a person to talk.</p>
    </aside>
  );
}

/** Right card: the zone keys, bonus badges, and Start over. */
export function BadgeCard({ state, badgePop, onRestart }: { state: GameState; badgePop: string | null; onRestart(): void }) {
  const keys = ZONES.map((z) => z.badge);
  const bonus = state.badges.filter((b) => !keys.includes(b));
  return (
    <aside className="lt-side lt-side-badges" aria-label="Badges">
      <h2 className="lt-side-h">Badges</h2>
      <ul className="lt-keys">
        {keys.map((b) => {
          const got = state.badges.includes(b);
          return (
            <li key={b} className={`lt-keyrow${got ? "" : " lt-keyrow-off"}${badgePop === b ? " lt-badge-pop" : ""}`}>
              <span className="lt-keyicon" aria-hidden>{got ? <span className="lt-badge-icon" /> : "?"}</span>
              {b}<span className="lt-sr">{got ? ", earned" : ", not earned yet"}</span>
            </li>
          );
        })}
      </ul>
      {bonus.length > 0 && (
        <>
          <h3 className="lt-side-k">Bonus</h3>
          <ul className="lt-keys">
            {bonus.map((b) => (
              <li key={b} className={`lt-keyrow${badgePop === b ? " lt-badge-pop" : ""}`}>
                <span className="lt-keyicon" aria-hidden><span className="lt-badge-icon" /></span>{b}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 className="lt-side-k">Options</h3>
      <p className="lt-side-opts">
        <button type="button" className="lt-link" onClick={onRestart}>Start over</button>
      </p>
    </aside>
  );
}
