// Categorical palette validated with the dataviz skill's validate_palette.js (light surface):
// lightness band, chroma floor, CVD separation (worst adjacent dE 11.7), normal-vision floor, contrast >= 3:1.
// Three series is the ceiling; a fourth category folds into "Other" (neutral).
export const SERIES = ["#14948a", "#d9772b", "#6b5ba8"] as const;
export const OTHER = "#8a9a9d";
export const SURFACE = "#ffffff";
export const GRID = "#e1e6e8";
export const INK = "#1b2b2d";
export const INK_MUTED = "#5b6b6e";

export const seriesColor = (i: number) => (i < SERIES.length ? SERIES[i] : OTHER);

export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function fmt(v: number): string {
  if (Math.abs(v) >= 10000) return `${Math.round(v / 1000)}K`;
  return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
}
