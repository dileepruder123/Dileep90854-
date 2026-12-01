import type { Tween } from "../model/types";

/** Animate-style simple ease: -100 (ease in) .. +100 (ease out). */
export function simpleEase(t: number, amt: number): number {
  if (!amt) return t;
  const k = Math.min(100, Math.abs(amt)) / 100;
  const p = 1 + k * 2;
  return amt < 0 ? Math.pow(t, p) : 1 - Math.pow(1 - t, p);
}

/** CSS-style cubic-bezier easing, Newton-Raphson with bisection fallback. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (s: number) => ((ax * s + bx) * s + cx) * s;
  const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  let s = t;
  for (let i = 0; i < 6; i++) {
    const e = sx(s) - t;
    if (Math.abs(e) < 1e-5) return ((ay * s + by) * s + cy) * s;
    const d = dx(s);
    if (Math.abs(d) < 1e-6) break;
    s -= e / d;
  }
  let lo = 0;
  let hi = 1;
  s = t;
  for (let i = 0; i < 24; i++) {
    const e = sx(s);
    if (Math.abs(e - t) < 1e-5) break;
    if (e < t) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  return ((ay * s + by) * s + cy) * s;
}

export function applyEase(t: number, tw: Pick<Tween, "ease" | "bez">): number {
  if (tw.bez && tw.bez.length === 4) return cubicBezier(tw.bez[0], tw.bez[1], tw.bez[2], tw.bez[3], t);
  return simpleEase(t, tw.ease);
}

export const EASE_PRESETS: { name: string; bez: number[] | null; ease: number }[] = [
  { name: "Linear", bez: null, ease: 0 },
  { name: "Ease In", bez: null, ease: -100 },
  { name: "Ease Out", bez: null, ease: 100 },
  { name: "In-Out", bez: [0.42, 0, 0.58, 1], ease: 0 },
  { name: "Back", bez: [0.34, 1.56, 0.64, 1], ease: 0 },
  { name: "Snap", bez: [0.8, 0, 0.2, 1], ease: 0 },
];
