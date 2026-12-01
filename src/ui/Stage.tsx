import { useCallback, useEffect, useRef } from "react";
import { Grid3x3, Magnet, Ruler, ZoomIn, ZoomOut, Maximize, ChevronRight } from "lucide-react";
import * as A from "../actions";
import {
  getState, resolvedAll, selectedPlaced, subscribe, useStore, curLayers, activeLayer, beginGesture, endGesture, set, mutateLayers,
  type S,
} from "../store";
import { renderLayers, renderOnion } from "../engine/render";
import {
  apply, bezierPoint, boundsOfObjs, buildPath as _bp, hitObject, invert, localBounds, nodeBounds, objMatrix, pointInPoly,
  rectsIntersect, simplify, smoothNodes, worldAABB, worldCorners, type Mat, type Pt, type Rect,
} from "../engine/geometry";
import { applyEase } from "../engine/easing";
import { insertAnchorAt } from "../engine/paths";
import { keyAt, nextAdjacent } from "../engine/timeline";
import { onAssetChange } from "../engine/assets";
import { cameraAt } from "../engine/camera";
import { bonesAtFrame, solveFK } from "../engine/rig";
import { isGradientFill } from "../model/types";
import type { Fill, Gradient, Obj, PathNode, ShapeObj } from "../model/types";
import { meshCells, nodeIndex } from "../engine/warp";
import { activeScene, sceneBackground, transitionAlpha } from "../engine/scenes";
import { nudgeWarpPoint, paintSkinWeight } from "../advanced";
import { mkOval, mkPath, mkRect, mkStar, node } from "../model/factory";
import { IconBtn, capturePointer, cx, openContextMenu } from "./common";
import { fontString, measureText } from "../engine/geometry";
import { notePointer } from "../diagnostics";
import { rgbaCss } from "../engine/color";
void _bp;
const RULER = 18;
const HANDLES: Pt[] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
type Drag =
  | { t: "pan"; sx: number; sy: number; ox: number; oy: number }
  | { t: "move"; start: Pt; orig: Record<string, Pt>; bounds: Rect; moved: boolean; hit: string; shift: boolean; targets: { x: number[]; y: number[] } }
  | { t: "marquee"; a: Pt; b: Pt; add: boolean; only?: "bitmap" }
  | { t: "scale"; id: string; h: Pt; o: Obj }
  | { t: "rotate"; id: string; c: Pt; a0: number; o: Obj }
  | { t: "node"; id: string; idx: number; part: "a" | "i" | "o"; o: Obj }
  | { t: "tpath"; idx: number; part: "a" | "i" | "o"; nodes: PathNode[] }
  | { t: "draw"; tool: string; a: Pt; b: Pt; alt: boolean; shift: boolean }
  | { t: "free"; pts: { p: Pt; pr: number; t: number }[] }
  | { t: "lasso"; pts: Pt[] }
  | { t: "guide"; id: string; axis: "h" | "v" }
  | { t: "erase" }
  | { t: "pen"; idx: number }
  | { t: "warp"; id: string; idx: number; last: Pt; M: Mat }
  | { t: "skin"; id: string; M: Mat }
  | {
      t: "grad"; id: string; mode: "move" | "scale";
      b: Rect; inv: Mat; start: Gradient; anchor: Pt; base: number;
    };
interface Preview {
  mouse: Pt | null;
  snapX?: number;
  snapY?: number;
  pen: PathNode[];
}
function recenter(nodes: PathNode[], closed: boolean) {
  const b = nodeBounds(nodes, closed);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return { x: cx, y: cy, nodes: nodes.map((n) => ({ ...n, x: n.x - cx, y: n.y - cy })) };
}
function isShapeObj(o: Obj): o is ShapeObj {
  return o.kind === "rect" || o.kind === "oval" || o.kind === "star" || o.kind === "path";
}
function gradFill(o: Obj | null): Gradient | null {
  if (!o || !isShapeObj(o)) return null;
  const f: Fill = o.fill;
  // On-stage gradient handles only make sense for gradient ramps, never patterns.
  return isGradientFill(f) ? f : null;
}
/** Gradient centre in the object's local coordinate space. */
function gradCentre(b: Rect, f: Gradient): Pt {
  return [b.x + b.w / 2 + (f.gx ?? 0) * b.w, b.y + b.h / 2 + (f.gy ?? 0) * b.h];
}
/** Axis angle (radians) and half-length of the gradient at its current scale. */
function gradAxis(b: Rect, f: Gradient): { angle: number; len: number; base: number } {
  const k = f.gr ?? 1;
  if (f.type === "linear") {
    const angle = (f.angle * Math.PI) / 180;
    const base = (Math.abs(Math.cos(angle)) * b.w + Math.abs(Math.sin(angle)) * b.h) / 2 || 1;
    return { angle, len: base * k, base };
  }
  const base = Math.max(b.w, b.h) / 2 || 1;
  return { angle: Math.PI / 2, len: base * k, base };
}
interface BrushOpts {
  size: number;
  fluid: boolean;
  taper: number; // 0-100, fraction of the stroke that tapers at each end
  pressure: boolean; // honour stylus pressure (ignored when the device has none)
  smoothing: number; // 0-100, width smoothing strength
  spacing: number; // 1-200, % of brush size between sampled stamps
  zoom: number;
}
/**
 * Turn a raw pointer polyline into a closed brush outline. Width is driven by
 * stylus pressure (when the device reports it), speed (fluid brush), and an
 * end taper measured in arc length, so the same stroke looks the same at any
 * zoom level.
 */
function brushOutline(raw: { p: Pt; pr: number; t: number }[], o: BrushOpts): Pt[] {
  // resample: stamps are spaced by the brush setting (percent of the size)
  const minD = Math.max(0.5, (o.size * Math.max(1, Math.min(200, o.spacing))) / 100, 1.5 / o.zoom);
  const pts: { p: Pt; pr: number; t: number }[] = [];
  for (const r of raw) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(r.p[0] - last.p[0], r.p[1] - last.p[1]) >= minD) pts.push(r);
  }
  const R = o.size / 2;
  if (pts.length < 2) {
    const c = pts[0]?.p ?? [0, 0];
    return Array.from({ length: 14 }, (_, i) => [c[0] + Math.cos((i / 14) * Math.PI * 2) * R, c[1] + Math.sin((i / 14) * Math.PI * 2) * R] as Pt);
  }
  // radii: base width, pressure, speed
  let radii = pts.map((pt, i) => {
    const pen = o.pressure && pt.pr > 0 ? 0.12 + pt.pr * 0.88 : 1;
    if (!o.fluid) return R * pen;
    let v = 0;
    if (i > 0) v = Math.hypot(pt.p[0] - pts[i - 1].p[0], pt.p[1] - pts[i - 1].p[1]) / Math.max(1, pt.t - pts[i - 1].t);
    const speedK = 1 - Math.min(0.55, v * 0.12 * o.zoom);
    return R * Math.max(0.15, pen === 1 ? speedK : pen * 0.5 + speedK * 0.5);
  });
  // width smoothing (fluid brush): box blur passes over the radius profile
  const passes = o.fluid ? Math.round((o.smoothing / 100) * 4) : Math.round((o.smoothing / 100) * 2);
  for (let pass = 0; pass < passes; pass++) {
    radii = radii.map((r, i) => (radii[Math.max(0, i - 1)] + r * 2 + radii[Math.min(radii.length - 1, i + 1)]) / 4);
  }
  // end taper by arc length
  const taper = Math.max(0, Math.min(100, o.taper)) / 100;
  if (taper > 0.001) {
    const total: number[] = [0];
    for (let i = 1; i < pts.length; i++) {
      total.push(total[i - 1] + Math.hypot(pts[i].p[0] - pts[i - 1].p[0], pts[i].p[1] - pts[i - 1].p[1]));
    }
    const L = total[total.length - 1];
    const ramp = Math.max(1e-6, (taper * L) / 2);
    radii = radii.map((r, i) => {
      const f = Math.min(1, total[i] / ramp, (L - total[i]) / ramp);
      const k = 0.06 + 0.94 * Math.max(0, Math.min(1, f));
      return r * k;
    });
  }
  const left: Pt[] = [];
  const right: Pt[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 2)].p;
    const b = pts[Math.min(n - 1, i + 2)].p;
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    const [x, y] = pts[i].p;
    left.push([x - dy * radii[i], y + dx * radii[i]]);
    right.push([x + dy * radii[i], y - dx * radii[i]]);
  }
  const cap = (c: Pt, from: Pt, to: Pt, r: number): Pt[] => {
    void to;
    const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
    const out: Pt[] = [];
    for (let i = 1; i < 6; i++) {
      const a = a0 - (Math.PI * i) / 6;
      out.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
    }
    return out;
  };
  const endCap = cap(pts[n - 1].p, left[n - 1], right[n - 1], radii[n - 1]);
  const startCap = cap(pts[0].p, right[0], left[0], radii[0]);
  return [...left, ...endCap, ...right.reverse(), ...startCap];
}
export default function Stage() {
  const wrap = useRef<HTMLDivElement>(null);
  const cvs = useRef<HTMLCanvasElement>(null);
  const coord = useRef<HTMLSpanElement>(null);
  const dims = useRef({ w: 800, h: 500, dpr: 1 });
  const drag = useRef<Drag | null>(null);
  // in-progress polygon lasso (click-to-add vertices)
  const poly = useRef<Pt[] | null>(null);
  const pv = useRef<Preview>({ mouse: null, pen: [] });
  const raf = useRef(0);
  const space = useRef(false);
  const doc = useStore((s) => s.doc);
  useStore((s) => s.editStack);
  const zoom = useStore((s) => s.view.zoom);
  const show = useStore((s) => s.show);
  const editingText = useStore((s) => s.editingText);
  const tool = useStore((s) => s.tool);
  const rulersOn = show.rulers;
  const off = (s: S): Pt => (s.editStack.length ? [s.doc.w / 2, s.doc.h / 2] : [0, 0]);
  const toCtx = (sx: number, sy: number, s = getState()): Pt => {
    const o = off(s);
    return [(sx - s.view.ox) / s.view.zoom - o[0], (sy - s.view.oy) / s.view.zoom - o[1]];
  };
  const toScreen = (p: Pt, s = getState()): Pt => {
    const o = off(s);
    return [s.view.ox + (p[0] + o[0]) * s.view.zoom, s.view.oy + (p[1] + o[1]) * s.view.zoom];
  };
  // ------------------------------------------------------------------ drawing
  const draw = useCallback(() => {
    const c = cvs.current;
    if (!c) return;
    const s = getState();
    const { w, h, dpr } = dims.current;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#34353c";
    ctx.fillRect(0, 0, w, h);
    const { zoom: z, ox, oy } = s.view;
    const d = s.doc;
    const inSym = s.editStack.length > 0;
    const [offx, offy] = off(s);
    // stage
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(z, z);
    ctx.shadowColor = "rgba(0,0,0,.5)";
    ctx.shadowBlur = 24;
    ctx.fillStyle = sceneBackground(d, activeScene(d));
    ctx.fillRect(0, 0, d.w, d.h);
    ctx.restore();
    const layers = curLayers(s);
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(z, z);
    ctx.translate(offx, offy);
    const opts = { doc: d, live: false, clock: 0, editor: true };
    if (s.onion.on) {
      // "Selected layers only" scopes onion skinning to the layers that own the
      // current selection (falls back to every layer when nothing is selected).
      const selLayerIds = new Set(selectedPlaced(s).map((p) => p.layer.id));
      const onionLayers = s.onionMode === "selected" && selLayerIds.size
        ? layers.filter((l) => selLayerIds.has(l.id))
        : layers;
      renderOnion(ctx, onionLayers, s.frame, s.onion, opts);
    }
    renderLayers(ctx, layers, s.frame, opts);
    ctx.restore();
    // scene transition: "fade" dips in from black over the first frames
    if (s.playing) {
      const alpha = transitionAlpha(activeScene(d), s.frame);
      if (alpha > 0) {
        ctx.save();
        ctx.translate(ox, oy);
        ctx.scale(z, z);
        ctx.fillStyle = `rgba(0,0,0,${alpha})`;
        ctx.fillRect(0, 0, d.w, d.h);
        ctx.restore();
      }
    }
    // grid
    if (s.show.grid) {
      const gs = d.grid.size;
      if (gs * z >= 5) {
        ctx.save();
        ctx.strokeStyle = d.grid.color;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= d.w; x += gs) {
          const sx = Math.round(ox + x * z) + 0.5;
          ctx.moveTo(sx, oy);
          ctx.lineTo(sx, oy + d.h * z);
        }
        for (let y = 0; y <= d.h; y += gs) {
          const sy = Math.round(oy + y * z) + 0.5;
          ctx.moveTo(ox, sy);
          ctx.lineTo(ox + d.w * z, sy);
        }
        ctx.stroke();
        ctx.restore();
      }
    }
    // stage outline
    ctx.strokeStyle = inSym ? "rgba(255,255,255,.25)" : "rgba(255,255,255,.12)";
    ctx.setLineDash(inSym ? [4, 4] : []);
    ctx.strokeRect(ox + 0.5, oy + 0.5, d.w * z, d.h * z);
    ctx.setLineDash([]);
    if (inSym) {
      // registration crosshair
      const [rx, ry] = toScreen([0, 0], s);
      ctx.strokeStyle = "#6d7cff";
      ctx.beginPath();
      ctx.moveTo(rx - 9, ry);
      ctx.lineTo(rx + 9, ry);
      ctx.moveTo(rx, ry - 9);
      ctx.lineTo(rx, ry + 9);
      ctx.stroke();
    }
    // guides (locked guides are dashed)
    if (s.show.guides) {
      ctx.lineWidth = 1;
      for (const g of d.guides) {
        const locked = s.viewOpts.guideLock || !!g.locked;
        ctx.strokeStyle = locked ? "#7f8ea3" : "#35d0ff";
        ctx.setLineDash(locked ? [6, 4] : []);
        ctx.beginPath();
        if (g.axis === "v") {
          const x = Math.round(ox + g.pos * z) + 0.5;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
        } else {
          const y = Math.round(oy + g.pos * z) + 0.5;
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    // camera frame + safe areas
    if (s.show.camera) {
      const cam = cameraAt(d, s.frame);
      const cw = d.w / Math.max(0.05, cam.zoom);
      const ch = d.h / Math.max(0.05, cam.zoom);
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(z, z);
      const cx = cam.x;
      const cy = cam.y;
      ctx.translate(cx, cy);
      ctx.rotate((cam.rot * Math.PI) / 180);
      ctx.strokeStyle = "rgba(255,123,213,.85)";
      ctx.lineWidth = 1 / z;
      ctx.setLineDash([6 / z, 4 / z]);
      ctx.strokeRect(-cw / 2, -ch / 2, cw, ch);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-8 / z, 0);
      ctx.lineTo(8 / z, 0);
      ctx.moveTo(0, -8 / z);
      ctx.lineTo(0, 8 / z);
      ctx.stroke();
      ctx.restore();
    }
    if (s.show.safe) {
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,.35)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      const inset = 0.05;
      ctx.strokeRect(ox + d.w * z * inset, oy + d.h * z * inset, d.w * z * (1 - inset * 2), d.h * z * (1 - inset * 2));
      ctx.setLineDash([]);
      ctx.restore();
    }
    // rig skeleton overlay
    if (s.show.bones && d.rig && d.rig.bones.length && !inSym) {
      const joints = solveFK(bonesAtFrame(d.rig, s.frame));
      ctx.save();
      ctx.lineCap = "round";
      for (const j of joints) {
        const [ax, ay] = toScreen([j.x, j.y], s);
        const [bx, by] = toScreen([j.endX, j.endY], s);
        const active = j.bone.id === s.boneId;
        ctx.strokeStyle = active ? "#ffd166" : "rgba(109,124,255,.9)";
        ctx.lineWidth = active ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        const a = Math.atan2(by - ay, bx - ax);
        ctx.fillStyle = active ? "#ffd166" : "rgba(109,124,255,.95)";
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - Math.cos(a - 0.45) * 9, by - Math.sin(a - 0.45) * 9);
        ctx.lineTo(bx - Math.cos(a + 0.45) * 9, by - Math.sin(a + 0.45) * 9);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ax, ay, active ? 5 : 4, 0, Math.PI * 2);
        ctx.fillStyle = active ? "#ffd166" : "#1b1b22";
        ctx.fill();
        ctx.strokeStyle = "#6d7cff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }
    // selection
    const placed = selectedPlaced(s);
    const acc = "#6d7cff";
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = acc;
    for (const p of placed) {
      const cs = worldCorners(p.obj, d).map((q) => toScreen(q, s));
      ctx.beginPath();
      cs.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      ctx.closePath();
      ctx.stroke();
      if (p.obj.kind === "symbol") {
        const [rx, ry] = toScreen([p.obj.x, p.obj.y], s);
        ctx.beginPath();
        ctx.moveTo(rx - 5, ry);
        ctx.lineTo(rx + 5, ry);
        ctx.moveTo(rx, ry - 5);
        ctx.lineTo(rx, ry + 5);
        ctx.stroke();
      }
    }
    if (placed.length > 1) {
      const b = boundsOfObjs(placed.map((p) => p.obj), d)!;
      const a = toScreen([b.x, b.y], s);
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(a[0], a[1], b.w * z, b.h * z);
      ctx.setLineDash([]);
    }
    const one = placed.length === 1 ? placed[0].obj : null;
    const sq = (p: Pt, r = 4, fill = "#fff") => {
      ctx.fillStyle = fill;
      ctx.strokeStyle = acc;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(p[0] - r, p[1] - r, r * 2, r * 2);
      ctx.fill();
      ctx.stroke();
    };
    // gradient transform handles (single shape with a gradient fill)
    const gFill = gradFill(one);
    if (one && gFill) {
      const b = localBounds(one, d);
      const M = objMatrix(one);
      const gc = gradCentre(b, gFill);
      const ax = gradAxis(b, gFill);
      const cS = toScreen(apply(M, gc[0], gc[1]), s);
      const eS = toScreen(apply(M, gc[0] + Math.cos(ax.angle) * ax.len, gc[1] + Math.sin(ax.angle) * ax.len), s);
      ctx.save();
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cS[0], cS[1]);
      ctx.lineTo(eS[0], eS[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cS[0], cS[1], 6, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(30,32,40,0.85)";
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cS[0], cS[1], 2, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(eS[0], eS[1], 5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = acc;
      ctx.stroke();
      ctx.restore();
    }
    // Asset Warp mesh overlay
    if (one?.warp && (s.warpEdit || placed.length === 1)) {
      const M = objMatrix(one);
      const mesh = one.warp;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = s.warpEdit ? "rgba(109,124,255,0.95)" : "rgba(109,124,255,0.35)";
      for (const cell of meshCells(mesh)) {
        const q = cell.quad.map((p) => toScreen(apply(M, p.x, p.y), s));
        ctx.beginPath();
        q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
        ctx.stroke();
      }
      if (s.warpEdit) {
        for (let j = 0; j <= mesh.rows; j++) {
          for (let i = 0; i <= mesh.cols; i++) {
            const p = mesh.pts[nodeIndex(mesh, i, j)];
            if (!p) continue;
            const q = toScreen(apply(M, p.x, p.y), s);
            ctx.beginPath();
            ctx.rect(q[0] - 3.5, q[1] - 3.5, 7, 7);
            ctx.fillStyle = "#fff";
            ctx.fill();
            ctx.strokeStyle = "#6d7cff";
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
    // Soft-skin weight overlay: dot colour = weight on the selected bone
    if (one && one.kind === "path" && one.skin?.length && s.weightPaint) {
      const M = objMatrix(one);
      const bind = one.skin.find((b) => b.boneId === s.boneId) ?? one.skin[0];
      ctx.save();
      one.nodes.forEach((n, i) => {
        const w = bind.weights[i] ?? 0;
        const q = toScreen(apply(M, n.x, n.y), s);
        ctx.beginPath();
        ctx.arc(q[0], q[1], 4 + w * 3, 0, Math.PI * 2);
        ctx.fillStyle = `hsl(${120 * w}, 85%, 55%)`;
        ctx.globalAlpha = 0.35 + w * 0.65;
        ctx.fill();
      });
      ctx.restore();
    }
    if (one && s.tool === "transform") {
      const b = localBounds(one, d);
      const M = objMatrix(one);
      for (const hp of HANDLES) sq(toScreen(apply(M, b.x + b.w * hp[0], b.y + b.h * hp[1]), s));
      const c0 = toScreen(apply(M, b.x + b.w / 2, b.y + b.h / 2), s);
      ctx.beginPath();
      ctx.arc(c0[0], c0[1], 3.5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.stroke();
    }
    if (one && one.kind === "path" && s.tool === "subselect") {
      const M = objMatrix(one);
      ctx.lineWidth = 1;
      for (const n of one.nodes) {
        const a = toScreen(apply(M, n.x, n.y), s);
        if (n.ix || n.iy) {
          const i = toScreen(apply(M, n.x + n.ix, n.y + n.iy), s);
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(i[0], i[1]);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(i[0], i[1], 3, 0, Math.PI * 2);
          ctx.fillStyle = acc;
          ctx.fill();
        }
        if (n.ox || n.oy) {
          const o = toScreen(apply(M, n.x + n.ox, n.y + n.oy), s);
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(o[0], o[1]);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(o[0], o[1], 3, 0, Math.PI * 2);
          ctx.fillStyle = acc;
          ctx.fill();
        }
      }
      for (const n of one.nodes) sq(toScreen(apply(M, n.x, n.y), s), 3.5);
    }
    // motion path
    const al = activeLayer(s);
    const kf = al ? keyAt(al, s.frame) : null;
    if (al && kf?.tween?.path && ["select", "subselect", "transform"].includes(s.tool)) {
      const path = kf.tween.path;
      ctx.strokeStyle = "#f5a623";
      ctx.fillStyle = "#f5a623";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1];
        const b = path[i];
        if (i === 1) {
          const p0 = toScreen([a.x, a.y], s);
          ctx.moveTo(p0[0], p0[1]);
        }
        const c1 = toScreen([a.x + a.ox, a.y + a.oy], s);
        const c2 = toScreen([b.x + b.ix, b.y + b.iy], s);
        const p1 = toScreen([b.x, b.y], s);
        ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1]);
      }
      ctx.stroke();
      // frame dots
      const nk = nextAdjacent(al, kf);
      if (nk) {
        for (let i = 0; i <= kf.len; i++) {
          const te = applyEase(i / kf.len, kf.tween);
          const seg = Math.min(path.length - 2, Math.floor(te * (path.length - 1)));
          const pt = bezierPoint(path[seg], path[seg + 1], te * (path.length - 1) - seg);
          const sp = toScreen(pt, s);
          ctx.beginPath();
          ctx.arc(sp[0], sp[1], i === 0 || i === kf.len ? 3.5 : 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.lineWidth = 1;
      for (const n of path) {
        const a = toScreen([n.x, n.y], s);
        for (const hd of [[n.ix, n.iy], [n.ox, n.oy]]) {
          if (!hd[0] && !hd[1]) continue;
          const q = toScreen([n.x + hd[0], n.y + hd[1]], s);
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(q[0], q[1]);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(q[0], q[1], 3, 0, Math.PI * 2);
          ctx.fill();
        }
        sq(a, 4, "#fff3d6");
      }
    }
    // transient previews
    const dr = drag.current;
    ctx.lineWidth = 1.2;
    if (dr?.t === "marquee") {
      const a = toScreen(dr.a, s);
      const b = toScreen(dr.b, s);
      ctx.fillStyle = "rgba(109,124,255,.12)";
      ctx.strokeStyle = acc;
      ctx.setLineDash([4, 3]);
      ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
      ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
      ctx.setLineDash([]);
    }
    if (poly.current && poly.current.length) {
      const pts = poly.current;
      ctx.strokeStyle = acc;
      ctx.fillStyle = "rgba(109,124,255,.12)";
      ctx.beginPath();
      pts.forEach((p, i) => {
        const q = toScreen(p, s);
        if (i) ctx.lineTo(q[0], q[1]);
        else ctx.moveTo(q[0], q[1]);
      });
      if (pv.current.mouse && pts.length) {
        const q = toScreen(pv.current.mouse, s);
        ctx.lineTo(q[0], q[1]);
      }
      ctx.stroke();
      ctx.closePath();
      if (pts.length > 2) ctx.fill();
      ctx.setLineDash([]);
      for (const p of pts) {
        const q = toScreen(p, s);
        ctx.fillStyle = acc;
        ctx.fillRect(q[0] - 2.5, q[1] - 2.5, 5, 5);
      }
    }
    if (dr?.t === "lasso") {
      ctx.strokeStyle = acc;
      ctx.fillStyle = "rgba(109,124,255,.12)";
      ctx.beginPath();
      dr.pts.forEach((p, i) => {
        const q = toScreen(p, s);
        if (i) ctx.lineTo(q[0], q[1]);
        else ctx.moveTo(q[0], q[1]);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    if (dr?.t === "draw") {
      const o = shapeFromDrag(dr, s);
      if (o) {
        ctx.save();
        ctx.translate(ox, oy);
        ctx.scale(z, z);
        ctx.translate(offx, offy);
        ctx.globalAlpha = 0.85;
        renderLayers(ctx, [{ id: "pv", name: "", type: "normal", visible: true, locked: false, outline: false, color: acc, clips: [], keys: [{ id: "k", start: 0, len: 1, objs: [o], tween: null, label: "", action: "" }] }], 0, { doc: d, live: false, clock: 0, editor: false });
        ctx.restore();
      }
    }
    if (dr?.t === "free") {
      const isBrush = s.tool === "brush";
      ctx.strokeStyle = isBrush ? (typeof s.fill === "string" ? s.fill : "#fff") : s.stroke ?? "#fff";
      ctx.lineWidth = isBrush ? s.toolOpts.brushSize * z : Math.max(1, s.sw * z);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      dr.pts.forEach((p, i) => {
        const q = toScreen(p.p, s);
        if (i) ctx.lineTo(q[0], q[1]);
        else ctx.moveTo(q[0], q[1]);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (pv.current.pen.length) {
      const nodes = pv.current.pen;
      ctx.strokeStyle = acc;
      ctx.lineWidth = Math.max(1.2, s.sw * z);
      ctx.beginPath();
      nodes.forEach((n, i) => {
        const q = toScreen([n.x, n.y], s);
        if (!i) ctx.moveTo(q[0], q[1]);
        else {
          const a = nodes[i - 1];
          const c1 = toScreen([a.x + a.ox, a.y + a.oy], s);
          const c2 = toScreen([n.x + n.ix, n.y + n.iy], s);
          ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], q[0], q[1]);
        }
      });
      const m = pv.current.mouse;
      if (m && !(dr?.t === "pen")) {
        const a = nodes[nodes.length - 1];
        const c1 = toScreen([a.x + a.ox, a.y + a.oy], s);
        const q = toScreen(m, s);
        ctx.setLineDash([4, 3]);
        ctx.bezierCurveTo(c1[0], c1[1], q[0], q[1], q[0], q[1]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      nodes.forEach((n, i) => {
        const q = toScreen([n.x, n.y], s);
        ctx.fillStyle = i === 0 ? "#ffd34d" : "#fff";
        ctx.fillRect(q[0] - 3.5, q[1] - 3.5, 7, 7);
        ctx.strokeRect(q[0] - 3.5, q[1] - 3.5, 7, 7);
        if (n.ox || n.oy) {
          const a = toScreen([n.x + n.ox, n.y + n.oy], s);
          const b = toScreen([n.x + n.ix, n.y + n.iy], s);
          ctx.beginPath();
          ctx.moveTo(b[0], b[1]);
          ctx.lineTo(a[0], a[1]);
          ctx.stroke();
        }
      });
    }
    if (s.tool === "eraser" && pv.current.mouse) {
      const q = toScreen(pv.current.mouse, s);
      ctx.strokeStyle = "#fff";
      ctx.beginPath();
      ctx.arc(q[0], q[1], (s.toolOpts.eraserSize / 2) * z, 0, Math.PI * 2);
      ctx.stroke();
    }
    // snap lines
    ctx.strokeStyle = "#ff4fd8";
    ctx.lineWidth = 1;
    if (pv.current.snapX !== undefined) {
      const x = Math.round(toScreen([pv.current.snapX, 0], s)[0]) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    if (pv.current.snapY !== undefined) {
      const y = Math.round(toScreen([0, pv.current.snapY], s)[1]) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // rulers
    if (s.show.rulers) {
      ctx.fillStyle = "#1b1c21";
      ctx.fillRect(0, 0, w, RULER);
      ctx.fillRect(0, 0, RULER, h);
      ctx.strokeStyle = "#3a3c48";
      ctx.beginPath();
      ctx.moveTo(0, RULER + 0.5);
      ctx.lineTo(w, RULER + 0.5);
      ctx.moveTo(RULER + 0.5, 0);
      ctx.lineTo(RULER + 0.5, h);
      ctx.stroke();
      const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
      const major = steps.find((st) => st * z >= 60) ?? 5000;
      const minor = major / 5;
      // ruler units: px is native, other units are converted at 96 dpi
      const U = s.viewOpts.units;
      const unitScale = U === "in" ? 96 : U === "cm" ? 96 / 2.54 : U === "mm" ? 96 / 25.4 : 1;
      const label = (v: number) => (U === "px" ? String(Math.round(v)) : (v / unitScale).toFixed(U === "in" ? 2 : 1));
      ctx.font = "9px Inter, system-ui, sans-serif";
      ctx.fillStyle = "#8a8ea3";
      ctx.strokeStyle = "#555868";
      ctx.textBaseline = "top";
      const x0 = Math.floor(-ox / z / minor) * minor;
      for (let v = x0; ox + v * z < w; v += minor) {
        const x = Math.round(ox + v * z) + 0.5;
        if (x < RULER) continue;
        const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
        ctx.beginPath();
        ctx.moveTo(x, isMajor ? 2 : RULER - 5);
        ctx.lineTo(x, RULER);
        ctx.stroke();
        if (isMajor) {
          ctx.textAlign = "left";
          ctx.fillText(label(v), x + 2, 2);
        }
      }
      const y0 = Math.floor(-oy / z / minor) * minor;
      for (let v = y0; oy + v * z < h; v += minor) {
        const y = Math.round(oy + v * z) + 0.5;
        if (y < RULER) continue;
        const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
        ctx.beginPath();
        ctx.moveTo(isMajor ? 2 : RULER - 5, y);
        ctx.lineTo(RULER, y);
        ctx.stroke();
        if (isMajor) {
          ctx.save();
          ctx.translate(2, y + 2);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = "right";
          ctx.fillText(label(v), 0, 0);
          ctx.restore();
        }
      }
      const m = pv.current.mouse;
      if (m) {
        const q = toScreen(m, s);
        ctx.strokeStyle = "#6d7cff";
        ctx.beginPath();
        ctx.moveTo(q[0] + 0.5, 0);
        ctx.lineTo(q[0] + 0.5, RULER);
        ctx.moveTo(0, q[1] + 0.5);
        ctx.lineTo(RULER, q[1] + 0.5);
        ctx.stroke();
      }
      ctx.fillStyle = "#1b1c21";
      ctx.fillRect(0, 0, RULER, RULER);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const schedule = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      draw();
    });
  }, [draw]);
  function shapeFromDrag(dr: Extract<Drag, { t: "draw" }>, s: S): Obj | null {
    let [x0, y0] = dr.a;
    let [x1, y1] = dr.b;
    if (dr.tool === "line") {
      if (dr.shift) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(dx, dy);
        x1 = x0 + Math.cos(ang) * len;
        y1 = y0 + Math.sin(ang) * len;
      }
      if (Math.hypot(x1 - x0, y1 - y0) < 2) return null;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      return mkPath(cx, cy, [node(x0 - cx, y0 - cy), node(x1 - cx, y1 - cy)], false, {
        fill: null, stroke: s.stroke ?? (typeof s.fill === "string" ? s.fill : "#ffffff"), sw: s.sw,
      });
    }
    let w = x1 - x0;
    let hh = y1 - y0;
    if (dr.shift) {
      const m = Math.max(Math.abs(w), Math.abs(hh));
      w = Math.sign(w || 1) * m;
      hh = Math.sign(hh || 1) * m;
    }
    let cx: number;
    let cy: number;
    if (dr.alt) {
      cx = x0;
      cy = y0;
      w *= 2;
      hh *= 2;
    } else {
      cx = x0 + w / 2;
      cy = y0 + hh / 2;
    }
    w = Math.abs(w);
    hh = Math.abs(hh);
    if (w < 2 || hh < 2) return null;
    const style = { fill: s.fill, stroke: s.stroke, sw: s.sw };
    const t = s.toolOpts;
    if (dr.tool === "rect") return mkRect(cx, cy, w, hh, { ...style, r: t.radius });
    if (dr.tool === "oval") return mkOval(cx, cy, w, hh, { ...style, inner: t.inner, a0: t.ovalStart, a1: t.ovalEnd });
    if (dr.tool === "star") return mkStar(cx, cy, w, hh, { ...style, sides: t.sides, star: t.star, depth: t.depth });
    return null;
  }
  // ------------------------------------------------------------------ lifecycle
  useEffect(() => {
    const unsub = subscribe(schedule);
    const unsub2 = onAssetChange(schedule);
    return () => {
      unsub();
      unsub2();
      cancelAnimationFrame(raf.current);
    };
  }, [schedule]);
  const fit = useCallback(() => {
    const s = getState();
    const { w, h } = dims.current;
    const r = s.show.rulers ? RULER : 0;
    const aw = w - r - 40;
    const ah = h - r - 40;
    const z = Math.max(0.05, Math.min(aw / s.doc.w, ah / s.doc.h, 2));
    set({ view: { zoom: z, ox: r + (w - r - s.doc.w * z) / 2, oy: r + (h - r - s.doc.h * z) / 2 } });
  }, []);
  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      dims.current = { w: r.width, h: r.height, dpr };
      A.stageSize.w = r.width;
      A.stageSize.h = r.height;
      const c = cvs.current!;
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
      c.style.width = r.width + "px";
      c.style.height = r.height + "px";
      draw();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw]);
  const fitTick = useStore((s) => s.fitTick);
  useEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTick, rulersOn]);
  useEffect(() => {
    schedule();
  }, [doc, schedule]);
  // wheel zoom / pan
  useEffect(() => {
    const el = cvs.current!;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      if (e.ctrlKey || e.metaKey) {
        A.setZoom(getState().view.zoom * Math.exp(-e.deltaY * 0.0018), x, y);
      } else {
        const v = getState().view;
        set({ view: { ...v, ox: v.ox - (e.shiftKey ? e.deltaY : e.deltaX), oy: v.oy - (e.shiftKey ? 0 : e.deltaY) } });
      }
    };
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, []);
  // spacebar pan + pen finalisation keys (capture phase so global shortcuts don't steal them)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
      if (e.code === "Space") {
        space.current = true;
        e.preventDefault();
      }
      if (pv.current.pen.length && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        finalizePen(false);
      }
      // Polygon lasso: Enter closes and selects, Escape throws the loop away.
      if (poly.current && poly.current.length) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopImmediatePropagation();
          const pts = poly.current;
          poly.current = null;
          if (pts.length >= 3) A.selectInPoly(pts, e.altKey ? "contain" : "touch", e.shiftKey);
          schedule();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          poly.current = null;
          schedule();
        }
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (tool !== "pen" && pv.current.pen.length) finalizePen(false);
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);
  // ------------------------------------------------------------------ helpers
  function finalizePen(close: boolean) {
    const s = getState();
    let nodes = pv.current.pen;
    pv.current.pen = [];
    if (nodes.length < 2) return schedule();
    const closed = close;
    nodes = nodes.map((n) => ({ ...n }));
    const r = recenter(nodes, closed);
    A.addObjects(
      [mkPath(r.x, r.y, r.nodes, closed, {
        fill: closed ? s.fill : null,
        stroke: s.stroke ?? (!closed && typeof s.fill === "string" ? s.fill : closed ? null : "#ffffff"),
        sw: s.sw,
      })],
      "Pen",
    );
    schedule();
  }
  function buildTargets(exclude: Set<string>) {
    const s = getState();
    const [ox, oy] = off(s);
    const t = { x: [] as number[], y: [] as number[] };
    if (s.show.snapGuides && s.show.guides) {
      for (const g of s.doc.guides) (g.axis === "v" ? t.x : t.y).push(g.pos - (g.axis === "v" ? ox : oy));
    }
    if (s.show.snapObjects) {
      const d = s.doc;
      t.x.push(-ox, d.w / 2 - ox, d.w - ox);
      t.y.push(-oy, d.h / 2 - oy, d.h - oy);
      for (const p of resolvedAll(s)) {
        if (exclude.has(p.obj.id) || !p.layer.visible) continue;
        const b = worldAABB(p.obj, d);
        t.x.push(b.x, b.x + b.w / 2, b.x + b.w);
        t.y.push(b.y, b.y + b.h / 2, b.y + b.h);
      }
    }
    return t;
  }
  function snapAxis(vals: number[], targets: number[], axis: 0 | 1): { d: number; at?: number } {
    const s = getState();
    const tol = 6 / s.view.zoom;
    const [ox, oy] = off(s);
    const offv = axis === 0 ? ox : oy;
    let best = tol;
    let res: { d: number; at?: number } = { d: 0 };
    for (const v of vals) {
      for (const t of targets) {
        const dd = t - v;
        if (Math.abs(dd) < best) {
          best = Math.abs(dd);
          res = { d: dd, at: t };
        }
      }
      if (s.show.snapGrid) {
        const g = s.doc.grid.size;
        const stage = v + offv;
        const m = Math.round(stage / g) * g;
        const dd = m - stage;
        if (Math.abs(dd) < best) {
          best = Math.abs(dd);
          res = { d: dd, at: m - offv };
        }
      }
    }
    return res;
  }
  function snapPt(p: Pt, targets = buildTargets(new Set())): Pt {
    const sx = snapAxis([p[0]], targets.x, 0);
    const sy = snapAxis([p[1]], targets.y, 1);
    pv.current.snapX = sx.at;
    pv.current.snapY = sy.at;
    return [p[0] + sx.d, p[1] + sy.d];
  }
  function pick(p: Pt, tolPx = 4, s = getState()) {
    const tol = tolPx / s.view.zoom;
    for (const pl of resolvedAll(s)) {
      if (!pl.layer.visible || pl.layer.locked) continue;
      if (hitObject(pl.obj, p[0], p[1], s.doc, tol)) return pl;
    }
    return null;
  }
  function local(e: React.PointerEvent | React.MouseEvent): Pt {
    const r = wrap.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  // ------------------------------------------------------------------ pointer down
  function onDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button === 2) return;
    const s = getState();
    const [sx, sy] = local(e);
    notePointer("down", `${e.pointerType} @ ${Math.round(sx)},${Math.round(sy)} · ${s.tool}`);
    const el = e.currentTarget;
    const cap = () => capturePointer({ currentTarget: el, pointerId: e.pointerId });
    if (s.editingText) return;
    // pan
    if (e.button === 1 || space.current || s.tool === "hand") {
      cap();
      drag.current = { t: "pan", sx, sy, ox: s.view.ox, oy: s.view.oy };
      return;
    }
    // rulers → guides
    if (s.show.rulers && (sx < RULER || sy < RULER)) {
      if (sx < RULER && sy < RULER) return;
      cap();
      const axis = sy < RULER ? "h" : "v";
      const st = toCtx(sx, sy, s);
      const o = off(s);
      beginGesture();
      const id = A.addGuide(axis, axis === "h" ? st[1] + o[1] : st[0] + o[0]);
      drag.current = { t: "guide", id, axis };
      return;
    }
    const p = toCtx(sx, sy, s);
    const selTools = ["select", "subselect", "transform"];
    // existing guide drag
    if (selTools.includes(s.tool) && s.show.guides) {
      const o = off(s);
      for (const g of s.doc.guides) {
        const gs = g.axis === "v" ? s.view.ox + g.pos * s.view.zoom : s.view.oy + g.pos * s.view.zoom;
        if (Math.abs((g.axis === "v" ? sx : sy) - gs) < 4 && pick(p, 4, s) === null) {
          if (s.viewOpts.guideLock || g.locked) {
            A.toggleGuideLockById(g.id);
            return;
          }
          cap();
          beginGesture();
          drag.current = { t: "guide", id: g.id, axis: g.axis };
          void o;
          return;
        }
      }
    }
    cap();
    const sp = (q: Pt) => toScreen(q, s);
    switch (s.tool) {
      case "select":
      case "subselect":
      case "transform": {
        // motion path handles
        const al = activeLayer(s);
        const kf = al ? keyAt(al, s.frame) : null;
        if (kf?.tween?.path) {
          const path = kf.tween.path;
          for (let i = 0; i < path.length; i++) {
            const n = path[i];
            const cands: ["i" | "o" | "a", Pt][] = [
              ["i", [n.x + n.ix, n.y + n.iy]], ["o", [n.x + n.ox, n.y + n.oy]], ["a", [n.x, n.y]],
            ];
            for (const [part, q] of cands) {
              if (part !== "a" && !(part === "i" ? n.ix || n.iy : n.ox || n.oy)) continue;
              const ss = sp(q);
              if (Math.hypot(ss[0] - sx, ss[1] - sy) < 7) {
                beginGesture();
                drag.current = { t: "tpath", idx: i, part, nodes: structuredClone(path) };
                return;
              }
            }
          }
        }
        const sel = selectedPlaced(s);
        const one = sel.length === 1 ? sel[0].obj : null;
        // Asset Warp mesh points take priority while the warp editor is on
        if (one?.warp && s.warpEdit) {
          const WM = objMatrix(one);
          const invW = invert(WM);
          if (invW) {
            const mesh = one.warp;
            for (let j = 0; j <= mesh.rows; j++) {
              for (let i = 0; i <= mesh.cols; i++) {
                const idx = nodeIndex(mesh, i, j);
                const p = mesh.pts[idx];
                if (!p) continue;
                const q = sp(apply(WM, p.x, p.y));
                if (Math.hypot(q[0] - sx, q[1] - sy) < 8) {
                  beginGesture();
                  drag.current = { t: "warp", id: one.id, idx, last: [p.x, p.y], M: invW };
                  return;
                }
              }
            }
          }
        }
        // weight painting: click/drag on nodes to set the selected bone's weight
        if (one && one.kind === "path" && one.skin?.length && s.weightPaint && s.boneId) {
          const M = objMatrix(one);
          const nearest = (px: number, py: number) => {
            let best = -1;
            let bd = 16;
            one.nodes.forEach((n, i) => {
              const q = sp(apply(M, n.x, n.y));
              const dist = Math.hypot(q[0] - px, q[1] - py);
              if (dist < bd) {
                bd = dist;
                best = i;
              }
            });
            return best;
          };
          const idx = nearest(sx, sy);
          if (idx >= 0) {
            beginGesture();
            paintSkinWeight(one.id, idx, s.boneId, s.weightBrush);
            drag.current = { t: "skin", id: one.id, M };
            return;
          }
        }
        // gradient transform handles hit test
        if (one) {
          const gf = gradFill(one);
          if (gf) {
            const gb = localBounds(one, s.doc);
            const GM = objMatrix(one);
            const invM = invert(GM);
            const gc = gradCentre(gb, gf);
            const ga = gradAxis(gb, gf);
            const cS = sp(apply(GM, gc[0], gc[1]));
            const eS = sp(apply(GM, gc[0] + Math.cos(ga.angle) * ga.len, gc[1] + Math.sin(ga.angle) * ga.len));
            if (invM) {
              if (Math.hypot(cS[0] - sx, cS[1] - sy) < 9) {
                beginGesture();
                drag.current = { t: "grad", id: one.id, mode: "move", b: gb, inv: invM, start: structuredClone(gf), anchor: gc, base: ga.base };
                return;
              }
              if (Math.hypot(eS[0] - sx, eS[1] - sy) < 9) {
                beginGesture();
                drag.current = { t: "grad", id: one.id, mode: "scale", b: gb, inv: invM, start: structuredClone(gf), anchor: gc, base: ga.base };
                return;
              }
            }
          }
        }
        // transform handles
        if (one && s.tool === "transform") {
          const b = localBounds(one, s.doc);
          const M = objMatrix(one);
          for (const hp of HANDLES) {
            const q = sp(apply(M, b.x + b.w * hp[0], b.y + b.h * hp[1]));
            if (Math.hypot(q[0] - sx, q[1] - sy) < 8) {
              beginGesture();
              drag.current = { t: "scale", id: one.id, h: hp, o: structuredClone(one) };
              return;
            }
          }
          const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map((hp) => sp(apply(M, b.x + b.w * hp[0], b.y + b.h * hp[1])));
          const near = corners.some((q) => Math.hypot(q[0] - sx, q[1] - sy) < 26);
          if (near && !pointInPoly([sx, sy], corners)) {
            const c = apply(M, b.x + b.w / 2, b.y + b.h / 2);
            beginGesture();
            drag.current = { t: "rotate", id: one.id, c, a0: Math.atan2(p[1] - c[1], p[0] - c[0]), o: structuredClone(one) };
            return;
          }
        }
        // node editing
        if (one && one.kind === "path" && s.tool === "subselect") {
          const M = objMatrix(one);
          for (let i = 0; i < one.nodes.length; i++) {
            const n = one.nodes[i];
            const cands: ["i" | "o" | "a", Pt][] = [
              ["i", [n.x + n.ix, n.y + n.iy]], ["o", [n.x + n.ox, n.y + n.oy]], ["a", [n.x, n.y]],
            ];
            for (const [part, q] of cands) {
              if (part !== "a" && !(part === "i" ? n.ix || n.iy : n.ox || n.oy)) continue;
              const ss = sp(apply(M, q[0], q[1]));
              if (Math.hypot(ss[0] - sx, ss[1] - sy) < 7) {
                beginGesture();
                drag.current = { t: "node", id: one.id, idx: i, part, o: structuredClone(one) };
                return;
              }
            }
          }
        }
        // Alt+click on a segment inserts an anchor (real de Casteljau split).
        if (e.altKey && one && one.kind === "path" && s.tool === "subselect") {
          const M = objMatrix(one);
          const inv = invert(M);
          if (inv) {
            const lp = apply(inv, p[0], p[1]);
            const res = insertAnchorAt(one.nodes, one.closed, lp, 9 / s.view.zoom);
            if (res) {
              A.editObjects("Add Anchor", [one.id], (ob) => {
                if (ob.kind === "path") ob.nodes = res.nodes;
              });
              A.selectIds([one.id]);
              return;
            }
          }
        }
        const hit = pick(p, 5, s);
        if (hit) {
          let ids = s.selIds;
          if (e.shiftKey) {
            A.toggleSelect(hit.obj.id);
            return;
          }
          if (!ids.includes(hit.obj.id)) {
            A.selectIds([hit.obj.id]);
            ids = [hit.obj.id];
            if (s.tool === "subselect" && hit.obj.kind !== "path" && hit.obj.kind !== "text" && hit.obj.kind !== "symbol" && hit.obj.kind !== "bitmap") {
              A.breakApart();
              return;
            }
          }
          beginGesture();
          if (e.altKey) {
            const dups = selectedPlaced(getState()).map((q) => A.freshObj(q.obj));
            A.addObjects(dups, "Duplicate");
            ids = dups.map((d) => d.id);
          }
          const placed = resolvedAll(getState()).filter((q) => ids.includes(q.obj.id));
          const orig: Record<string, Pt> = {};
          placed.forEach((q) => (orig[q.obj.id] = [q.obj.x, q.obj.y]));
          const b = boundsOfObjs(placed.map((q) => q.obj), s.doc) ?? { x: 0, y: 0, w: 0, h: 0 };
          drag.current = { t: "move", start: p, orig, bounds: b, moved: false, hit: hit.obj.id, shift: false, targets: buildTargets(new Set(ids)) };
        } else {
          if (!e.shiftKey) A.deselect();
          drag.current = { t: "marquee", a: p, b: p, add: e.shiftKey };
        }
        return;
      }
      case "lasso":
        drag.current = { t: "lasso", pts: [p] };
        return;
      case "polylasso": {
        const pts = poly.current;
        const close = pts && pts.length >= 3 && (Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) * s.view.zoom < 10);
        if (!pts) {
          poly.current = [p];
        } else if (close || e.detail >= 2) {
          A.selectInPoly(pts, e.altKey ? "contain" : "touch", e.shiftKey);
          poly.current = null;
        } else {
          poly.current = [...pts, p];
        }
        schedule();
        return;
      }
      case "pivot": {
        A.setPivotAt(p);
        schedule();
        return;
      }
      case "bitmapselect": {
        const hit = pick(p, 4, s);
        if (hit && hit.obj.kind === "bitmap") {
          A.selectIds([hit.obj.id], e.shiftKey);
        }
        // Dragging from anywhere marquees bitmaps only; a click keeps the picked bitmap.
        drag.current = { t: "marquee", a: p, b: p, add: e.shiftKey, only: "bitmap" };
        return;
      }
      case "rect":
      case "oval":
      case "star":
      case "line": {
        const q = snapPt(p);
        drag.current = { t: "draw", tool: s.tool, a: q, b: q, alt: e.altKey, shift: e.shiftKey };
        return;
      }
      case "pencil":
      case "brush":
        drag.current = { t: "free", pts: [{ p, pr: e.pointerType === "pen" ? e.pressure : 0, t: performance.now() }] };
        return;
      case "pen": {
        const q = snapPt(p);
        const nodes = pv.current.pen;
        if (nodes.length > 2) {
          const f = sp([nodes[0].x, nodes[0].y]);
          if (Math.hypot(f[0] - sx, f[1] - sy) < 9) {
            finalizePen(true);
            return;
          }
        }
        nodes.push(node(q[0], q[1]));
        drag.current = { t: "pen", idx: nodes.length - 1 };
        schedule();
        return;
      }
      case "text": {
        const hit = pick(p, 3, s);
        if (hit && hit.obj.kind === "text") {
          A.selectIds([hit.obj.id]);
          beginGesture();
          set({ editingText: hit.obj.id });
        } else {
          beginGesture();
          const id = A.createText(p[0], p[1]);
          set({ editingText: id });
        }
        return;
      }
      case "bucket": {
        // Real flood fill first: close gaps, trace the enclosed area, insert it as a
        // filled vector path. Falls back to recolouring the clicked object when the
        // click lands inside a closed, already-filled shape.
        const filled = A.bucketFillAt(p, {
          tolerance: s.toolOpts.bucketTolerance,
          gap: s.toolOpts.bucketGap,
          expand: s.toolOpts.bucketExpand,
        });
        if (!filled) {
          const hit = pick(p, 3, s);
          if (hit) {
            A.selectIds([hit.obj.id]);
            A.updateSelected("Paint Bucket", (o) => {
              if (o.kind === "text") {
                if (typeof s.fill === "string") o.color = s.fill;
              } else if (o.kind !== "symbol" && o.kind !== "bitmap") (o as ShapeObj).fill = s.fill;
            });
          }
        }
        return;
      }
      case "ink": {
        const hit = pick(p, 6, s);
        if (hit && hit.obj.kind !== "text" && hit.obj.kind !== "symbol" && hit.obj.kind !== "bitmap") {
          A.selectIds([hit.obj.id]);
          A.updateSelected("Ink Bottle", (o) => {
            (o as ShapeObj).stroke = s.stroke ?? "#ffffff";
            (o as ShapeObj).sw = s.sw;
          });
        }
        return;
      }
      case "eyedropper": {
        const hit = pick(p, 3, s);
        if (hit) {
          const o = hit.obj;
          if (o.kind === "text") set({ fill: o.color });
          else if (o.kind === "rect" || o.kind === "oval" || o.kind === "star" || o.kind === "path") set({ fill: o.fill ?? s.fill, stroke: o.stroke ?? s.stroke, sw: o.sw });
          A.setTool("bucket");
        }
        return;
      }
      case "eraser":
        beginGesture();
        drag.current = { t: "erase" };
        eraseAt(p);
        return;
      case "zoom":
        A.setZoom(s.view.zoom * (e.altKey ? 0.5 : 2), sx, sy);
        return;
    }
  }
  function eraseAt(p: Pt) {
    const s = getState();
    const tol = s.toolOpts.eraserSize / 2 / s.view.zoom;
    const mode = s.toolOpts.eraserMode;
    const hits = resolvedAll(s).filter((pl) => {
      if (!pl.layer.visible || pl.layer.locked) return false;
      if (mode === "selected" && !s.selIds.includes(pl.obj.id)) return false;
      return hitObject(pl.obj, p[0], p[1], s.doc, tol);
    });
    if (!hits.length) return;
    const ids = hits.map((h) => h.obj.id);
    if (mode === "objects" || mode === "selected") {
      const f = s.frame;
      A.editObjects("Erase", ids, () => {});
      const keep = new Set(ids);
      mutateLayers("Erase", (layers) => {
        for (const l of layers) {
          const k = keyAt(l, f);
          if (k && k.objs.some((o) => keep.has(o.id))) k.objs = k.objs.filter((o) => !keep.has(o.id));
        }
      });
    } else {
      A.editObjects("Erase", ids, (o) => {
        if (o.kind === "rect" || o.kind === "oval" || o.kind === "star" || o.kind === "path") {
          if (mode === "fills") o.fill = null;
          if (mode === "lines") o.stroke = null;
        }
      });
    }
  }
  // ------------------------------------------------------------------ pointer move
  function onMove(e: React.PointerEvent<HTMLCanvasElement>) {
    notePointer("move");
    const s = getState();
    const [sx, sy] = local(e);
    const p = toCtx(sx, sy, s);
    pv.current.mouse = p;
    if (coord.current) {
      const o = off(s);
      coord.current.textContent = `${Math.round(p[0] + o[0])}, ${Math.round(p[1] + o[1])}`;
    }
    const dr = drag.current;
    pv.current.snapX = undefined;
    pv.current.snapY = undefined;
    if (!dr) {
      schedule();
      return;
    }
    switch (dr.t) {
      case "pan":
        set({ view: { ...s.view, ox: dr.ox + (sx - dr.sx), oy: dr.oy + (sy - dr.sy) } });
        break;
      case "guide": {
        const o = off(s);
        const inRuler = dr.axis === "h" ? sy < RULER : sx < RULER;
        void inRuler;
        A.moveGuide(dr.id, dr.axis === "h" ? p[1] + o[1] : p[0] + o[0]);
        break;
      }
      case "marquee":
        dr.b = p;
        schedule();
        break;
      case "lasso":
        dr.pts.push(p);
        schedule();
        break;
      case "move": {
        let dx = p[0] - dr.start[0];
        let dy = p[1] - dr.start[1];
        if (!dr.moved && Math.hypot(dx * s.view.zoom, dy * s.view.zoom) < 3) return;
        dr.moved = true;
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const b = dr.bounds;
        const bx = [b.x + dx, b.x + dx + b.w / 2, b.x + dx + b.w];
        const by = [b.y + dy, b.y + dy + b.h / 2, b.y + dy + b.h];
        const sxn = snapAxis(bx, dr.targets.x, 0);
        const syn = snapAxis(by, dr.targets.y, 1);
        if (!e.shiftKey || Math.abs(dx) > 0) dx += sxn.d;
        if (!e.shiftKey || Math.abs(dy) > 0) dy += syn.d;
        pv.current.snapX = sxn.at;
        pv.current.snapY = syn.at;
        const orig = dr.orig;
        A.editObjects("Move", Object.keys(orig), (o) => {
          o.x = orig[o.id][0] + dx;
          o.y = orig[o.id][1] + dy;
        });
        break;
      }
      case "scale": {
        const o = dr.o;
        const b = localBounds(o, s.doc);
        const inv = invert(objMatrix(o));
        if (!inv) break;
        const lp = apply(inv, p[0], p[1]);
        const h = dr.h;
        const hx = b.x + b.w * h[0];
        const hy = b.y + b.h * h[1];
        const ax = e.altKey ? b.x + b.w / 2 : b.x + b.w * (1 - h[0]);
        const ay = e.altKey ? b.y + b.h / 2 : b.y + b.h * (1 - h[1]);
        let kx = h[0] === 0.5 || Math.abs(hx - ax) < 1e-6 ? 1 : (lp[0] - ax) / (hx - ax);
        let ky = h[1] === 0.5 || Math.abs(hy - ay) < 1e-6 ? 1 : (lp[1] - ay) / (hy - ay);
        if (e.shiftKey && h[0] !== 0.5 && h[1] !== 0.5) {
          const k = Math.abs(kx) > Math.abs(ky) ? kx : ky;
          kx = k;
          ky = k;
        }
        const A0 = apply(objMatrix(o), ax, ay);
        const nsx = o.sx * kx;
        const nsy = o.sy * ky;
        const M1 = objMatrix({ ...o, sx: nsx, sy: nsy });
        const q = apply(M1, ax, ay);
        A.editObjects("Scale", [dr.id], (ob) => {
          ob.sx = nsx;
          ob.sy = nsy;
          ob.x = o.x + (A0[0] - q[0]);
          ob.y = o.y + (A0[1] - q[1]);
        });
        break;
      }
      case "skin": {
        if (!s.boneId) break;
        const sel2 = selectedPlaced(s);
        const ob = sel2.find((p) => p.obj.id === dr.id)?.obj;
        if (!ob || ob.kind !== "path" || !ob.skin?.length) break;
        let best = -1;
        let bd = 16;
        ob.nodes.forEach((n, i) => {
          const w = apply(dr.M, n.x, n.y);
          const q = toScreen(w, s);
          const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (dist < bd) {
            bd = dist;
            best = i;
          }
        });
        if (best >= 0) paintSkinWeight(dr.id, best, s.boneId, s.weightBrush);
        break;
      }
      case "warp": {
        const lp = apply(dr.M, p[0], p[1]);
        const dx = lp[0] - dr.last[0];
        const dy = lp[1] - dr.last[1];
        if (Math.abs(dx) + Math.abs(dy) > 1e-6) {
          nudgeWarpPoint(dr.id, dr.idx, dx, dy);
          dr.last = [lp[0], lp[1]];
        }
        break;
      }
      case "grad": {
        const lp = apply(dr.inv, p[0], p[1]);
        const id = dr.id;
        const b = dr.b;
        if (dr.mode === "move") {
          const dx = (lp[0] - dr.anchor[0]) / (b.w || 1);
          const dy = (lp[1] - dr.anchor[1]) / (b.h || 1);
          A.editObjects("Gradient", [id], (ob) => {
            const f = gradFill(ob);
            if (!f) return;
            f.gx = Math.max(-2, Math.min(2, (dr.start.gx ?? 0) + dx));
            f.gy = Math.max(-2, Math.min(2, (dr.start.gy ?? 0) + dy));
          });
        } else {
          const angle = Math.atan2(lp[1] - dr.anchor[1], lp[0] - dr.anchor[0]);
          const dist = Math.hypot(lp[0] - dr.anchor[0], lp[1] - dr.anchor[1]);
          A.editObjects("Gradient", [id], (ob) => {
            const f = gradFill(ob);
            if (!f) return;
            if (f.type === "linear") {
              f.angle = Math.round((angle * 180) / Math.PI);
              const base = (Math.abs(Math.cos(angle)) * b.w + Math.abs(Math.sin(angle)) * b.h) / 2 || 1;
              f.gr = Math.max(0.05, Math.min(20, dist / base));
            } else {
              f.gr = Math.max(0.05, Math.min(20, dist / (dr.base || 1)));
            }
          });
        }
        break;
      }
      case "rotate": {
        const o = dr.o;
        let rot = o.rot + ((Math.atan2(p[1] - dr.c[1], p[0] - dr.c[0]) - dr.a0) * 180) / Math.PI;
        if (e.shiftKey) rot = Math.round(rot / 15) * 15;
        const b = localBounds(o, s.doc);
        const M1 = objMatrix({ ...o, rot });
        const q = apply(M1, b.x + b.w / 2, b.y + b.h / 2);
        A.editObjects("Rotate", [dr.id], (ob) => {
          ob.rot = rot;
          ob.x = o.x + (dr.c[0] - q[0]);
          ob.y = o.y + (dr.c[1] - q[1]);
        });
        break;
      }
      case "node": {
        const o = dr.o as Extract<Obj, { kind: "path" }>;
        const inv = invert(objMatrix(o));
        if (!inv) break;
        const lp = apply(inv, p[0], p[1]);
        const n0 = o.nodes[dr.idx];
        A.editObjects("Edit Node", [dr.id], (ob) => {
          if (ob.kind !== "path") return;
          const n = ob.nodes[dr.idx];
          if (dr.part === "a") {
            n.x = lp[0];
            n.y = lp[1];
          } else if (dr.part === "o") {
            n.ox = lp[0] - n.x;
            n.oy = lp[1] - n.y;
            if (!e.altKey) {
              const len = Math.hypot(n0.ix, n0.iy) || Math.hypot(n.ox, n.oy);
              const l2 = Math.hypot(n.ox, n.oy) || 1;
              n.ix = (-n.ox / l2) * len;
              n.iy = (-n.oy / l2) * len;
            }
          } else {
            n.ix = lp[0] - n.x;
            n.iy = lp[1] - n.y;
            if (!e.altKey) {
              const len = Math.hypot(n0.ox, n0.oy) || Math.hypot(n.ix, n.iy);
              const l2 = Math.hypot(n.ix, n.iy) || 1;
              n.ox = (-n.ix / l2) * len;
              n.oy = (-n.iy / l2) * len;
            }
          }
        });
        break;
      }
      case "tpath": {
        const nodes = structuredClone(dr.nodes);
        const n = nodes[dr.idx];
        if (dr.part === "a") {
          n.x = p[0];
          n.y = p[1];
        } else if (dr.part === "o") {
          n.ox = p[0] - n.x;
          n.oy = p[1] - n.y;
        } else {
          n.ix = p[0] - n.x;
          n.iy = p[1] - n.y;
        }
        A.setTweenPath(nodes);
        break;
      }
      case "draw": {
        dr.b = snapPt(p);
        dr.alt = e.altKey;
        dr.shift = e.shiftKey;
        schedule();
        break;
      }
      case "free":
        dr.pts.push({ p, pr: e.pointerType === "pen" ? e.pressure : 0, t: performance.now() });
        schedule();
        break;
      case "erase":
        eraseAt(p);
        break;
      case "pen": {
        const n = pv.current.pen[dr.idx];
        if (n) {
          n.ox = p[0] - n.x;
          n.oy = p[1] - n.y;
          n.ix = -n.ox;
          n.iy = -n.oy;
        }
        schedule();
        break;
      }
    }
  }
  // ------------------------------------------------------------------ pointer up
  function onUp(e: React.PointerEvent<HTMLCanvasElement>) {
    notePointer("up");
    const dr = drag.current;
    drag.current = null;
    pv.current.snapX = pv.current.snapY = undefined;
    const s = getState();
    if (!dr) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
    switch (dr.t) {
      case "guide": {
        const [sx, sy] = local(e);
        const out = dr.axis === "h" ? sy < RULER || sy > dims.current.h : sx < RULER || sx > dims.current.w;
        if (out) A.removeGuide(dr.id);
        endGesture("Guide");
        break;
      }
      case "move":
        endGesture("Move");
        if (!dr.moved && !e.shiftKey && s.selIds.length > 1) A.selectIds([dr.hit]);
        break;
      case "scale":
        endGesture("Scale");
        break;
      case "grad":
        endGesture(dr.mode === "move" ? "Gradient Position" : "Gradient Scale");
        break;
      case "warp":
        endGesture("Warp");
        break;
      case "skin":
        endGesture("Paint Weights");
        break;
      case "rotate":
        endGesture("Rotate");
        break;
      case "node":
        endGesture("Edit Node");
        break;
      case "tpath":
        endGesture("Edit Motion Path");
        break;
      case "erase":
        endGesture("Erase");
        break;
      case "marquee": {
        const r: Rect = {
          x: Math.min(dr.a[0], dr.b[0]), y: Math.min(dr.a[1], dr.b[1]),
          w: Math.abs(dr.a[0] - dr.b[0]), h: Math.abs(dr.a[1] - dr.b[1]),
        };
        if (dr.only) {
          // Bitmap Selection tool: clicking selects one bitmap, dragging marquees bitmaps only.
          if (r.w * s.view.zoom < 3 && r.h * s.view.zoom < 3) break;
          const bitmaps = resolvedAll(s)
            .filter((pl) => pl.layer.visible && !pl.layer.locked && pl.obj.kind === "bitmap" && rectsIntersect(worldAABB(pl.obj, s.doc), r))
            .map((pl) => pl.obj.id);
          if (bitmaps.length) A.selectIds(bitmaps, dr.add);
          break;
        }
        if (r.w * s.view.zoom < 3 && r.h * s.view.zoom < 3) break;
        const ids = resolvedAll(s)
          .filter((pl) => pl.layer.visible && !pl.layer.locked && rectsIntersect(worldAABB(pl.obj, s.doc), r))
          .map((pl) => pl.obj.id);
        A.selectIds(ids, dr.add);
        break;
      }
      case "lasso": {
        if (dr.pts.length > 3) {
          // Alt selects only objects fully inside the loop.
          A.selectInPoly(dr.pts, e.altKey ? "contain" : "touch", e.shiftKey);
        }
        break;
      }
      case "draw": {
        const o = shapeFromDrag(dr, s);
        if (o) {
          A.addObjects([o], "Draw " + dr.tool);
          A.mergeDrawn([o.id]);
        }
        break;
      }
      case "free": {
        commitFree(dr.pts, s);
        break;
      }
      case "pen":
        break;
    }
    schedule();
  }
  function commitFree(raw: { p: Pt; pr: number; t: number }[], s: S) {
    const z = s.view.zoom;
    if (s.tool === "brush") {
      const to = s.toolOpts;
      const poly = brushOutline(raw, {
        size: to.brushSize,
        fluid: to.brushMode === "fluid",
        taper: to.brushTaper,
        pressure: to.brushPressure,
        smoothing: to.brushSmoothing,
        spacing: to.brushSpacing,
        zoom: z,
      });
      const simp = simplify(poly, 0.25 / z);
      const nodes = smoothNodes(simp, true, 0.6);
      const r = recenter(nodes, true);
      const obj = mkPath(r.x, r.y, r.nodes, true, { fill: s.fill ?? "#ffffff", stroke: null, sw: 0 });
      A.addObjects([obj], "Brush");
      A.mergeDrawn([obj.id]);
      return;
    }
    const pts = raw.map((r) => r.p);
    if (pts.length < 2) return;
    const mode = s.toolOpts.smooth;
    const eps = (mode === "straighten" ? 6 : mode === "smooth" ? 1.6 : 0.6) / z;
    const simp = simplify(pts, eps);
    const closed = pts.length > 8 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 8 / z;
    const nodes = mode === "straighten" ? simp.map((q) => node(q[0], q[1])) : smoothNodes(simp, false, 0.8);
    const r = recenter(nodes, closed);
    const drawn = mkPath(r.x, r.y, r.nodes, closed, { fill: null, stroke: s.stroke ?? (typeof s.fill === "string" ? s.fill : "#ffffff"), sw: s.sw });
    A.addObjects([drawn], "Pencil");
    A.mergeDrawn([drawn.id]);
  }
  function onDouble(e: React.MouseEvent<HTMLCanvasElement>) {
    const s = getState();
    const [sx, sy] = local(e);
    if (s.show.rulers && (sx < RULER || sy < RULER)) return;
    const p = toCtx(sx, sy, s);
    if (s.tool === "pen" && pv.current.pen.length) {
      pv.current.pen.pop(); // the second click of the double-click added a duplicate node
      finalizePen(false);
      return;
    }
    if (["select", "transform", "subselect"].includes(s.tool)) {
      const hit = pick(p, 4, s);
      if (hit?.obj.kind === "symbol") A.enterSymbol(hit.obj.symbolId);
      else if (hit?.obj.kind === "text") {
        A.selectIds([hit.obj.id]);
        beginGesture();
        set({ editingText: hit.obj.id });
      } else if (!hit && s.editStack.length) A.exitTo(s.editStack.length - 1);
      else if (hit && s.tool === "subselect" && hit.obj.kind === "path") {
        // toggle smooth/corner on double-clicked node
        const M = objMatrix(hit.obj);
        const inv = invert(M);
        if (!inv) return;
        const lp = apply(inv, p[0], p[1]);
        const idx = hit.obj.nodes.findIndex((n) => Math.hypot(n.x - lp[0], n.y - lp[1]) * s.view.zoom < 8);
        if (idx >= 0) {
          A.editObjects("Toggle Node", [hit.obj.id], (ob) => {
            if (ob.kind !== "path") return;
            const n = ob.nodes[idx];
            if (n.ix || n.iy || n.ox || n.oy) n.ix = n.iy = n.ox = n.oy = 0;
            else {
              const a = ob.nodes[(idx - 1 + ob.nodes.length) % ob.nodes.length];
              const b = ob.nodes[(idx + 1) % ob.nodes.length];
              n.ox = (b.x - a.x) / 6;
              n.oy = (b.y - a.y) / 6;
              n.ix = -n.ox;
              n.iy = -n.oy;
            }
          });
        }
      }
    }
  }
  function onContext(e: React.MouseEvent) {
    e.preventDefault();
    const s = getState();
    const [sx, sy] = local(e);
    const p = toCtx(sx, sy, s);
    const hit = pick(p, 4, s);
    if (hit && !s.selIds.includes(hit.obj.id)) A.selectIds([hit.obj.id]);
    const has = (hit ? 1 : s.selIds.length) > 0;
    const shapeSel = resolvedAll(s).filter((pl) => s.selIds.includes(pl.obj.id) && isShapeObj(pl.obj)).length >= 2;
    const sym = hit?.obj.kind === "symbol" ? hit.obj : null;
    openContextMenu(e.clientX, e.clientY, [
      ...(sym ? [{ label: "Edit Symbol", onClick: () => A.enterSymbol(sym.symbolId) }, { sep: true }] : []),
      { label: "Cut", shortcut: "Ctrl+X", disabled: !has, onClick: A.cutSelected },
      { label: "Copy", shortcut: "Ctrl+C", disabled: !has, onClick: A.copySelected },
      { label: "Paste", shortcut: "Ctrl+V", disabled: !s.clipObjs.length, onClick: () => A.pasteObjs(false) },
      { label: "Paste in Place", shortcut: "Ctrl+Shift+V", disabled: !s.clipObjs.length, onClick: () => A.pasteObjs(true) },
      { label: "Duplicate", shortcut: "Ctrl+D", disabled: !has, onClick: A.duplicateSelected },
      { label: "Delete", shortcut: "Del", disabled: !has, danger: true, onClick: A.deleteSelected },
      { sep: true },
      { label: "Convert to Symbol…", shortcut: "F8", disabled: !has, onClick: () => set({ modal: "convert" }) },
      { label: "Break Apart", shortcut: "Ctrl+B", disabled: !has, onClick: A.breakApart },
      { sep: true },
      { label: "Combine: Union", shortcut: "Ctrl+Alt+U", disabled: !shapeSel, onClick: () => A.combineShapes("union") },
      { label: "Combine: Subtract", disabled: !shapeSel, onClick: () => A.combineShapes("subtract") },
      { label: "Combine: Intersect", disabled: !shapeSel, onClick: () => A.combineShapes("intersect") },
      { label: "Combine: Exclude Overlap", disabled: !shapeSel, onClick: () => A.combineShapes("exclude") },
      { label: "Convert Lines to Fills", disabled: !has, onClick: A.strokeToFill },
      { sep: true },
      { label: "Bring to Front", disabled: !has, onClick: () => A.arrange("front") },
      { label: "Bring Forward", disabled: !has, onClick: () => A.arrange("forward") },
      { label: "Send Backward", disabled: !has, onClick: () => A.arrange("backward") },
      { label: "Send to Back", disabled: !has, onClick: () => A.arrange("back") },
      { sep: true },
      { label: "Flip Horizontal", disabled: !has, onClick: () => A.flip("h") },
      { label: "Flip Vertical", disabled: !has, onClick: () => A.flip("v") },
    ]);
  }
  // ------------------------------------------------------------------ text editor overlay
  const editObj = editingText ? resolvedAll(getState()).find((p) => p.obj.id === editingText)?.obj : null;
  const cursor =
    tool === "hand" ? "grab" : tool === "text" ? "text" : tool === "zoom" ? "zoom-in" : tool === "select" || tool === "transform" || tool === "subselect" ? "default" : "crosshair";
  const st = getState();
  let textBox: React.CSSProperties | null = null;
  if (editObj && editObj.kind === "text") {
    const m = measureText(editObj);
    const tl = toScreen(apply(objMatrix(editObj), -m.w / 2, -m.h / 2), st);
    textBox = {
      left: tl[0] - 4,
      top: tl[1] - 2,
      minWidth: Math.max(60, m.w * st.view.zoom + 12),
      width: Math.max(60, m.w * st.view.zoom + 24),
      height: m.h * st.view.zoom + 8,
      font: fontString({ ...editObj, size: editObj.size * st.view.zoom }),
      lineHeight: `${editObj.size * editObj.lh * st.view.zoom}px`,
      letterSpacing: editObj.ls * st.view.zoom,
      color: rgbaCss(editObj.color),
      textAlign: editObj.align,
      transform: `rotate(${editObj.rot}deg)`,
      transformOrigin: "center",
    };
  }
  const closeText = () => {
    const s = getState();
    const id = s.editingText;
    if (!id) return;
    const o = resolvedAll(s).find((p) => p.obj.id === id)?.obj;
    set({ editingText: null });
    if (o && o.kind === "text" && !o.text.trim()) {
      A.selectIds([id]);
      A.deleteSelected();
    }
    endGesture("Edit Text");
  };
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-ink-900">
      <StageBar />
      <div
        ref={wrap}
        className="relative min-h-0 flex-1 overflow-hidden"
        onDragOver={(e) => e.dataTransfer.types.includes("application/x-ani-lib") && e.preventDefault()}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData("application/x-ani-lib");
          if (!raw) return;
          e.preventDefault();
          e.stopPropagation();
          const s = getState();
          const r = wrap.current!.getBoundingClientRect();
          const p = toCtx(e.clientX - r.left, e.clientY - r.top, s);
          const [kind, id] = raw.split(":");
          if (kind === "sym") A.addInstance(id, p[0], p[1]);
          else if (kind === "img") A.addBitmap(id);
          else if (kind === "snd") A.addAudioToTimeline(id);
        }}
      >
        <canvas
          ref={cvs}
          className="absolute inset-0 touch-none"
          style={{ cursor }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => {
            pv.current.mouse = null;
            schedule();
          }}
          onDoubleClick={onDouble}
          onContextMenu={onContext}
        />
        {textBox && editObj && editObj.kind === "text" && (
          <textarea
            autoFocus
            spellCheck={false}
            value={editObj.text}
            onFocus={(e) => e.target.select()}
            onChange={(e) => A.editObjects("Edit Text", [editObj.id], (o) => {
              if (o.kind === "text") o.text = e.target.value;
            })}
            onBlur={closeText}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
            }}
            className="absolute resize-none overflow-hidden rounded-sm bg-transparent p-0 outline-dashed outline-1 outline-accent"
            style={{ ...textBox, padding: "2px 4px" }}
          />
        )}
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-[10px] text-ink-200 backdrop-blur">
          {toolHint(tool)}
        </div>
      </div>
      <div className="flex h-6 shrink-0 items-center gap-3 border-t border-ink-700 bg-ink-850 px-3 text-[10px] text-ink-400">
        <span>
          Pointer: <span ref={coord} className="font-mono text-ink-200">—</span>
        </span>
        <span className="font-mono">
          {doc.w}×{doc.h}px · {doc.fps} fps
        </span>
        <span className="ml-auto">Space+drag pans · Ctrl+wheel zooms · {Math.round(zoom * 100)}%</span>
      </div>
    </div>
  );
}
function toolHint(t: string) {
  const h: Record<string, string> = {
    select: "Click to select · drag to move · Alt-drag duplicates · double-click a symbol to edit it",
    subselect: "Drag anchors and handles · double-click a node to toggle smooth/corner · Alt+click a segment to add an anchor",
    transform: "Drag handles to scale · drag outside a corner to rotate (Shift snaps 15°)",
    lasso: "Draw a loop around objects to select them",
    polylasso: "Click to add corners · click the first point or double-click to close · Esc cancels",
    pivot: "Click to move the selection's pivot to that point (rotate/scale around it)",
    bitmapselect: "Click a bitmap to select it · drag a box to select every bitmap inside",
    pen: "Click for corners · drag for curves · click first node to close · Enter to finish",
    pencil: "Drag to draw freehand lines",
    brush: "Drag to paint · pressure or speed shapes the stroke in Fluid mode",
    line: "Drag to draw a line (Shift snaps to 45°)",
    rect: "Drag to draw (Shift = square · Alt = from center)",
    oval: "Drag to draw (Shift = circle · Alt = from center)",
    star: "Drag to draw a polygon or star — set sides in Properties",
    text: "Click to add text · click existing text to edit",
    bucket: "Click an enclosed area to fill it — gaps up to the set size are bridged (Properties)",
    ink: "Click an object to apply the current stroke",
    eyedropper: "Click an object to sample its colors",
    eraser: "Drag over objects to erase them (mode in Properties)",
    hand: "Drag to pan the canvas",
    zoom: "Click to zoom in · Alt-click to zoom out",
  };
  return h[t] ?? "";
}
function StageBar() {
  const stack = useStore((s) => s.editStack);
  const syms = useStore((s) => s.doc.symbols);
  const show = useStore((s) => s.show);
  const zoom = useStore((s) => s.view.zoom);
  const togg = (k: keyof typeof show) => set((s) => ({ show: { ...s.show, [k]: !s.show[k] } }));
  return (
    <div className="flex h-8 shrink-0 items-center gap-1 border-b border-ink-700 bg-ink-850 px-2">
      <button className={cx("rounded px-2 py-0.5 text-[11px] font-medium", stack.length ? "text-ink-300 hover:bg-ink-700" : "bg-ink-700 text-white")} onClick={() => A.exitTo(0)}>
        Scene 1
      </button>
      {stack.map((id, i) => (
        <span key={id + i} className="flex items-center gap-1">
          <ChevronRight size={12} className="text-ink-500" />
          <button className={cx("rounded px-2 py-0.5 text-[11px] font-medium", i === stack.length - 1 ? "bg-accent/80 text-white" : "text-ink-300 hover:bg-ink-700")} onClick={() => A.exitTo(i + 1)}>
            {syms[id]?.name ?? "?"}
          </button>
        </span>
      ))}
      <div className="ml-auto flex items-center gap-0.5">
        <IconBtn title="Rulers (Ctrl+Shift+R)" active={show.rulers} onClick={() => togg("rulers")}><Ruler size={14} /></IconBtn>
        <IconBtn title="Grid (Ctrl+')" active={show.grid} onClick={() => togg("grid")}><Grid3x3 size={14} /></IconBtn>
        <IconBtn title="Snap to objects, guides & grid" active={show.snapObjects} onClick={() => togg("snapObjects")}><Magnet size={14} /></IconBtn>
        <span className="mx-1 h-4 w-px bg-ink-700" />
        <IconBtn title="Zoom out" onClick={() => A.zoomBy(0.8)}><ZoomOut size={14} /></IconBtn>
        <button className="w-12 rounded text-center text-[11px] text-ink-200 hover:bg-ink-700" title="Zoom to 100%" onClick={() => A.setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <IconBtn title="Zoom in" onClick={() => A.zoomBy(1.25)}><ZoomIn size={14} /></IconBtn>
        <IconBtn title="Fit stage (Ctrl+0)" onClick={A.fitView}><Maximize size={14} /></IconBtn>
      </div>
    </div>
  );
}