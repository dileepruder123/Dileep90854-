// Soft (per-node weighted) skinning.
//
// Rigid binding moves a whole object with one bone. Soft skinning instead gives
// every path node its own blend of bones, so a limb bends smoothly instead of
// shearing. Weights are stored per node in `obj.skin` next to each bone's rest
// pose, which makes the deformation a pure function of the current pose — no
// extra state is needed to undo it.

import type { Bone, PathNode, SkinBind } from "../model/types";

export interface PoseNode {
  id: string;
  x: number;
  y: number;
  angle: number; // world angle, degrees
  length: number;
}

export const MAX_BONES = 4; // per node, keeps the file small and the blend sane
const EPS = 1e-4;

/** Shortest distance from a point to a bone segment (joint → tip). */
export function distanceToBone(px: number, py: number, b: PoseNode): number {
  const a = (b.angle * Math.PI) / 180;
  const ex = b.x + Math.cos(a) * b.length;
  const ey = b.y + Math.sin(a) * b.length;
  const vx = ex - b.x;
  const vy = ey - b.y;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? ((px - b.x) * vx + (py - b.y) * vy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = b.x + vx * t;
  const cy = b.y + vy * t;
  return Math.hypot(px - cx, py - cy);
}

export interface WeightOptions {
  falloff?: number; // higher = tighter to the nearest bone (default 2)
  cutoff?: number; // weights below this are dropped (default 0.02)
}

/**
 * Distance-based automatic weights for every node. This is the standard
 * "envelope" falloff: influence ∝ 1/d^falloff, normalised and pruned.
 */
export function computeWeights(
  nodes: { x: number; y: number }[],
  poses: PoseNode[],
  opts: WeightOptions = {},
): { boneId: string; weights: number[] }[] {
  const falloff = opts.falloff ?? 2;
  const cutoff = opts.cutoff ?? 0.02;
  const out = poses.map((p) => ({ boneId: p.id, weights: nodes.map(() => 0) }));
  nodes.forEach((n, i) => {
    const raw = poses.map((p) => 1 / Math.pow(distanceToBone(n.x, n.y, p) + 1, falloff));
    const order = raw.map((r, k) => ({ r, k })).sort((a, b) => b.r - a.r).slice(0, MAX_BONES);
    const sum = order.reduce((s, o) => s + o.r, 0) || 1;
    for (const o of order) {
      const w = o.r / sum;
      if (w >= cutoff) out[o.k].weights[i] = w;
    }
    // renormalise after the cutoff so the blend still sums to 1
    let s2 = 0;
    for (const o of out) s2 += o.weights[i];
    if (s2 > EPS) for (const o of out) o.weights[i] /= s2;
  });
  return out.filter((b) => b.weights.some((w) => w > 0));
}

/** Make every node's weights sum to 1 (nodes with no weight stay unbound). */
export function normalizeWeights(binds: SkinBind[]): SkinBind[] {
  const n = binds[0]?.weights.length ?? 0;
  const out = binds.map((b) => ({ ...b, weights: b.weights.slice() }));
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const b of out) s += b.weights[i] ?? 0;
    if (s > EPS) for (const b of out) b.weights[i] = (b.weights[i] ?? 0) / s;
  }
  return out;
}

/** Average each node's weights with its ring neighbours (smoother bends). */
export function smoothWeights(binds: SkinBind[], closed: boolean, iterations = 1): SkinBind[] {
  let cur = binds.map((b) => ({ ...b, weights: b.weights.slice() }));
  const n = cur[0]?.weights.length ?? 0;
  for (let it = 0; it < iterations; it++) {
    const next = cur.map((b) => ({ ...b, weights: b.weights.slice() }));
    for (let i = 0; i < n; i++) {
      const prev = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
      const nextI = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
      for (let k = 0; k < cur.length; k++) {
        const a = cur[k].weights[i] ?? 0;
        const b = cur[k].weights[prev] ?? 0;
        const c = cur[k].weights[nextI] ?? 0;
        next[k].weights[i] = (a * 2 + b + c) / 4;
      }
    }
    cur = normalizeWeights(next);
  }
  return cur;
}

export interface SkinDeform {
  x: number;
  y: number;
}

/** Blended position of one point; `w` holds one scalar per bind. */
export function blendPoint(p: SkinDeform, binds: SkinBind[], poses: PoseNode[], perBind: number[]): SkinDeform {
  let x = 0;
  let y = 0;
  let total = 0;
  for (let k = 0; k < binds.length; k++) {
    const b = binds[k];
    const w = perBind[k] ?? 0;
    if (w <= 0) continue;
    const cur = poses.find((q) => q.id === b.boneId);
    if (!cur) continue;
    const da = ((cur.angle - b.rest.angle) * Math.PI) / 180;
    const cos = Math.cos(da);
    const sin = Math.sin(da);
    const dx = p.x - b.rest.x;
    const dy = p.y - b.rest.y;
    x += w * (cur.x + cos * dx - sin * dy);
    y += w * (cur.y + sin * dx + cos * dy);
    total += w;
  }
  if (total <= EPS) return { x: p.x, y: p.y };
  return { x: x / total, y: y / total };
}

/** Convenience: blend a point with the stored weights for one node index. */
export function skinPoint(p: SkinDeform, binds: SkinBind[], poses: PoseNode[], nodeIndex = 0): SkinDeform {
  return blendPoint(p, binds, poses, binds.map((b) => b.weights[nodeIndex] ?? 0));
}

/**
 * Deform path nodes with per-node weights. Handles are transformed with their
 * anchor's weights, which keeps curves smooth across joints.
 */
export function skinNodes(nodes: PathNode[], binds: SkinBind[], poses: PoseNode[]): PathNode[] {
  const n = nodes.length;
  const indexOf = (i: number) => (i < 0 || i >= n ? Math.max(0, Math.min(n - 1, i)) : i);
  const weightAt = (i: number) => binds.map((b) => b.weights[indexOf(i)] ?? 0);
  const move = (p: SkinDeform, i: number) => blendPoint(p, binds, poses, weightAt(i));
  return nodes.map((nd, i) => {
    const a = move({ x: nd.x, y: nd.y }, i);
    const inH = nd.ix || nd.iy ? move({ x: nd.x + nd.ix, y: nd.y + nd.iy }, i) : null;
    const outH = nd.ox || nd.oy ? move({ x: nd.x + nd.ox, y: nd.y + nd.oy }, i) : null;
    return {
      x: a.x,
      y: a.y,
      ix: inH ? inH.x - a.x : nd.ix,
      iy: inH ? inH.y - a.y : nd.iy,
      ox: outH ? outH.x - a.x : nd.ox,
      oy: outH ? outH.y - a.y : nd.oy,
    };
  });
}

/** Build binds from computed weights plus the rig's rest poses. */
export function makeBinds(weights: { boneId: string; weights: number[] }[], rest: PoseNode[]): SkinBind[] {
  return weights.map((w) => {
    const r = rest.find((p) => p.id === w.boneId);
    return { boneId: w.boneId, weights: w.weights, rest: { x: r?.x ?? 0, y: r?.y ?? 0, angle: r?.angle ?? 0 } };
  });
}

/** Rest pose list for a set of solved joints. */
export function restFromJoints(joints: { bone: Bone; x: number; y: number; worldAngle: number }[]): PoseNode[] {
  return joints.map((j) => ({ id: j.bone.id, x: j.x, y: j.y, angle: j.worldAngle, length: j.bone.length }));
}
