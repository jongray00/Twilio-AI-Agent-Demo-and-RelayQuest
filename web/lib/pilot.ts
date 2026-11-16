// Helpers for the 7 and 30 day views, which read the illustrative weekly pilot data (pure functions).

/** Daily values for the last `days` days of the pilot: weekly values are week-end anchors, linear in between. */
export function dailySeries(weekly: number[], days: number): { labels: string[]; values: number[] } {
  const total = weekly.length * 7;
  const at = (day: number) => {
    // day 1..total; week i ends on day 7 * (i + 1)
    const pos = day / 7 - 1;
    if (pos <= 0) return weekly[0];
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, weekly.length - 1);
    return weekly[lo] + (weekly[hi] - weekly[lo]) * (pos - lo);
  };
  const first = total - days + 1;
  const values: number[] = [];
  const labels: string[] = [];
  for (let d = first; d <= total; d++) {
    values.push(Math.round(at(d) * 10) / 10);
    labels.push(`D${d}`);
  }
  return { labels, values };
}

export const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
/** The last `weeks` entries: 1 for the 7 day view, 4 for the 30 day view. */
export const tail = <T,>(a: T[], weeks: number) => a.slice(-weeks);
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const money = (v: number) => (v >= 1000 ? `$${r1(v / 1000)}K` : `$${Math.round(v)}`);
