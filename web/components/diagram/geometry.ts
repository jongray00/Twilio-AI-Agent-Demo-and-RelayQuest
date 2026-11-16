// Edge geometry shared by the live diagram and the whiteboard sketch (vendor-neutral).
export type Box = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };

const PAD = 8;

/** Where the ray from inside box n toward (tx, ty) leaves the box. */
export function boxExit(n: Box, ox: number, oy: number, tx: number, ty: number): Pt {
  const dx = tx - ox;
  const dy = ty - oy;
  if (dx === 0 && dy === 0) return { x: ox, y: oy };
  const tX = dx === 0 ? Infinity : (dx > 0 ? n.x + n.w - ox : n.x - ox) / dx;
  const tY = dy === 0 ? Infinity : (dy > 0 ? n.y + n.h - oy : n.y - oy) / dy;
  const t = Math.min(tX, tY);
  return { x: ox + dx * t, y: oy + dy * t };
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/**
 * Line ends for an arrow from box a to box b. Boxes side by side that overlap vertically (or stacked boxes that
 * overlap horizontally) get a straight horizontal (vertical) line, so a tall hub box keeps its arrows parallel.
 * Otherwise the line runs centre to centre. `off` shifts the line sideways (parallel arrows).
 */
export function endpoints(a: Box, b: Box, off = 0): [Pt, Pt] {
  const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
  const y0 = Math.max(a.y, b.y) + PAD, y1 = Math.min(a.y + a.h, b.y + b.h) - PAD;
  if (y1 >= y0 && (a.x + a.w <= b.x || b.x + b.w <= a.x)) {
    const right = a.x + a.w <= b.x;
    const y = clamp((y0 + y1) / 2 + (right ? off : -off), y0, y1);
    return right ? [{ x: a.x + a.w, y }, { x: b.x, y }] : [{ x: a.x, y }, { x: b.x + b.w, y }];
  }
  const x0 = Math.max(a.x, b.x) + PAD, x1 = Math.min(a.x + a.w, b.x + b.w) - PAD;
  if (x1 >= x0 && (a.y + a.h <= b.y || b.y + b.h <= a.y)) {
    const down = a.y + a.h <= b.y;
    const x = clamp((x0 + x1) / 2 + (down ? -off : off), x0, x1);
    return down ? [{ x, y: a.y + a.h }, { x, y: b.y }] : [{ x, y: a.y }, { x, y: b.y + b.h }];
  }
  const d = Math.hypot(bcx - acx, bcy - acy) || 1;
  const nx = (-(bcy - acy) / d) * off, ny = ((bcx - acx) / d) * off;
  return [
    boxExit(a, acx + nx, acy + ny, bcx + nx, bcy + ny),
    boxExit(b, bcx + nx, bcy + ny, acx + nx, acy + ny),
  ];
}

/** Unit normal of p1 -> p2 (rotated clockwise in svg space). */
export function normal(p1: Pt, p2: Pt): Pt {
  const d = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
  return { x: -(p2.y - p1.y) / d, y: (p2.x - p1.x) / d };
}

/** Point at fraction t along a straight or bowed segment; `bulge` is the sideways distance of the apex. */
export function pointAt(p1: Pt, p2: Pt, bulge: number, t: number): Pt {
  const n = normal(p1, p2);
  const b = 4 * t * (1 - t) * bulge;
  return { x: p1.x + (p2.x - p1.x) * t + n.x * b, y: p1.y + (p2.y - p1.y) * t + n.y * b };
}
