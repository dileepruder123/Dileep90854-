// Image Trace: threshold a bitmap, extract contours with marching squares,
// simplify, and emit vector PathNodes. Pure math on pixel data (testable in
// Node); the canvas wrapper lives in ui/Panels2.tsx.

import type { PathNode } from "../model/types";

export interface TraceOptions {
  threshold: number; // 0..255 luminance cutoff
  minArea: number; // drop contours smaller than this (px²)
  simplify: number; // Douglas–Peucker epsilon (px)
  invert: boolean;
}

export const DEFAULT_TRACE: TraceOptions = { threshold: 128, minArea: 24, simplify: 1.6, invert: false };

/** Luminance of one pixel from RGBA data. */
export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Binarise an RGBA buffer into a 0/1 grid (1 = foreground). */
export function binarize(data: Uint8ClampedArray, w: number, h: number, o: TraceOptions): Uint8Array {
  const grid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = data[i + 3];
      let fg = a > 128 && luminance(data[i], data[i + 1], data[i + 2]) < o.threshold;
      if (o.invert) fg = !fg;
      grid[y * w + x] = fg ? 1 : 0;
    }
  }
  return grid;
}

type Pt = [number, number];

function contourArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

/**
 * Marching-squares contour extraction on a binary grid.
 * Returns closed polylines in pixel coordinates.
 */
export function marchingSquares(grid: Uint8Array, w: number, h: number): Pt[][] {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : grid[y * w + x]);
  const edgePt = (x: number, y: number, edge: number): Pt => {
    switch (edge) {
      case 0: return [x + 0.5, y]; // top
      case 1: return [x + 1, y + 0.5]; // right
      case 2: return [x + 0.5, y + 1]; // bottom
      default: return [x, y + 0.5]; // left
    }
  };
  const key = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;

  // 1. Collect boundary segments from the marching-squares case table.
  const segs: { a: Pt; b: Pt; ka: string; kb: string }[] = [];
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const tl = at(x, y), tr = at(x + 1, y), br = at(x + 1, y + 1), bl = at(x, y + 1);
      const idx = tl * 8 + tr * 4 + br * 2 + bl;
      if (idx === 0 || idx === 15) continue;
      const table: Record<number, [number, number][]> = {
        1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 5: [[3, 0], [2, 1]],
        6: [[0, 2]], 7: [[3, 0]], 8: [[0, 3]], 9: [[0, 2]], 10: [[0, 1], [3, 2]],
        11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]],
      };
      for (const [e1, e2] of table[idx] ?? []) {
        const a = edgePt(x, y, e1);
        const b = edgePt(x, y, e2);
        segs.push({ a, b, ka: key(a), kb: key(b) });
      }
    }
  }

  // 2. Undirected adjacency: point key -> segment indices.
  const adj = new Map<string, number[]>();
  const link = (k: string, i: number) => {
    const list = adj.get(k);
    if (list) list.push(i);
    else adj.set(k, [i]);
  };
  segs.forEach((s, i) => {
    link(s.ka, i);
    link(s.kb, i);
  });

  /** Walk a closed loop starting from segment `first`. */
  const walk = (first: number, used: Set<number>): Pt[] => {
    const pts: Pt[] = [segs[first].a, segs[first].b];
    used.add(first);
    let cur = segs[first].kb;
    const startKey = segs[first].ka;
    for (let guard = 0; guard < segs.length + 4; guard++) {
      const next = (adj.get(cur) ?? []).find((i) => !used.has(i));
      if (next === undefined) break;
      used.add(next);
      const seg = segs[next];
      const outgoing = seg.ka === cur ? seg.kb : seg.ka;
      if (outgoing === startKey) break;
      pts.push(seg.ka === cur ? seg.b : seg.a);
      cur = outgoing;
    }
    return pts;
  };

  // 3. Trace every unused segment; drop degenerate loops.
  const contours: Pt[][] = [];
  const used = new Set<number>();
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    const pts = walk(i, used);
    if (pts.length >= 4) contours.push(pts);
  }
  return contours;
}

/** Douglas–Peucker simplification for a closed polyline. */
export function simplifyClosed(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 4 || eps <= 0) return pts;
  const dist = (p: Pt, a: Pt, b: Pt) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1e-9;
    return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
  };
  const dp = (list: Pt[]): Pt[] => {
    if (list.length < 3) return list;
    let maxD = 0;
    let maxI = -1;
    for (let i = 1; i < list.length - 1; i++) {
      const d = dist(list[i], list[0], list[list.length - 1]);
      if (d > maxD) { maxD = d; maxI = i; }
    }
    if (maxD <= eps || maxI < 0) return [list[0], list[list.length - 1]];
    return [...dp(list.slice(0, maxI + 1)).slice(0, -1), ...dp(list.slice(maxI))];
  };
  // Split the closed loop at its two farthest-apart points, simplify both halves.
  let far = 0;
  let farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > farD) { farD = d; far = i; }
  }
  const half1 = [...pts.slice(0, far + 1)];
  const half2 = [...pts.slice(far), pts[0]];
  const s1 = dp(half1);
  const s2 = dp(half2);
  return [...s1.slice(0, -1), ...s2.slice(0, -1)];
}

/** Convert simplified polylines to PathNodes (straight segments, no handles). */
export function contoursToNodes(contours: Pt[][]): { nodes: PathNode[]; closed: boolean }[] {
  return contours
    .filter((c) => c.length >= 3)
    .map((c) => ({
      nodes: c.map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 })),
      closed: true,
    }));
}

/** Full pipeline: RGBA pixels -> vector contours. */
export function traceImage(data: Uint8ClampedArray, w: number, h: number, o: TraceOptions): { nodes: PathNode[]; closed: boolean }[] {
  const grid = binarize(data, w, h, o);
  const contours = marchingSquares(grid, w, h).filter((c) => contourArea(c) >= o.minArea);
  const simplified = contours.map((c) => simplifyClosed(c, o.simplify));
  return contoursToNodes(simplified);
}
