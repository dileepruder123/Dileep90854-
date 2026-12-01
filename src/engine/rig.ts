// Skeletal rig: forward kinematics, two-bone IK, CCD IK, angle constraints.
// Pure math — no DOM — so it is unit-testable in Node.

import type { Bone, Obj, Rig } from "../model/types";
import { skinNodes, type PoseNode } from "./skin";
import { apply, invert, objMatrix } from "./geometry";

export interface Joint {
  bone: Bone;
  x: number; // world position of this bone's joint
  y: number;
  worldAngle: number; // degrees
  endX: number; // world position of bone tip
  endY: number;
}

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function clampAngle(a: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, a));
}

/** Compute world joint positions for a bone list (FK). Bones may be in any order. */
export function solveFK(bones: Bone[]): Joint[] {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const joints = new Map<string, Joint>();
  const visiting = new Set<string>();
  const solve = (b: Bone): Joint => {
    const cached = joints.get(b.id);
    if (cached) return cached;
    if (visiting.has(b.id)) throw new Error(`Bone cycle detected at "${b.name}"`);
    visiting.add(b.id);
    let px = b.x;
    let py = b.y;
    let parentAngle = 0;
    if (b.parentId && byId.has(b.parentId)) {
      const p = solve(byId.get(b.parentId)!);
      px = p.endX;
      py = p.endY;
      parentAngle = p.worldAngle;
    }
    const worldAngle = parentAngle + clampAngle(b.angle, b.minAngle, b.maxAngle);
    const endX = px + Math.cos(worldAngle * D2R) * b.length;
    const endY = py + Math.sin(worldAngle * D2R) * b.length;
    const j: Joint = { bone: b, x: px, y: py, worldAngle, endX, endY };
    joints.set(b.id, j);
    visiting.delete(b.id);
    return j;
  };
  for (const b of bones) solve(b);
  return [...joints.values()];
}

export function jointOf(bones: Bone[], id: string): Joint | null {
  return solveFK(bones).find((j) => j.bone.id === id) ?? null;
}

/**
 * Two-bone analytic IK. Given root joint R, lengths L1/L2 and target T,
 * returns the two joint angles (degrees, world) or null if unreachable.
 * Elbow bends "down" (positive cross product) by default.
 */
export function solveTwoBone(
  rx: number, ry: number, l1: number, l2: number, tx: number, ty: number,
): { a1: number; a2: number } | null {
  const dx = tx - rx;
  const dy = ty - ry;
  let d = Math.hypot(dx, dy);
  if (d < 1e-6) return null;
  const maxReach = l1 + l2 - 1e-6;
  const minReach = Math.abs(l1 - l2) + 1e-6;
  d = Math.max(minReach, Math.min(maxReach, d));
  const base = Math.atan2(dy, dx);
  const cosElbow = (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2);
  const elbow = Math.acos(Math.max(-1, Math.min(1, cosElbow)));
  const cosShoulder = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const shoulder = Math.acos(Math.max(-1, Math.min(1, cosShoulder)));
  const a1 = base - shoulder;
  const a2 = a1 + (Math.PI - elbow);
  return { a1: a1 * R2D, a2: a2 * R2D };
}

/**
 * CCD IK for chains of any length. Mutates a copy of the bones' angles and
 * returns it. `chainIds` lists bones from root to tip. Iterations are capped
 * and the result is clamped to each bone's min/max angle, so it always
 * terminates and never flips joints past their limits.
 */
export function solveCCD(bones: Bone[], chainIds: string[], tx: number, ty: number, iterations = 24): Bone[] {
  const out = bones.map((b) => ({ ...b }));
  const byId = new Map(out.map((b) => [b.id, b]));
  const chain = chainIds.map((id) => byId.get(id)).filter((b): b is Bone => !!b);
  if (!chain.length) return out;
  for (let it = 0; it < iterations; it++) {
    const joints = solveFK(out);
    const tip = joints.find((j) => j.bone.id === chain[chain.length - 1].id);
    if (!tip) break;
    if (Math.hypot(tip.endX - tx, tip.endY - ty) < 0.5) break;
    for (let i = chain.length - 1; i >= 0; i--) {
      const b = chain[i];
      const j = joints.find((x) => x.bone.id === b.id);
      if (!j) continue;
      const a1 = Math.atan2(tip.endY - j.y, tip.endX - j.x);
      const a2 = Math.atan2(ty - j.y, tx - j.x);
      let delta = (a2 - a1) * R2D;
      delta = ((delta + 540) % 360) - 180;
      b.angle = clampAngle(b.angle + delta, b.minAngle, b.maxAngle);
      const refreshed = solveFK(out);
      const newTip = refreshed.find((x) => x.bone.id === chain[chain.length - 1].id);
      if (newTip) { tip.endX = newTip.endX; tip.endY = newTip.endY; }
    }
  }
  return out;
}

/** Chain of bone ids from root to tip for a given bone (following parents). */
export function chainTo(bones: Bone[], tipId: string): string[] {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const chain: string[] = [];
  let cur: Bone | undefined = byId.get(tipId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return chain;
}

/** Apply a pose (boneId -> angle) to a rig, returning a new rig. */
export function applyPose(rig: Rig, poseId: string): Rig {
  const pose = rig.poses.find((p) => p.id === poseId);
  if (!pose) return rig;
  return {
    ...rig,
    bones: rig.bones.map((b) => (pose.angles[b.id] !== undefined ? { ...b, angle: pose.angles[b.id] } : b)),
  };
}

/** Capture current bone angles as a pose. */
export function capturePose(rig: Rig, name: string, frame: number): Rig {
  const angles: Record<string, number> = {};
  for (const b of rig.bones) angles[b.id] = b.angle;
  return { ...rig, poses: [...rig.poses, { id: `pose-${Date.now().toString(36)}`, name, frame, angles }] };
}

// ------------------------------------------------------- pose sampling & binding
/**
 * Bones with pose angles applied for `frame`, interpolated linearly between the
 * surrounding pose keyframes. Bones with no pose keys keep their rest angle.
 */
export function bonesAtFrame(rig: Rig | undefined, frame: number): Bone[] {
  if (!rig || !rig.bones.length) return [];
  const poses = [...rig.poses].sort((a, b) => a.frame - b.frame);
  if (!poses.length) return rig.bones;
  let a = poses[0];
  let b = poses[0];
  if (frame <= poses[0].frame) {
    b = poses[0];
  } else if (frame >= poses[poses.length - 1].frame) {
    a = poses[poses.length - 1];
    b = a;
  } else {
    for (let i = 1; i < poses.length; i++) {
      if (poses[i].frame >= frame) {
        a = poses[i - 1];
        b = poses[i];
        break;
      }
    }
  }
  const span = b.frame - a.frame;
  const t = span > 0 ? Math.max(0, Math.min(1, (frame - a.frame) / span)) : 0;
  return rig.bones.map((bone) => {
    const ka = a.angles[bone.id];
    const kb = b.angles[bone.id];
    if (ka === undefined && kb === undefined) return bone;
    const from = ka ?? bone.angle;
    const to = kb ?? bone.angle;
    return { ...bone, angle: from + (to - from) * t };
  });
}

/** Compose a bone's world matrix (joint translation + world rotation). */
export function boneWorld(rig: Rig | undefined, boneId: string, frame: number): { x: number; y: number; angle: number } | null {
  const joints = solveFK(bonesAtFrame(rig, frame));
  const j = joints.find((it) => it.bone.id === boneId);
  return j ? { x: j.x, y: j.y, angle: j.worldAngle } : null;
}

/**
 * Apply skeletal binding to a resolved object list: objects with `boneId` get
 * their position/rotation composed with the bone's world transform. Authored
 * values stay in bone space, so this is non-destructive and fully reversible.
 */
export function applyRigToObjs(objs: Obj[], rig: Rig | undefined, frame: number): Obj[] {
  if (!rig || !rig.bones.length) return objs;
  const skinned = objs.some((o) => o.skin?.length);
  if (!skinned && !objs.some((o) => o.boneId)) return objs;
  const joints = solveFK(bonesAtFrame(rig, frame));
  if (skinned) {
    const poses: PoseNode[] = joints.map((j) => ({
      id: j.bone.id, x: j.x, y: j.y, angle: j.worldAngle, length: j.bone.length,
    }));
    objs = objs.map((o) => {
      // Soft binding deforms the path itself, so it replaces rigid binding.
      if (!o.skin?.length || o.kind !== "path") return o;
      const skin = o.skin.map((b) => ({ ...b, rest: { ...b.rest } }));
      // Pose joints live in world space, so lift the nodes out of object space,
      // deform them, and put them back — the object transform keeps applying.
      const M = objMatrix(o);
      const inv = invert(M);
      const world = o.nodes.map((n) => {
        const a = apply(M, n.x, n.y);
        const i = apply(M, n.x + n.ix, n.y + n.iy);
        const h = apply(M, n.x + n.ox, n.y + n.oy);
        return { x: a[0], y: a[1], ix: i[0] - a[0], iy: i[1] - a[1], ox: h[0] - a[0], oy: h[1] - a[1] };
      });
      const deformed = skinNodes(world, skin, poses);
      const local = inv
        ? deformed.map((n) => {
            const a = apply(inv, n.x, n.y);
            const i = apply(inv, n.x + n.ix, n.y + n.iy);
            const h = apply(inv, n.x + n.ox, n.y + n.oy);
            return { x: a[0], y: a[1], ix: i[0] - a[0], iy: i[1] - a[1], ox: h[0] - a[0], oy: h[1] - a[1] };
          })
        : deformed;
      return { ...o, nodes: local };
    });
  }
  return objs.map((o) => {
    if (!o.boneId || o.skin?.length) return o;
    const j = joints.find((it) => it.bone.id === o.boneId);
    if (!j) return o;
    const a = (j.worldAngle * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    return {
      ...o,
      x: j.x + cos * o.x - sin * o.y,
      y: j.y + sin * o.x + cos * o.y,
      rot: o.rot + j.worldAngle,
    };
  });
}

/** Inverse of `applyRigToObjs` for a single edited object (world → bone space). */
export function worldToBoneSpace(o: Obj, rig: Rig | undefined, frame: number): Obj {
  if (!o.boneId) return o;
  const j = boneWorld(rig, o.boneId, frame);
  if (!j) return o;
  const a = (-j.angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = o.x - j.x;
  const dy = o.y - j.y;
  return { ...o, x: cos * dx - sin * dy, y: sin * dx + cos * dy, rot: o.rot - j.angle };
}
