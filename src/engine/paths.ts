// Path node operations: join, split, simplify, smooth, straighten, optimise and
// procedural spirals. Everything is plain geometry on `PathNode[]`, so the same
// helpers serve the stage tools, the Modify menu and the tests.
import type { PathNode } from "../model/types";
import { flattenNodes } from "./geometry";

export function cloneNodes(nodes: PathNode[]): PathNode[] {
  return nodes.map((n) => ({ ...n }));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Insert a real anchor on the outline closest to `q` (local coordinates),
 * splitting the segment with de Casteljau so the curve does not change shape.
 * Returns null when the closest point is farther than `maxDist`.
 */
export function insertAnchorAt(
  nodes: PathNode[], closed: boolean, q: [number, number], maxDist = Infinity,
): { nodes: PathNode[]; index: number; dist: number } | null {
  if (nodes.length < 2) return null;
  const n = nodes.length;
  const segCount = closed ? n : n - 1;
  let best: { i: number; t: number; dist: number } | null = null;
  for (let i = 0; i < segCount; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    const p0 = [a.x, a.y] as const;
    const p1 = [a.x + a.ox, a.y + a.oy] as const;
    const p2 = [b.x + b.ix, b.y + b.iy] as const;
    const p3 = [b.x, b.y] as const;
    const STEPS = 24;
    for (let k = 0; k <= STEPS; k++) {
      const t = k / STEPS;
      const u = 1 - t;
      const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
      const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
      const d = Math.hypot(x - q[0], y - q[1]);
      if (!best || d < best.dist) best = { i, t, dist: d };
    }
  }
  if (!best || best.dist > maxDist) return null;
  const { i, t } = best;
  const a = nodes[i];
  const b = nodes[(i + 1) % n];
  const p0: [number, number] = [a.x, a.y];
  const p1: [number, number] = [a.x + a.ox, a.y + a.oy];
  const p2: [number, number] = [b.x + b.ix, b.y + b.iy];
  const p3: [number, number] = [b.x, b.y];
  const c1: [number, number] = [lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t)];
  const c2: [number, number] = [lerp(p1[0], p2[0], t), lerp(p1[1], p2[1], t)];
  const c3: [number, number] = [lerp(p2[0], p3[0], t), lerp(p2[1], p3[1], t)];
  const d1: [number, number] = [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t)];
  const d2: [number, number] = [lerp(c2[0], c3[0], t), lerp(c2[1], c3[1], t)];
  const mid: [number, number] = [lerp(d1[0], d2[0], t), lerp(d1[1], d2[1], t)];
  const out = cloneNodes(nodes);
  // first half: the original start node keeps a shorter out-handle
  out[i].ox = c1[0] - p0[0];
  out[i].oy = c1[1] - p0[1];
  // second half: the end node gets a shorter in-handle
  const bIdx = (i + 1) % n;
  out[bIdx].ix = c3[0] - p3[0];
  out[bIdx].iy = c3[1] - p3[1];
  const node: PathNode = {
    x: mid[0], y: mid[1],
    ix: d1[0] - mid[0], iy: d1[1] - mid[1],
    ox: d2[0] - mid[0], oy: d2[1] - mid[1],
  };
  const index = i + 1;
  out.splice(index, 0, node);
  return { nodes: out, index, dist: best.dist };
}

/** Distance between two anchors (handles ignored). */
function dist(a: PathNode, b: PathNode): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export interface PathData {
  nodes: PathNode[];
  closed: boolean;
}

/**
 * Join two paths end to end. The closest pair of endpoints is chosen and the
 * connecting segment gets flat handles, so the join reads as a corner.
 */
export function joinPaths(a: PathData, b: PathData): PathData {
  const aNodes = cloneNodes(a.nodes);
  const bNodes = cloneNodes(b.nodes);
  if (!aNodes.length) return { nodes: bNodes, closed: b.closed };
  if (!bNodes.length) return { nodes: aNodes, closed: a.closed };
  if (a.closed || b.closed) {
    // closed paths concatenate as separate rings, which a single PathObj cannot
    // hold; joining returns the outer ring so the caller can decide.
    return { nodes: aNodes.concat(bNodes), closed: a.closed };
  }
  const ends = [
    { a: 0, b: 0, d: dist(aNodes[0], bNodes[0]), revA: true, revB: false },
    { a: 0, b: bNodes.length - 1, d: dist(aNodes[0], bNodes[bNodes.length - 1]), revA: true, revB: true },
    { a: aNodes.length - 1, b: 0, d: dist(aNodes[aNodes.length - 1], bNodes[0]), revA: false, revB: false },
    {
      a: aNodes.length - 1,
      b: bNodes.length - 1,
      d: dist(aNodes[aNodes.length - 1], bNodes[bNodes.length - 1]),
      revA: false,
      revB: true,
    },
  ].sort((x, y) => x.d - y.d)[0];
  const A = ends.revA ? aNodes.slice().reverse() : aNodes;
  const B = ends.revB ? bNodes.slice().reverse() : bNodes;
  const nodes = A.concat(B);
  // flat handles on the seam so the join is a corner, not a loop
  const ai = A.length - 1;
  nodes[ai] = { ...nodes[ai], ox: 0, oy: 0 };
  nodes[ai + 1] = { ...nodes[ai + 1], ix: 0, iy: 0 };
  return { nodes, closed: false };
}

/** Split an open path at one anchor into two paths that share that point. */
export function splitPathAt(nodes: PathNode[], index: number): { a: PathData; b: PathData } | null {
  if (nodes.length < 3 || index <= 0 || index >= nodes.length - 1) return null;
  const left = cloneNodes(nodes.slice(0, index + 1));
  const right = cloneNodes(nodes.slice(index));
  left[left.length - 1] = { ...left[left.length - 1], ox: 0, oy: 0 };
  right[0] = { ...right[0], ix: 0, iy: 0 };
  return { a: { nodes: left, closed: false }, b: { nodes: right, closed: false } };
}

/** Ramer–Douglas–Peucker over already-flattened points. */
function rdp(points: number[][], eps: number): number[][] {
  if (points.length < 3) return points.slice();
  const first = points[0];
  const last = points[points.length - 1];
  let index = -1;
  let maxD = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const dx = last[0] - first[0];
    const dy = last[1] - first[1];
    const len = Math.hypot(dx, dy) || 1;
    const d = Math.abs((p[0] - first[0]) * dy - (p[1] - first[1]) * dx) / len;
    if (d > maxD) {
      maxD = d;
      index = i;
    }
  }
  if (maxD <= eps || index < 0) return [first, last];
  const left = rdp(points.slice(0, index + 1), eps);
  const right = rdp(points.slice(index), eps);
  return left.slice(0, -1).concat(right);
}

/** Rebuild smooth Catmull-Rom handles for a node ring. */
export function smoothHandles(nodes: PathNode[], closed: boolean, tension = 1 / 6): PathNode[] {
  const n = nodes.length;
  if (n < 2) return cloneNodes(nodes);
  return nodes.map((node, i) => {
    const prev = nodes[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = nodes[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const tx = (next.x - prev.x) * tension;
    const ty = (next.y - prev.y) * tension;
    return { ...node, ix: -tx, iy: -ty, ox: tx, oy: ty };
  });
}

/**
 * Simplify: flatten to points, drop redundant ones, then re-smooth so the
 * result keeps a natural curve instead of turning into a polygon.
 */
export function simplifyPath(nodes: PathNode[], closed: boolean, tolerance = 1.5): PathData {
  const pts = flattenNodes(nodes, closed, 12);
  const ring = closed && pts.length > 2 ? [...pts, pts[0]] : pts;
  const kept = rdp(ring, Math.max(0.1, tolerance));
  const out = closed && kept.length > 2 ? kept.slice(0, -1) : kept;
  const rebuilt: PathNode[] = out.map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 }));
  return { nodes: smoothHandles(rebuilt, closed), closed };
}

/** Remove collinear anchors and near-zero handles without changing the shape. */
export function optimizePath(nodes: PathNode[], closed: boolean, tol = 0.4): PathData {
  const out: PathNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const prev = out.length ? out[out.length - 1] : closed ? nodes[nodes.length - 1] : null;
    const next = closed || i < nodes.length - 1 ? nodes[closed ? (i + 1) % nodes.length : i + 1] : null;
    const flat = Math.hypot(n.ix, n.iy) < tol && Math.hypot(n.ox, n.oy) < tol;
    if (flat && prev && next && Math.abs((next.x - prev.x) * (n.y - prev.y) - (next.y - prev.y) * (n.x - prev.x)) < tol * 10) continue;
    out.push({ ...n, ix: Math.hypot(n.ix, n.iy) < tol ? 0 : n.ix, iy: Math.hypot(n.ix, n.iy) < tol ? 0 : n.iy, ox: Math.hypot(n.ox, n.oy) < tol ? 0 : n.ox, oy: Math.hypot(n.ox, n.oy) < tol ? 0 : n.oy });
  }
  return { nodes: out.length >= 2 ? out : cloneNodes(nodes), closed };
}

/** Straighten every handle (turn a curve into a polyline). */
export function straightenPath(nodes: PathNode[], closed: boolean): PathData {
  return { nodes: nodes.map((n) => ({ x: n.x, y: n.y, ix: 0, iy: 0, ox: 0, oy: 0 })), closed };
}

/** Archimedean spiral as a path ring, centred on (0,0) in the object's space. */
export function spiralNodes(radius: number, inner = 0.1, turns = 3, steps = 96): PathNode[] {
  const n = Math.max(12, Math.round(steps));
  const nodes: PathNode[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    const r = (inner + (1 - inner) * t) * radius;
    nodes.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, ix: 0, iy: 0, ox: 0, oy: 0 });
  }
  return smoothHandles(nodes, false, 0.08);
}

/** Convert a node ring to/from absolute handle space (used by numfields). */
export function nodeHandles(n: PathNode): { in: [number, number]; out: [number, number] } {
  return { in: [n.ix, n.iy], out: [n.ox, n.oy] };
}
