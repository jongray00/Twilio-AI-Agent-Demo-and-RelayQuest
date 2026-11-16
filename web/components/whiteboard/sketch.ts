// Hand-rolled, deterministic "marker" geometry. Every shape takes a noise array and an amplitude;
// amplitude 0 gives the exact clean shape, so a morph is amplitude going to 0.

export function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** n stable values in [-1, 1] for a given id. */
export function noise(id: string, n: number): number[] {
  const r = mulberry32(hash(id));
  return Array.from({ length: n }, () => r() * 2 - 1);
}

type P = { x: number; y: number };
const f = (n: number) => n.toFixed(2);
const pt = (p: P) => `${f(p.x)} ${f(p.y)}`;
const unit = (a: P, b: P): P => {
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
};
const KAPPA = 0.5523;

/** Rounded rectangle drawn as four bowed edges and four corner curves; needs 16 noise values. */
export function roughRectPath(x: number, y: number, w: number, h: number, r: number, k: number[], amp: number): string {
  const c: P[] = [
    { x: x + k[0] * amp, y: y + k[1] * amp },
    { x: x + w + k[2] * amp, y: y + k[3] * amp },
    { x: x + w + k[4] * amp, y: y + h + k[5] * amp },
    { x: x + k[6] * amp, y: y + h + k[7] * amp },
  ];
  let d = "";
  let first: P = c[0];
  for (let i = 0; i < 4; i++) {
    const a = c[i];
    const b = c[(i + 1) % 4];
    const n = c[(i + 2) % 4];
    const u = unit(a, b);
    const v = unit(b, n);
    const s: P = { x: a.x + u.x * r, y: a.y + u.y * r };
    const e: P = { x: b.x - u.x * r, y: b.y - u.y * r };
    if (i === 0) {
      first = s;
      d += `M${pt(s)}`;
    }
    const bow = k[8 + i] * amp * 0.9;
    const ctrl: P = { x: (s.x + e.x) / 2 - u.y * bow, y: (s.y + e.y) / 2 + u.x * bow };
    d += ` Q${pt(ctrl)} ${pt(e)}`;
    const end: P =
      i === 3
        ? { x: first.x + k[12] * amp * 1.3, y: first.y + k[13] * amp * 1.3 }
        : { x: b.x + v.x * r, y: b.y + v.y * r };
    const c1: P = { x: e.x + (b.x - e.x) * KAPPA, y: e.y + (b.y - e.y) * KAPPA };
    const c2: P = { x: end.x + (b.x - end.x) * KAPPA, y: end.y + (b.y - end.y) * KAPPA };
    d += ` C${pt(c1)} ${pt(c2)} ${pt(end)}`;
  }
  return d;
}

const HEAD = 13;

/** A slightly bowed line (plus an optional deliberate `bulge`, the sideways distance of its apex) from a to b with a hand-drawn V arrowhead at the end (and start if bidirectional). Needs 8 noise values. */
export function roughEdge(a: P, b: P, bidirectional: boolean, k: number[], amp: number, bulge = 0): { line: string; heads: string } {
  const a2: P = { x: a.x + k[0] * amp * 0.7, y: a.y + k[1] * amp * 0.7 };
  const b2: P = { x: b.x + k[2] * amp * 0.7, y: b.y + k[3] * amp * 0.7 };
  const u = unit(a, b);
  const bow = k[4] * amp * 1.6 + bulge * 2;
  const ctrl: P = { x: (a2.x + b2.x) / 2 - u.y * bow, y: (a2.y + b2.y) / 2 + u.x * bow };
  const line = `M${pt(a2)} Q${pt(ctrl)} ${pt(b2)}`;
  const head = (tip: P, from: P, spread: number) => {
    const ang = Math.atan2(tip.y - from.y, tip.x - from.x) + Math.PI;
    const l = HEAD * (1 + k[5] * amp * 0.05);
    const p1: P = { x: tip.x + Math.cos(ang + 0.45 + spread) * l, y: tip.y + Math.sin(ang + 0.45 + spread) * l };
    const p2: P = { x: tip.x + Math.cos(ang - 0.45 - spread) * l, y: tip.y + Math.sin(ang - 0.45 - spread) * l };
    return `M${pt(p1)} L${pt(tip)} L${pt(p2)}`;
  };
  let heads = head(b2, ctrl, k[6] * amp * 0.02);
  if (bidirectional) heads += ` ${head(a2, ctrl, k[7] * amp * 0.02)}`;
  return { line, heads };
}

/** Squiggly underline for the title. */
export function underlinePath(x: number, y: number, w: number): string {
  return `M${f(x)} ${f(y)} Q${f(x + w * 0.25)} ${f(y - 5)} ${f(x + w * 0.5)} ${f(y + 1)} T${f(x + w)} ${f(y - 2)}`;
}
