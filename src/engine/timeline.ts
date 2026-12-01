import type { Fill, Gradient, Keyframe, Layer, Obj, PathNode, PropKey, Tween } from "../model/types";
import { isGradientFill } from "../model/types";
import { mkKeyframe, uid } from "../model/factory";
import { applyEase, cubicBezier } from "./easing";
import { isColor, lerpColor } from "./color";
import { makeSampler } from "./geometry";

const clone = <T,>(v: T): T => structuredClone(v);

// ---------------------------------------------------------------- queries
export function layerEnd(l: Layer): number {
  let e = 0;
  for (const k of l.keys) e = Math.max(e, k.start + k.len);
  for (const c of l.clips) e = Math.max(e, c.start + 1);
  return e;
}
export function timelineLength(layers: Layer[]): number {
  let e = 1;
  for (const l of layers) e = Math.max(e, layerEnd(l));
  return e;
}
export function keyAt(l: Layer, f: number): Keyframe | null {
  for (const k of l.keys) if (f >= k.start && f < k.start + k.len) return k;
  return null;
}
export function nextAdjacent(l: Layer, k: Keyframe): Keyframe | null {
  const s = k.start + k.len;
  return l.keys.find((x) => x.start === s) ?? null;
}
export function sortKeys(l: Layer) {
  l.keys.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------- tween evaluation
const MOTION_NUM = ["x", "y", "sx", "sy", "skx", "sky", "alpha", "tintAmt", "bright", "blur", "shBlur", "shDist", "shAngle", "glow"];
const MOTION_COLOR = ["tint", "shColor", "glowColor"];
const SKIP = new Set(["id", "kind", "name", "rot", "symbolId", "first", "loop", "onClick", "text", "ttype", "font", "align", "assetId", "closed", "star", "bold", "italic"]);

const lerpN = (u: number, v: number, t: number) => u + (v - u) * t;

function lerpNodePair(p: PathNode, q: PathNode, t: number): PathNode {
  return {
    x: lerpN(p.x, q.x, t), y: lerpN(p.y, q.y, t),
    ix: lerpN(p.ix, q.ix, t), iy: lerpN(p.iy, q.iy, t),
    ox: lerpN(p.ox, q.ox, t), oy: lerpN(p.oy, q.oy, t),
  };
}

/**
 * Re-sample a node ring to `n` nodes, keeping the outline shape: the ring is
 * walked by arc length and each sample is interpolated inside its source span.
 * Used to morph between outlines with different node counts.
 */
function resampleNodes(nodes: PathNode[], n: number): PathNode[] {
  if (nodes.length === n) return nodes;
  if (n <= 0) return [];
  if (nodes.length === 1) return Array.from({ length: n }, () => ({ ...nodes[0] }));
  const segLen: number[] = [];
  let total = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1e-6;
    segLen.push(d);
    total += d;
  }
  const out: PathNode[] = [];
  for (let k = 0; k < n; k++) {
    let dist = (k / n) * total;
    let i = 0;
    while (i < segLen.length - 1 && dist > segLen[i]) {
      dist -= segLen[i];
      i++;
    }
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    out.push(lerpNodePair(a, b, Math.max(0, Math.min(1, dist / segLen[i]))));
  }
  return out;
}

/**
 * Alignment of the two outlines for a shape tween. Keys of the shape tween's
 * hints point at node indices in the start / end outline; hinted pairs are
 * matched first, the rest keep their order, and differing node counts are
 * resampled so every node has a partner.
 */
export function alignShapeNodes(a: PathNode[], b: PathNode[], hints?: [number, number][]): [PathNode[], PathNode[]] {
  const from: PathNode[] = [];
  const to: PathNode[] = [];
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  for (const [ia, ib] of hints ?? []) {
    if (ia < 0 || ib < 0 || ia >= a.length || ib >= b.length) continue;
    if (usedA.has(ia) || usedB.has(ib)) continue;
    usedA.add(ia);
    usedB.add(ib);
    from.push(a[ia]);
    to.push(b[ib]);
  }
  for (let i = 0; i < a.length; i++) if (!usedA.has(i)) from.push(a[i]);
  for (let i = 0; i < b.length; i++) if (!usedB.has(i)) to.push(b[i]);
  if (from.length === to.length) return [from, to];
  if (from.length > to.length) return [from, resampleNodes(to, from.length)];
  return [resampleNodes(from, to.length), to];
}

function lerpNodes(a: PathNode[], b: PathNode[], t: number, hints?: [number, number][]): PathNode[] {
  const [fa, fb] = alignShapeNodes(a, b, hints);
  return fa.map((p, i) => lerpNodePair(p, fb[i], t));
}
function lerpFill(a: Fill, b: Fill, t: number): Fill {
  if (typeof a === "string" && typeof b === "string") return lerpColor(a, b, t);
  if (isGradientFill(a) && isGradientFill(b)) {
    // Shape tweens interpolate gradient ramps stop by stop; patterns and mixed
    // fill kinds swap at the midpoint instead of pretending to interpolate.
    if (a.stops.length !== b.stops.length || a.type !== b.type) return t < 0.5 ? a : b;
    const g: Gradient = {
      type: a.type,
      angle: a.angle + (b.angle - a.angle) * t,
      spread: a.spread,
      gx: a.gx, gy: a.gy, gr: a.gr, fx: a.fx, fy: a.fy,
      stops: a.stops.map((s, i) => ({ o: s.o + (b.stops[i].o - s.o) * t, c: lerpColor(s.c, b.stops[i].c, t) })),
    };
    return g;
  }
  return t < 0.5 ? a : b;
}

export function lerpObj(a: Obj, b: Obj, t: number, tw: Tween): Obj {
  const out: Record<string, unknown> = { ...a };
  const A = a as unknown as Record<string, unknown>;
  const B = b as unknown as Record<string, unknown>;
  const lerp = (u: number, v: number) => u + (v - u) * t;
  for (const k of MOTION_NUM) {
    if (typeof A[k] === "number" && typeof B[k] === "number") out[k] = lerp(A[k] as number, B[k] as number);
  }
  for (const k of MOTION_COLOR) {
    if (typeof A[k] === "string" && typeof B[k] === "string") out[k] = lerpColor(A[k] as string, B[k] as string, t);
  }
  // rotation with direction control
  let diff = b.rot - a.rot;
  if (tw.rotate === "cw") {
    diff = ((diff % 360) + 360) % 360;
    diff += 360 * Math.max(0, tw.turns);
  } else if (tw.rotate === "ccw") {
    diff = -((((-diff) % 360) + 360) % 360);
    diff -= 360 * Math.max(0, tw.turns);
  }
  out.rot = a.rot + diff * t;

  if (tw.kind === "shape") {
    for (const k of Object.keys(A)) {
      if (SKIP.has(k) || MOTION_NUM.includes(k) || MOTION_COLOR.includes(k)) continue;
      const av = A[k];
      const bv = B[k];
      if (typeof av === "number" && typeof bv === "number") out[k] = lerp(av, bv);
      else if (k === "fill") out[k] = lerpFill(av as Fill, bv as Fill, t);
      else if (isColor(av) && isColor(bv)) out[k] = lerpColor(av, bv, t);
      else if (k === "nodes" && Array.isArray(av) && Array.isArray(bv)) out[k] = lerpNodes(av as PathNode[], bv as PathNode[], t, tw.hints);
    }
  }
  return out as unknown as Obj;
}

export interface Resolved {
  kf: Keyframe;
  objs: Obj[];
  t: number;
}

// ------------------------------------------------------- property keyframes
/** True when a segment has graph-editor data (tangents or a bezier override). */
export function propKeyCurved(k: PropKey): boolean {
  return k.outTan !== undefined || k.inTan !== undefined || !!k.bez;
}

/**
 * Cubic Hermite between two keys. Tangents are slopes in value-per-frame; a
 * missing tangent falls back to the straight-line slope, so keys that were
 * never edited in the graph editor behave exactly like linear interpolation.
 */
export function hermiteAt(a: PropKey, b: PropKey, t: number): number {
  const v0 = Number(a.value);
  const v1 = Number(b.value);
  const df = b.frame - a.frame || 1;
  const m0 = (a.outTan ?? (v1 - v0) / df) * df;
  const m1 = (b.inTan ?? (v1 - v0) / df) * df;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * m1;
}

/** Value of one segment at normalised time t (bezier easing wins over tangents). */
export function segmentValue(a: PropKey, b: PropKey, t: number): number | string {
  if (typeof a.value !== "number" || typeof b.value !== "number") {
    return t < 0.5 ? a.value : b.value;
  }
  if (a.bez && a.bez.length === 4) {
    const e = cubicBezier(a.bez[0], a.bez[1], a.bez[2], a.bez[3], t);
    return (a.value as number) + ((b.value as number) - (a.value as number)) * e;
  }
  return hermiteAt(a, b, t);
}

/** Interpolate one property track at frame f (holds outside the key range). */
export function samplePropTrack(keys: PropKey[], f: number): number | string | null {
  if (!keys.length) return null;
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  if (f <= sorted[0].frame) return sorted[0].value;
  if (f >= sorted[sorted.length - 1].frame) return sorted[sorted.length - 1].value;
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (f >= a.frame && f <= b.frame) {
      const t = b.frame === a.frame ? 0 : (f - a.frame) / (b.frame - a.frame);
      if (typeof a.value === "number" && typeof b.value === "number") {
        if (propKeyCurved(a) || propKeyCurved(b)) return segmentValue(a, b, t);
        return a.value + (b.value - a.value) * t;
      }
      return t < 0.5 ? a.value : b.value;
    }
  }
  return null;
}

/** Apply property-keyframe overlays (from any keyframe in the layer) to resolved objects. */
export function applyPropKeys(l: Layer, objs: Obj[], f: number): Obj[] {
  const tracks = new Map<string, Map<string, PropKey[]>>();
  for (const k of l.keys) {
    if (!k.propKeys) continue;
    for (const [objId, props] of Object.entries(k.propKeys)) {
      let m = tracks.get(objId);
      if (!m) { m = new Map(); tracks.set(objId, m); }
      for (const [prop, keys] of Object.entries(props)) {
        if (!keys || !keys.length) continue;
        const existing = m.get(prop) ?? [];
        m.set(prop, [...existing, ...keys]);
      }
    }
  }
  if (!tracks.size) return objs;
  return objs.map((o) => {
    const m = tracks.get(o.id);
    if (!m) return o;
    const r: Record<string, unknown> = { ...o };
    for (const [prop, keys] of m) {
      const v = samplePropTrack(keys, f);
      if (v !== null) r[prop] = v;
    }
    return r as unknown as Obj;
  });
}

export function resolveLayer(l: Layer, f: number): Resolved | null {
  const kf = keyAt(l, f);
  if (!kf) return null;
  const tw = kf.tween;
  if (!tw) return { kf, objs: applyPropKeys(l, kf.objs, f), t: 0 };
  const nk = nextAdjacent(l, kf);
  if (!nk) return { kf, objs: applyPropKeys(l, kf.objs, f), t: 0 };
  const lin = (f - kf.start) / kf.len;
  const te = applyEase(lin, tw);
  const sampler = tw.path && tw.path.length > 1 ? makeSampler(tw.path) : null;
  const p0 = sampler ? sampler.at(0) : null;
  const pt = sampler ? sampler.at(te) : null;
  const objs = kf.objs.map((a) => {
    const b = nk.objs.find((o) => o.id === a.id);
    if (!b) return a;
    const r = lerpObj(a, b, te, tw);
    if (sampler && pt && p0) {
      r.x = a.x + (pt.x - p0.x);
      r.y = a.y + (pt.y - p0.y);
      if (tw.orient) r.rot += pt.angle - p0.angle;
    }
    return r;
  });
  return { kf, objs: applyPropKeys(l, objs, f), t: lin };
}

// ---------------------------------------------------------------- frame editing (mutating, operate on a draft layer)
/** Remove frames [a,b) without shifting. Trims / splits keyframes as required. */
export function cutRange(l: Layer, a: number, b: number) {
  const out: Keyframe[] = [];
  for (const k of l.keys) {
    const s = k.start;
    const e = k.start + k.len;
    if (e <= a || s >= b) {
      out.push(k);
      continue;
    }
    if (s < a) {
      const left = { ...k, len: a - s };
      out.push(left);
    }
    if (e > b) {
      const right: Keyframe = { ...clone(k), id: uid("k"), start: b, len: e - b };
      if (s >= a) {
        // keyframe start was removed: right piece inherits content, but is only a plain keyframe
        right.label = k.label;
      } else {
        right.tween = null;
        right.label = "";
        right.action = "";
      }
      out.push(right);
    }
  }
  l.keys = out;
  sortKeys(l);
}

export function shiftFrom(l: Layer, f: number, delta: number) {
  for (const k of l.keys) if (k.start >= f) k.start += delta;
  l.clips.forEach((c) => {
    if (c.start >= f) c.start += delta;
  });
}

export function insertFrames(l: Layer, at: number, n = 1) {
  const cover = keyAt(l, at);
  if (cover) {
    cover.len += n;
    for (const k of l.keys) if (k !== cover && k.start > at) k.start += n;
    return;
  }
  const prev = [...l.keys].sort((a, b) => b.start - a.start).find((k) => k.start + k.len <= at);
  if (prev) prev.len = at + n - prev.start;
}

export function removeFrames(l: Layer, at: number, n = 1) {
  cutRange(l, at, at + n);
  for (const k of l.keys) if (k.start >= at + n) k.start -= n;
  for (const c of l.clips) if (c.start >= at + n) c.start -= n;
}

export function insertKeyframe(l: Layer, f: number, blank = false): Keyframe {
  let cover = keyAt(l, f);
  if (!cover) {
    const prev = [...l.keys].sort((a, b) => b.start - a.start).find((k) => k.start + k.len <= f);
    if (!prev) {
      const nk = mkKeyframe(f, 1, []);
      l.keys.push(nk);
      sortKeys(l);
      return nk;
    }
    prev.len = f - prev.start;
    const nk = mkKeyframe(f, 1, blank ? [] : clone(prev.objs));
    l.keys.push(nk);
    sortKeys(l);
    return nk;
  }
  if (cover.start === f) {
    if (blank) {
      cover.objs = [];
      cover.tween = null;
    }
    return cover;
  }
  const end = cover.start + cover.len;
  let objs: Obj[] = [];
  if (!blank) {
    const res = resolveLayer(l, f);
    objs = clone(res ? res.objs : cover.objs);
  }
  const nk = mkKeyframe(f, end - f, objs);
  if (cover.tween && !blank) {
    nk.tween = { ...clone(cover.tween), path: null };
    cover.tween = { ...cover.tween, path: null };
  }
  cover.len = f - cover.start;
  l.keys.push(nk);
  sortKeys(l);
  cover = null;
  return nk;
}

/** Shift+F6: turn a keyframe back into held frames of the previous keyframe (or blank if first). */
export function clearKeyframe(l: Layer, f: number) {
  const k = keyAt(l, f);
  if (!k) return;
  const prev = [...l.keys].filter((x) => x.start + x.len === k.start).pop();
  if (prev && k.start === f) {
    prev.len += k.len;
    l.keys = l.keys.filter((x) => x !== k);
  } else if (k.start === f) {
    k.objs = [];
    k.tween = null;
  }
}

/** Return the keyframe that should receive edits at frame f (creating / baking when needed). */
export function editableKeyframe(l: Layer, f: number): Keyframe {
  const cover = keyAt(l, f);
  if (!cover) return insertKeyframe(l, f, true);
  if (cover.tween && f > cover.start && nextAdjacent(l, cover)) return insertKeyframe(l, f, false);
  return cover;
}

export function createTween(l: Layer, f: number, tw: Tween): boolean {
  const k = keyAt(l, f);
  if (!k) return false;
  let nk = nextAdjacent(l, k);
  if (!nk) {
    if (k.len < 2) {
      k.len = Math.max(2, k.len);
    }
    // turn the last frame of the span into the end keyframe
    const endFrame = k.start + k.len - 1;
    const created = insertKeyframe(l, endFrame, false);
    nk = created;
  }
  k.tween = tw;
  return true;
}

export function frameSpan(k: Keyframe) {
  return [k.start, k.start + k.len - 1] as const;
}

/** Playback window: the document work area bounds main-timeline playback, symbols use their own length. */
export function playRange(
  workArea: { start: number; end: number } | null | undefined,
  inSymbol: boolean,
  len: number,
): { start: number; len: number } {
  if (!workArea || inSymbol) return { start: 0, len: Math.max(1, len) };
  const start = Math.max(0, Math.round(workArea.start));
  const end = Math.max(start, Math.round(workArea.end));
  return { start, len: Math.max(start + 1, end + 1) };
}
