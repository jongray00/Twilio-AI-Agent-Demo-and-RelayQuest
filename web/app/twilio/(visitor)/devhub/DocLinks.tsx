import type { DocLink } from "./data";

/** Twilio docs chips. They open in a new tab. */
export function DocLinks({ items, label = "Twilio docs" }: { items: readonly DocLink[]; label?: string }) {
  return (
    <p className="dh-links">
      <span className="dh-links-l">{label}</span>
      {items.map((d) => (
        <a key={d.url} className="dh-chip" href={d.url} target="_blank" rel="noopener">{d.label}</a>
      ))}
    </p>
  );
}
