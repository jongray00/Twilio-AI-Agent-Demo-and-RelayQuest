"use client";

import Link from "next/link";
import { NODES, ZONES, type NodeId } from "./diagram";

/** How long a node stays lit after the event that used it. */
export const LIT_MS = 4000;

type Props = {
  /** When each node was last used (ms since epoch). */
  litAt: Partial<Record<NodeId, number>>;
  now: number;
  /** The newest thing that happened, in plain words. */
  lastLine: string | null;
  architectureHref: string;
};

/**
 * The visitor's own architecture board. Plain HTML (not a scaled drawing) so every label stays at least 14 px,
 * on a phone and on a screen share.
 */
export function LiveDiagram({ litAt, now, lastLine, architectureHref }: Props) {
  return (
    <section className="cl-diagram" data-tour="diagram" aria-labelledby="diagram-h">
      <div className="cl-diagram-head">
        <h2 id="diagram-h" className="cl-diagram-title">How your conversation runs</h2>
        <Link href={architectureHref} className="cl-archlink" data-tour="architecture-link">
          See the whole build <span aria-hidden="true">&rarr;</span>
        </Link>
      </div>
      <div className="cl-legend" aria-hidden="true">
        <span className="cl-legend-item">
          <span className="cl-swatch cl-swatch-lit" /> Lit = used a moment ago
        </span>
        <span className="cl-legend-item">
          <span className="cl-swatch cl-swatch-used" /> Used earlier in this visit
        </span>
      </div>
      <div className="cl-zones">
        {ZONES.map((z) => (
          <div key={z.id} className={`cl-zone cl-zone-${z.id}`}>
            <p className="cl-zone-label">{z.label}</p>
            <ul className="cl-nodes">
              {z.nodes.map((id) => {
                const n = NODES[id];
                const t = litAt[id];
                const lit = t !== undefined && now - t < LIT_MS;
                const used = t !== undefined;
                return (
                  <li
                    key={id}
                    className={`cl-node ${lit ? "is-lit" : used ? "is-used" : ""}`}
                    data-node={id}
                    aria-label={`${n.label}, ${n.sub}${lit ? ", in use now" : used ? ", used earlier" : ""}`}
                  >
                    <span className="cl-node-label">{n.label}</span>
                    <span className="cl-node-sub">{n.sub}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <p className="cl-justnow" aria-live="polite">
        <span className="cl-justnow-k">Latest</span> {lastLine ?? "Waiting for your first message."}
      </p>
    </section>
  );
}

/** Small chips inside the chat card that light with the diagram, so a spotlighted chat still shows the lights. */
export function ActivityStrip({ litAt, now }: { litAt: Partial<Record<NodeId, number>>; now: number }) {
  const on = (Object.keys(litAt) as NodeId[])
    .filter((id) => now - (litAt[id] ?? 0) < LIT_MS)
    .sort((a, b) => (litAt[a] ?? 0) - (litAt[b] ?? 0));
  return (
    <div className="cl-activity" aria-hidden="true">
      <span className="cl-activity-k">Lit now:</span>
      {on.length === 0 ? <span className="cl-activity-none">nothing</span> : null}
      {on.map((id) => (
        <span key={id} className="cl-chip-lit">
          {NODES[id].label}
        </span>
      ))}
    </div>
  );
}
