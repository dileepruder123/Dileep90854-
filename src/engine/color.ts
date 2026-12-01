import type { Fill } from "../model/types";
import { isPatternFill } from "../model/types";
export type RGBA = [number, number, number, number];

export function parseColor(s: string): RGBA {
  if (!s) return [0, 0, 0, 1];
  s = s.trim();
  if (s[0] === "#") {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    if ([r, g, b].some((n) => Number.isNaN(n))) return [0, 0, 0, 1];
    return [r, g, b, a];
  }
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(",").map((x) => parseFloat(x));
    return [p[0] || 0, p[1] || 0, p[2] || 0, p[3] === undefined ? 1 : p[3]];
  }
  return [0, 0, 0, 1];
}

const hx = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

export function toHex(r: number, g: number, b: number, a = 1): string {
  return "#" + hx(r) + hx(g) + hx(b) + (a < 0.999 ? hx(a * 255) : "");
}

export function isColor(s: unknown): s is string {
  return typeof s === "string" && (s[0] === "#" || s.startsWith("rgb"));
}

export function lerpColor(a: string, b: string, t: number): string {
  const p = parseColor(a);
  const q = parseColor(b);
  return toHex(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t, p[3] + (q[3] - p[3]) * t);
}

export function hex6(s: string): string {
  const [r, g, b] = parseColor(s);
  return toHex(r, g, b, 1);
}
export function alphaOf(s: string): number {
  return parseColor(s)[3];
}
export function withAlpha(s: string, a: number): string {
  const [r, g, b] = parseColor(s);
  return toHex(r, g, b, a);
}
export function rgbaCss(s: string, mul = 1): string {
  const [r, g, b, a] = parseColor(s);
  return `rgba(${r},${g},${b},${a * mul})`;
}

/** CSS background used to preview any Fill (solid, gradient ramp or tiling motif). */
export function fillCss(f: Fill): string {
  if (!f) return "transparent";
  if (typeof f === "string") return f;
  if (isPatternFill(f)) return f.color;
  const stops = [...f.stops].sort((a, b) => a.o - b.o).map((s) => `${s.c} ${Math.round(s.o * 100)}%`).join(", ");
  return f.type === "linear"
    ? `linear-gradient(${90 - f.angle}deg, ${stops})`
    : `radial-gradient(circle at 50% 50%, ${stops})`;
}
