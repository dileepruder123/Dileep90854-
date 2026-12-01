// Real 2D polygon boolean operations (union / subtract / intersect / exclude)
// and stroke/fill expansion.
//
// Core idea: build a segment set, split every segment at all intersections with
// every other segment, then keep a sub-segment exactly when the operation's
// coverage differs across its two sides (a pair of ±tiny probes). Surviving
// segments are chained into closed rings by endpoint adjacency (points snapped
// through a registry so shared vertices compare exactly).
//
// Consequences worth knowing:
//  • Coincident / collinear edges cancel correctly, because coverage is equal on
//    both sides of them.
//  • Rings are filled with the even-odd rule, so holes need no orientation work.
//  • Inputs are flattened to polygons (curves are sampled at ~10 steps per
//    span); output is simplified, so curved sources become polylines.
'use strict';

import type { PathNode } from "../model/types";
import type { Pt } from "./geometry";

export type BoolOp = "union" | "subtract" | "intersect" | "exclude";
export type Ring = Pt[];

export interface BoolOptions {
  /** Intersection / snapping epsilon in document units. */
  eps?: number;
  /** Drop output rings whose absolute area is below this (px²). */
  minArea?: number;
  /** Curve flattening steps per Bézier span (default 10). */
  steps?: number;
  /** Side-probe distance used to classify segments (default 0.05 px). */
  probe?: number;
}

/** Optional diagnostics hook (used by tests/scratch harnesses). */
let DEBUG: ((msg: string, data?: unknown) => void) | null = null;
export function setBoolDebug(fn: ((msg: string, data?: unknown) => void) | null): void {
  DEBUG = fn;
}

const DEFAULT_EPS = 0.01;
const DEFAULT_MIN_AREA = 0.5;

export function ringArea(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

/** Even-odd point-in-rings test (ray casting). */
export function pointInRings(p: Pt, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Remove duplicate and collinear vertices. */
export function cleanRing(ring: Ring, eps = DEFAULT_EPS): Ring {
  const out: Pt[] = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > eps) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  if (out.length < 3) return [];
  const res: Pt[] = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[(i - 1 + out.length) % out.length];
    const b = out[i];
    const c = out[(i + 1) % out.length];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(cross) > eps) res.push(b);
  }
  return res.length >= 3 ? res : [];
}

interface Seg {
  a: Pt;
  b: Pt;
}

function ringsToSegs(rings: Ring[]): Seg[] {
  const segs: Seg[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9) segs.push({ a, b });
    }
  }
  return segs;
}

/** Intersection parameters between two segments, including endpoint touches. */
function segIntersections(p: Pt, q: Pt, r: Pt, s: Pt, eps: number): { t: number; u: number }[] {
  const rx = q[0] - p[0];
  const ry = q[1] - p[1];
  const sx = s[0] - r[0];
  const sy = s[1] - r[1];
  const denom = rx * sy - ry * sx;
  const onSeg = (pt: Pt, a: Pt, b: Pt): number | null => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) return null;
    const t = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / len2;
    const px = a[0] + dx * t;
    const py = a[1] + dy * t;
    return Math.hypot(px - pt[0], py - pt[1]) <= eps && t >= -1e-9 && t <= 1 + 1e-9 ? Math.max(0, Math.min(1, t)) : null;
  };
  if (Math.abs(denom) < 1e-12) {
    // Parallel / collinear: report each endpoint that touches the other segment.
    const out: { t: number; u: number }[] = [];
    const t1 = onSeg(r, p, q);
    if (t1 !== null) out.push({ t: t1, u: 0 });
    const t2 = onSeg(s, p, q);
    if (t2 !== null) out.push({ t: t2, u: 1 });
    const u1 = onSeg(p, r, s);
    if (u1 !== null) out.push({ t: 0, u: u1 });
    const u2 = onSeg(q, r, s);
    if (u2 !== null) out.push({ t: 1, u: u2 });
    return out;
  }
  const t = ((r[0] - p[0]) * sy - (r[1] - p[1]) * sx) / denom;
  const u = ((r[0] - p[0]) * ry - (r[1] - p[1]) * rx) / denom;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return [];
  return [{ t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)) }];
}

const pointAt = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Split every segment at all of its intersections with every other segment. */
function splitAll(segs: Seg[], eps: number): Seg[] {
  const splits = new Map<number, number[]>();
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const hits = segIntersections(segs[i].a, segs[i].b, segs[j].a, segs[j].b, eps);
      for (const h of hits) {
        const li = splits.get(i);
        if (li) li.push(h.t);
        else splits.set(i, [0, 1, h.t]);
        const lj = splits.get(j);
        if (lj) lj.push(h.u);
        else splits.set(j, [0, 1, h.u]);
      }
    }
  }
  const out: Seg[] = [];
  segs.forEach((s, i) => {
    const ts = [...new Set((splits.get(i) ?? [0, 1]).map((t) => Math.round(t * 1e5) / 1e5))].sort((x, y) => x - y);
    if (ts.length < 2) {
      out.push(s);
      return;
    }
    for (let k = 1; k < ts.length; k++) {
      const a = pointAt(s.a, s.b, ts[k - 1]);
      const b = pointAt(s.a, s.b, ts[k]);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > eps * 0.5) out.push({ a, b });
    }
  });
  return out;
}

/** Snapping point registry so shared vertices compare exactly. */
class PointRegistry {
  readonly pts: Pt[] = [];
  private readonly buckets = new Map<string, number[]>();
  constructor(private readonly eps: number) {}
  add(p: Pt): number {
    const gx = Math.round(p[0]);
    const gy = Math.round(p[1]);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = this.buckets.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const id of bucket) {
          const q = this.pts[id];
          if (Math.abs(q[0] - p[0]) <= this.eps && Math.abs(q[1] - p[1]) <= this.eps) return id;
        }
      }
    }
    const id = this.pts.length;
    this.pts.push([p[0], p[1]]);
    const key = `${gx}:${gy}`;
    const list = this.buckets.get(key);
    if (list) list.push(id);
    else this.buckets.set(key, [id]);
    return id;
  }
}

/** Chain an unordered segment set into closed rings by endpoint adjacency. */
function chainRings(segs: Seg[], eps: number): Ring[] {
  const reg = new PointRegistry(eps);
  const edges: { a: number; b: number; used: boolean }[] = [];
  const seen = new Set<string>();
  for (const s of segs) {
    const a = reg.add(s.a);
    const b = reg.add(s.b);
    if (a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ a, b, used: false });
  }
  const live = new Map<number, number[]>();
  const deg = new Map<number, number>();
  edges.forEach((e, i) => {
    for (const id of new Set([e.a, e.b])) {
      const list = live.get(id);
      if (list) list.push(i);
      else live.set(id, [i]);
      deg.set(id, (deg.get(id) ?? 0) + 1);
    }
  });

  // Prune spurs: boundary extras left over from near-tangent candidate geometry
  // never close into a ring, so they only get in the way of loop traversal.
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const [id, list] of live) {
      if ((deg.get(id) ?? 0) !== 1) continue;
      const idx = list.find((i) => !edges[i].used);
      if (idx === undefined) continue;
      const e = edges[idx];
      e.used = true;
      for (const v of new Set([e.a, e.b])) deg.set(v, (deg.get(v) ?? 0) - 1);
      pruned = true;
    }
  }

  const rings: Ring[] = [];
  const dirAngle = (from: Pt, to: Pt): number => Math.atan2(to[1] - from[1], to[0] - from[0]);
  for (let startIdx = 0; startIdx < edges.length; startIdx++) {
    if (edges[startIdx].used) continue;
    const start = edges[startIdx];
    start.used = true;
    for (const v of new Set([start.a, start.b])) deg.set(v, (deg.get(v) ?? 0) - 1);
    const ids: number[] = [start.a, start.b];
    let cur = start.b;
    let prev = start.a;
    let closed = false;
    for (let guard = 0; guard < edges.length + 4; guard++) {
      if (cur === start.a) {
        closed = true;
        break;
      }
      const options = (live.get(cur) ?? []).filter((i) => !edges[i].used);
      if (!options.length) break;
      // Prefer the most clockwise continuation so loops follow one face.
      const inAngle = dirAngle(reg.pts[prev], reg.pts[cur]);
      let bestIdx = options[0];
      let bestTurn = Infinity;
      for (const i of options) {
        const e = edges[i];
        const other = e.a === cur ? e.b : e.a;
        let turn = dirAngle(reg.pts[cur], reg.pts[other]) - inAngle;
        while (turn > Math.PI) turn -= Math.PI * 2;
        while (turn <= -Math.PI) turn += Math.PI * 2;
        if (turn < bestTurn) {
          bestTurn = turn;
          bestIdx = i;
        }
      }
      const e = edges[bestIdx];
      e.used = true;
      for (const v of new Set([e.a, e.b])) deg.set(v, (deg.get(v) ?? 0) - 1);
      prev = cur;
      cur = e.a === cur ? e.b : e.a;
      ids.push(cur);
    }
    if (!closed) continue;
    ids.pop();
    if (ids.length >= 3) rings.push(ids.map((id) => reg.pts[id]));
  }
  return rings;
}

function boundaryFromSegments(
  segs: Seg[], covered: (p: Pt) => boolean, eps: number, minArea: number, probeSize?: number,
): Ring[] {
  const split = splitAll(segs, eps);
  const probe = Math.max(eps * 4, probeSize ?? 0.05);
  const kept = split.filter((s) => {
    const dx = s.b[0] - s.a[0];
    const dy = s.b[1] - s.a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * probe;
    const ny = (dx / len) * probe;
    const mx = (s.a[0] + s.b[0]) / 2;
    const my = (s.a[1] + s.b[1]) / 2;
    return covered([mx + nx, my + ny]) !== covered([mx - nx, my - ny]);
  });
  if (DEBUG) {
    const reg = new PointRegistry(eps);
    const deg = new Map<number, number>();
    for (const s of kept) {
      for (const id of new Set([reg.add(s.a), reg.add(s.b)])) deg.set(id, (deg.get(id) ?? 0) + 1);
    }
    const hist: Record<number, number> = {};
    let odd = 0;
    for (const d of deg.values()) {
      hist[d] = (hist[d] ?? 0) + 1;
      if (d % 2 === 1) odd++;
    }
    DEBUG("boundary", { input: segs.length, split: split.length, kept: kept.length, probe, degreeHist: hist, oddVerts: odd });
  }
  return chainRings(kept, eps)
    .map((r) => cleanRing(r, eps))
    .filter((r) => r.length >= 3 && Math.abs(ringArea(r)) >= minArea);
}

function opContains(op: BoolOp, inA: boolean, inB: boolean): boolean {
  switch (op) {
    case "union": return inA || inB;
    case "intersect": return inA && inB;
    case "subtract": return inA && !inB;
    case "exclude": return inA !== inB;
  }
}

/**
 * Boolean operation between two sets of even-odd rings.
 * Returns cleaned result rings; fill them with the even-odd rule.
 */
export function booleanRings(a: Ring[], b: Ring[], op: BoolOp, opts: BoolOptions = {}): Ring[] {
  const eps = opts.eps ?? DEFAULT_EPS;
  const minArea = opts.minArea ?? DEFAULT_MIN_AREA;
  const A = a.map((r) => cleanRing(r, eps)).filter((r) => r.length >= 3);
  const B = b.map((r) => cleanRing(r, eps)).filter((r) => r.length >= 3);
  if (!A.length) return op === "union" || op === "exclude" ? B : [];
  if (!B.length) return op === "intersect" ? [] : A;
  return boundaryFromSegments(
    [...ringsToSegs(A), ...ringsToSegs(B)],
    (p) => opContains(op, pointInRings(p, A), pointInRings(p, B)),
    eps,
    minArea,
    opts.probe,
  );
}

/**
 * Union of any number of rings (used by stroke/fill expansion, where dozens of
 * overlapping quads must merge into one outline). Coverage is "inside at least
 * one ring", which for the convex quads produced here is exactly their union.
 */
export function unionRings(rings: Ring[], opts: BoolOptions = {}): Ring[] {
  const eps = opts.eps ?? DEFAULT_EPS;
  const minArea = opts.minArea ?? DEFAULT_MIN_AREA;
  const cleaned = rings.map((r) => cleanRing(r, eps)).filter((r) => r.length >= 3);
  if (!cleaned.length) return [];
  if (cleaned.length === 1) return cleaned;
  return boundaryFromSegments(
    ringsToSegs(cleaned),
    (p) => cleaned.some((r) => pointInRings(p, [r])),
    eps,
    minArea,
    opts.probe,
  );
}

/** Area of a region described by even-odd rings (holes subtract). */
export function ringsArea(rings: Ring[]): number {
  let total = 0;
  rings.forEach((ring, i) => {
    const probe = ring[0];
    let depth = 0;
    rings.forEach((other, j) => {
      if (i !== j && pointInRings(probe, [other])) depth++;
    });
    total += (depth % 2 === 0 ? 1 : -1) * Math.abs(ringArea(ring));
  });
  return total;
}

/** Convert polygon rings to PathNodes (straight segments). */
export function ringsToNodes(rings: Ring[]): PathNode[][] {
  return rings.map((ring) => ring.map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 })));
}

/** Convert closed PathNodes into a plain polygon ring, flattening curves. */
export function nodesToRing(nodes: PathNode[], steps = 10): Ring {
  if (nodes.length < 2) return nodes.map((n) => [n.x, n.y] as Pt);
  const out: Ring = [];
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    const smooth = Math.abs(a.ox) + Math.abs(a.oy) + Math.abs(b.ix) + Math.abs(b.iy) > 0.01;
    if (!smooth) {
      out.push([a.x, a.y]);
      continue;
    }
    const n = Math.max(2, steps);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const mt = 1 - t;
      out.push([
        mt * mt * mt * a.x + 3 * mt * mt * t * (a.x + a.ox) + 3 * mt * t * t * (b.x + b.ix) + t * t * t * b.x,
        mt * mt * mt * a.y + 3 * mt * mt * t * (a.y + a.oy) + 3 * mt * t * t * (b.y + b.iy) + t * t * t * b.y,
      ]);
    }
  }
  return out;
}

/** Signed angle difference folded into (-PI, PI]. */
function signAngle(d: number): number {
  let a = d;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

const distToSeg = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-18) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
};

function minDistToSegs(p: Pt, segs: Seg[]): number {
  let best = Infinity;
  for (const s of segs) {
    const d = distToSeg(p, s.a, s.b);
    if (d < best) best = d;
  }
  return best;
}

function pointsToSegs(points: Pt[], closed: boolean): Seg[] {
  const out: Seg[] = [];
  const n = closed ? points.length : points.length - 1;
  for (let i = 0; i < n; i++) out.push({ a: points[i], b: points[(i + 1) % points.length] });
  return out;
}

function dedupePoints(points: Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-9) out.push(p);
  }
  if (closed && out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-9) out.pop();
  }
  return out;
}

/** Circular polygon (used for dots and offset joins). */
function circleRing(c: Pt, r: number, steps = 26): Ring {
  return Array.from({ length: steps }, (_, k) => {
    const a = (k / steps) * Math.PI * 2;
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r] as Pt;
  });
}

/**
 * One side of a polyline offset by `r` (negative = the other side), with round
 * joins at every vertex. The result is a candidate boundary for stroke
 * expansion, not a finished outline: offset chains of a sharp corner overlap
 * themselves and are cleaned up by the coverage classifier in `expandStroke`.
 */
function offsetChain(points: Pt[], closed: boolean, r: number): Pt[] {
  const pivots = dedupePoints(points, closed);
  const segCount = closed ? pivots.length : pivots.length - 1;
  if (segCount <= 0) return pivots.slice();
  const norms: Pt[] = [];
  for (let i = 0; i < segCount; i++) {
    const a = pivots[i];
    const b = pivots[(i + 1) % pivots.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-12) {
      norms.push(norms[i - 1] ?? [0, 0]);
      continue;
    }
    norms.push([(-dy / len) * r, (dx / len) * r]);
  }
  const out: Pt[] = [];
  const push = (p: Pt) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-9) out.push(p);
  };
  const rad = Math.abs(r);
  const joinAt = (center: Pt, prevN: Pt, nextN: Pt) => {
    const from = Math.atan2(prevN[1], prevN[0]);
    const sweep = signAngle(Math.atan2(nextN[1], nextN[0]) - from);
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 8)));
    for (let k = 0; k <= steps; k++) {
      const a = from + (sweep * k) / steps;
      push([center[0] + Math.cos(a) * rad, center[1] + Math.sin(a) * rad]);
    }
  };
  push([pivots[0][0] + norms[0][0], pivots[0][1] + norms[0][1]]);
  for (let i = 0; i < segCount; i++) {
    const end = pivots[(i + 1) % pivots.length];
    if (i < segCount - 1) {
      joinAt(end, norms[i], norms[i + 1]);
    } else if (closed) {
      joinAt(pivots[0], norms[i], norms[0]);
    } else {
      push([end[0] + norms[i][0], end[1] + norms[i][1]]);
    }
  }
  if (closed) {
    const first = out[0];
    const last = out[out.length - 1];
    if (out.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-9) out.pop();
  }
  return out;
}

/** Half-disc arc used for round caps. */
function capArc(center: Pt, from: number, r: number): Pt[] {
  const steps = 8;
  return Array.from({ length: steps + 1 }, (_, k) => {
    const a = from + (k / steps) * -Math.PI;
    return [center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r] as Pt;
  });
}

/**
 * Outline of a polyline stroke of the given width — this is what "convert lines
 * to fills" / "expand stroke" produce. Joins and caps are round, matching the
 * canvas renderer's default stroke style.
 *
 * Candidate boundary segments (both offset chains plus the join/cap arcs) are
 * classified against an exact distance predicate, so overlapping chains are
 * resolved without relying on the pieces themselves being simple polygons.
 */
export function expandStroke(points: Pt[], width: number, closed: boolean, opts: BoolOptions = {}): Ring[] {
  const r = Math.max(0.01, Math.abs(width) / 2);
  const eps = opts.eps ?? DEFAULT_EPS;
  const minArea = opts.minArea ?? DEFAULT_MIN_AREA;
  const pivots = dedupePoints(points, closed);
  if (!pivots.length) return [];
  if (pivots.length < 2) return closed ? [] : [circleRing(pivots[0], r)];
  const centerline = pointsToSegs(pivots, closed);
  const soup: Ring[] = [offsetChain(pivots, closed, r), offsetChain(pivots, closed, -r)];
  if (!closed) {
    // Round caps: half disc around the end point, sweeping through the tangent.
    const startAngle = (() => {
      const a = pivots[0];
      const b = pivots[1];
      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    })();
    soup.push(capArc(pivots[0], startAngle + Math.PI / 2 + Math.PI, r));
    const last = pivots[pivots.length - 1];
    const prev = pivots[pivots.length - 2];
    const endAngle = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
    soup.push(capArc(last, endAngle + Math.PI / 2, r));
  }
  const probe = opts.probe ?? Math.min(0.25, Math.max(r * 0.2, eps * 4));
  return boundaryFromSegments(
    ringsToSegs(soup),
    (p) => minDistToSegs(p, centerline) <= r,
    eps,
    minArea,
    probe,
  );
}

/**
 * Grow a filled region by `amount` units (shrink when negative). Works through
 * an exact "inside OR within distance" predicate, so even-odd regions with
 * holes grow and shrink correctly.
 */
export function expandFill(rings: Ring[], amount: number, opts: BoolOptions = {}): Ring[] {
  if (!Math.abs(amount)) return rings;
  const eps = opts.eps ?? DEFAULT_EPS;
  const minArea = opts.minArea ?? DEFAULT_MIN_AREA;
  const base = rings.map((r) => cleanRing(r, eps)).filter((r) => r.length >= 3);
  if (!base.length) return [];
  const r = Math.abs(amount);
  const soup: Ring[] = [...base];
  for (const ring of base) {
    soup.push(offsetChain(ring, true, r), offsetChain(ring, true, -r));
  }
  const edges = ringsToSegs(base);
  const grow = amount > 0;
  const covered = (p: Pt) => {
    const inside = pointInRings(p, base);
    if (grow) return inside || minDistToSegs(p, edges) <= r;
    return inside && minDistToSegs(p, edges) > r;
  };
  const probe = opts.probe ?? Math.min(0.25, Math.max(r * 0.2, eps * 4));
  return boundaryFromSegments(ringsToSegs(soup), covered, eps, minArea, probe);
}
