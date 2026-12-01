import type {
  AudioClip, Doc, Fill, Keyframe, Layer, LayerType, Obj, PathNode, PathObj, ShapeObj, StrokeStyle, SymbolType, Tween,
} from "./model/types";
import {
  mkBitmap, mkKeyframe, mkLayer, mkSymbol, mkSymbolInstance, mkTween, mkText, mkPath, uid,
} from "./model/factory";
import {
  activeLayer, beginGesture, ctxLayers, curLayers, endGesture, getState, mutate, mutateLayers, resolvedAll, selectedObjs,
  selectedPlaced, set, toast, undo, redo, type ToolId,
} from "./store";
import {
  apply, boundsOfObjs, decompose, invert, localBounds, measureText, mul, objMatrix, pointInPoly, rectsIntersect, shapeToNodes,
  worldAABB, worldCorners, type Pt, type Rect,
} from "./engine/geometry";
import { joinPaths, optimizePath, simplifyPath, smoothHandles, splitPathAt, spiralNodes, straightenPath } from "./engine/paths";
import {
  clearKeyframe, createTween, cutRange, editableKeyframe, insertFrames, insertKeyframe, keyAt,
  nextAdjacent, removeFrames, resolveLayer, sortKeys, timelineLength,
} from "./engine/timeline";
import { registerImage, registerSound, getSound } from "./engine/assets";
import { renderFrameToCanvas } from "./engine/render";
import { bucketRings } from "./engine/fill";
import {
  booleanRings, expandFill, expandStroke, nodesToRing, ringsToNodes, unionRings, type Ring,
} from "./engine/boolean";
import { worldToBoneSpace } from "./engine/rig";
import { diagLog, noteGesture, noteTool } from "./diagnostics";

export { beginGesture, endGesture, undo, redo };
const clone = <T,>(v: T): T => structuredClone(v);

export const stageSize = { w: 800, h: 500 };

// ------------------------------------------------------------------ tools & styling
export function setTool(tool: ToolId) {
  noteTool(tool);
  diagLog.info("tool", tool);
  set({ tool, editingText: null });
}

/**
 * A refused edit. Every silent no-op that a user can trigger goes through here, so the
 * Diagnostics panel can explain "the tool did nothing" instead of leaving it a mystery.
 */
function reject(msg: string) {
  diagLog.warn("edit", msg);
  toast(msg);
}

function isShape(o: Obj): o is ShapeObj {
  return o.kind === "rect" || o.kind === "oval" || o.kind === "star" || o.kind === "path";
}

export function freshObj(o: Obj): Obj {
  const c = clone(o);
  c.id = uid();
  return c;
}

export function stageRect(): Rect {
  const s = getState();
  return s.editStack.length ? { x: -s.doc.w / 2, y: -s.doc.h / 2, w: s.doc.w, h: s.doc.h } : { x: 0, y: 0, w: s.doc.w, h: s.doc.h };
}

// ------------------------------------------------------------------ selection
function syncStyles() {
  const objs = selectedObjs();
  if (objs.length !== 1) return;
  const o = objs[0];
  if (isShape(o)) set({ fill: o.fill, stroke: o.stroke, sw: o.sw });
  else if (o.kind === "text") set({ fill: o.color });
}
export function selectIds(ids: string[], add = false) {
  const s = getState();
  const next = add ? Array.from(new Set([...s.selIds, ...ids])) : ids;
  const patch: Partial<typeof s> = { selIds: next, editingText: null };
  const first = resolvedAll(s).find((p) => next.includes(p.obj.id));
  if (first && first.layer.id !== s.activeLayerId) patch.activeLayerId = first.layer.id;
  set(patch);
  syncStyles();
}
export function toggleSelect(id: string) {
  const s = getState();
  selectIds(s.selIds.includes(id) ? s.selIds.filter((x) => x !== id) : [...s.selIds, id]);
}
/** Selection filters (Edit ▸ Select …). */
export type SelKind = "all" | "shape" | "path" | "text" | "bitmap" | "symbol";

function kindMatches(o: Obj, kind: SelKind): boolean {
  if (kind === "all") return true;
  if (kind === "shape") return isShape(o);
  if (kind === "path") return o.kind === "path";
  return o.kind === kind;
}

export function selectByKind(kind: SelKind, scope: "document" | "layer" = "document", add = false) {
  const s = getState();
  const ids = resolvedAll(s)
    .filter((pl) => pl.layer.visible && !pl.layer.locked)
    .filter((pl) => scope === "document" || pl.layer.id === s.activeLayerId)
    .filter((pl) => kindMatches(pl.obj, kind))
    .map((pl) => pl.obj.id);
  if (!ids.length) return toast("Nothing matches that filter");
  selectIds(ids, add);
}

export function selectAllOnActiveLayer(add = false) {
  const s = getState();
  const ids = resolvedAll(s)
    .filter((pl) => pl.layer.id === s.activeLayerId && pl.layer.visible && !pl.layer.locked)
    .map((pl) => pl.obj.id);
  if (!ids.length) return toast("The active layer has no objects");
  selectIds(ids, add);
}

export function invertSelection() {
  const s = getState();
  const all = resolvedAll(s)
    .filter((pl) => pl.layer.visible && !pl.layer.locked)
    .map((pl) => pl.obj.id);
  const cur = new Set(s.selIds);
  selectIds(all.filter((id) => !cur.has(id)));
}

/** Select every object that a polygon (lasso) or rectangle touches. */
/** Move the transform pivot of the selection to a stage point (Pivot tool). */
export function setPivotAt(p: Pt) {
  const s = getState();
  const placed = selectedPlaced(s);
  if (!placed.length) {
    toast("Select an object first, then click to place its pivot");
    return;
  }
  updateSelected("Set Pivot", (o) => {
    const inv = invert(objMatrix(o));
    if (!inv) return;
    const [lx, ly] = apply(inv, p[0], p[1]);
    o.pivotX = lx;
    o.pivotY = ly;
  });
}

// ------------------------------------------------------------ paint bucket (raster + gap closing)
/**
 * Flood-fill the enclosed area under the pointer and insert the result as a
 * vector path filled with the current fill. Gaps up to `gap` px are bridged by
 * thickening the surrounding artwork before the fill, which is what makes the
 * bucket behave like a real paint bucket rather than an "object recolour" click.
 */
export function bucketFillAt(stage: Pt, opts: { tolerance: number; gap: number; expand: number }) {
  const s = getState();
  const c = renderFrameToCanvas(s.doc, s.frame, 1, { transparent: true, clock: s.frame });
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  const w = c.width;
  const h = c.height;
  const px = Math.round(w / 2 + stage[0]);
  const py = Math.round(h / 2 + stage[1]);
  if (px < 0 || py < 0 || px >= w || py >= h) return false;
  const data = ctx.getImageData(0, 0, w, h).data;
  const { rings, filled, leaked } = bucketRings(data, w, h, [px, py], {
    tolerance: opts.tolerance, gap: opts.gap, expand: opts.expand,
  });
  if (!rings.length || leaked) {
    toast(leaked ? "That area is open — raise the gap size or close the shape" : "Nothing enclosed to fill there");
    return false;
  }
  void filled;
  // Canvas pixels -> stage coordinates, then a path in the current layer.
  const stageRings = rings.map((r) => r.map(([x, y]) => [x - w / 2, y - h / 2] as Pt));
  const path = pathFromRings(stageRings, { fill: s.fill, stroke: null, sw: 0 });
  if (!path) return false;
  addObjects([path], "Paint Bucket");
  selectIds([path.id]);
  return true;
}

export function selectInPoly(poly: Pt[], mode: "touch" | "contain" = "touch", add = false) {
  const s = getState();
  const inPoly = (p: Pt) => pointInPoly(p, poly);
  const ids = resolvedAll(s)
    .filter((pl) => {
      if (!pl.layer.visible || pl.layer.locked) return false;
      const corners = worldCorners(pl.obj, s.doc);
      if (mode === "contain") return corners.every(inPoly);
      if (corners.some(inPoly)) return true;
      const b = worldAABB(pl.obj, s.doc);
      return inPoly([b.x + b.w / 2, b.y + b.h / 2]);
    })
    .map((pl) => pl.obj.id);
  selectIds(ids, add);
}

export function selectAll() {
  const s = getState();
  selectIds(resolvedAll(s).filter((p) => p.layer.visible && !p.layer.locked).map((p) => p.obj.id));
}
export function deselect() {
  set({ selIds: [], editingText: null });
}

// ------------------------------------------------------------------ object editing
export function editObjects(label: string, ids: string[], fn: (o: Obj) => void) {
  if (!ids.length) return;
  const st = getState();
  const f = st.frame;
  const rig = st.doc.rig;
  mutateLayers(label, (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const res = resolveLayer(l, f);
      if (!res || !res.objs.some((o) => ids.includes(o.id))) continue;
      const kf = editableKeyframe(l, f);
      for (const o of kf.objs) {
        if (!ids.includes(o.id)) continue;
        fn(o);
        // Bone-bound objects are authored in bone space; the edit callbacks work
        // with the bound (world) values shown on stage, so convert back here.
        if (o.boneId && rig) {
          const w = worldToBoneSpace(o, rig, f);
          o.x = w.x;
          o.y = w.y;
          o.rot = w.rot;
        }
      }
    }
  });
}
export function updateSelected(label: string, fn: (o: Obj) => void) {
  editObjects(label, getState().selIds, fn);
}

export function addObjects(objs: Obj[], label = "Add") {
  const s = getState();
  const l = activeLayer(s);
  if (!l || l.type === "audio") return reject("Select a regular layer first");
  if (l.locked) return reject(`Layer “${l.name}” is locked — unlock it to draw`);
  if (!l.visible) return reject(`Layer “${l.name}” is hidden — show it to draw`);
  mutateLayers(label, (layers) => {
    const L = layers.find((x) => x.id === l.id)!;
    const kf = editableKeyframe(L, s.frame);
    kf.objs.push(...objs);
  });
  set({ selIds: objs.map((o) => o.id) });
  noteGesture(label);
  diagLog.info("edit", `${label}: ${objs.length} object(s) added to “${l.name}” at frame ${s.frame + 1}`);
}

export function deleteSelected() {
  const s = getState();
  if (!s.selIds.length) return;
  const ids = s.selIds;
  const f = s.frame;
  mutateLayers("Delete", (layers) => {
    for (const l of layers) {
      const res = resolveLayer(l, f);
      if (!res || !res.objs.some((o) => ids.includes(o.id))) continue;
      const kf = editableKeyframe(l, f);
      kf.objs = kf.objs.filter((o) => !ids.includes(o.id));
    }
  });
  set({ selIds: [] });
}

export function copySelected() {
  const objs = selectedObjs();
  if (!objs.length) return;
  set({ clipObjs: clone(objs) });
  toast(`Copied ${objs.length} object${objs.length > 1 ? "s" : ""}`);
}
export function cutSelected() {
  copySelected();
  deleteSelected();
}
export function pasteObjs(inPlace = false) {
  const s = getState();
  if (!s.clipObjs.length) return;
  const off = inPlace ? 0 : 14;
  const objs = s.clipObjs.map((o) => {
    const c = freshObj(o);
    c.x += off;
    c.y += off;
    return c;
  });
  addObjects(objs, "Paste");
}
export function duplicateSelected() {
  const objs = selectedObjs().map((o) => {
    const c = freshObj(o);
    c.x += 14;
    c.y += 14;
    return c;
  });
  if (objs.length) addObjects(objs, "Duplicate");
}

export function nudge(dx: number, dy: number) {
  updateSelected("Nudge", (o) => {
    o.x += dx;
    o.y += dy;
  });
}

export function arrange(dir: "front" | "back" | "forward" | "backward") {
  const s = getState();
  const ids = new Set(s.selIds);
  if (!ids.size) return;
  mutateLayers("Arrange", (layers) => {
    for (const l of layers) {
      const res = resolveLayer(l, s.frame);
      if (!res || !res.objs.some((o) => ids.has(o.id))) continue;
      const kf = editableKeyframe(l, s.frame);
      const sel = kf.objs.filter((o) => ids.has(o.id));
      const rest = kf.objs.filter((o) => !ids.has(o.id));
      if (dir === "front") kf.objs = [...rest, ...sel];
      else if (dir === "back") kf.objs = [...sel, ...rest];
      else if (dir === "forward") {
        const a = kf.objs;
        for (let i = a.length - 2; i >= 0; i--) if (ids.has(a[i].id) && !ids.has(a[i + 1].id)) [a[i], a[i + 1]] = [a[i + 1], a[i]];
      } else {
        const a = kf.objs;
        for (let i = 1; i < a.length; i++) if (ids.has(a[i].id) && !ids.has(a[i - 1].id)) [a[i], a[i - 1]] = [a[i - 1], a[i]];
      }
    }
  });
}

export function alignObjs(mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom", toStage: boolean) {
  const s = getState();
  const objs = selectedObjs(s);
  if (!objs.length) return;
  const ref = toStage || objs.length === 1 ? (toStage ? stageRect() : boundsOfObjs(objs, s.doc)!) : boundsOfObjs(objs, s.doc)!;
  const d: Record<string, [number, number]> = {};
  for (const o of objs) {
    const b = worldAABB(o, s.doc);
    let dx = 0;
    let dy = 0;
    if (mode === "left") dx = ref.x - b.x;
    if (mode === "right") dx = ref.x + ref.w - (b.x + b.w);
    if (mode === "hcenter") dx = ref.x + ref.w / 2 - (b.x + b.w / 2);
    if (mode === "top") dy = ref.y - b.y;
    if (mode === "bottom") dy = ref.y + ref.h - (b.y + b.h);
    if (mode === "vcenter") dy = ref.y + ref.h / 2 - (b.y + b.h / 2);
    d[o.id] = [dx, dy];
  }
  updateSelected("Align", (o) => {
    o.x += d[o.id]?.[0] ?? 0;
    o.y += d[o.id]?.[1] ?? 0;
  });
}
export function distribute(axis: "h" | "v") {
  const s = getState();
  const objs = selectedObjs(s);
  if (objs.length < 3) return toast("Select 3 or more objects to distribute");
  const items = objs.map((o) => {
    const b = worldAABB(o, s.doc);
    return { id: o.id, c: axis === "h" ? b.x + b.w / 2 : b.y + b.h / 2 };
  }).sort((a, b) => a.c - b.c);
  const first = items[0].c;
  const last = items[items.length - 1].c;
  const d: Record<string, number> = {};
  items.forEach((it, i) => (d[it.id] = first + ((last - first) * i) / (items.length - 1) - it.c));
  updateSelected("Distribute", (o) => {
    if (axis === "h") o.x += d[o.id] ?? 0;
    else o.y += d[o.id] ?? 0;
  });
}
export function flip(axis: "h" | "v") {
  updateSelected("Flip", (o) => {
    if (axis === "h") o.sx = -o.sx;
    else o.sy = -o.sy;
  });
}

// style application
/** Remember a colour in the recent list (newest first, max 12). */
export function pushRecentColor(c: string) {
  if (!c) return;
  const list = [c, ...getState().recentColors.filter((x) => x !== c)].slice(0, 12);
  set({ recentColors: list });
  try { localStorage.setItem("anistudio:recent", JSON.stringify(list)); } catch { /* quota */ }
}

export function applyFill(fill: Fill) {
  set({ fill });
  if (typeof fill === "string") pushRecentColor(fill);
  updateSelected("Fill", (o) => {
    if (o.kind === "text") {
      if (typeof fill === "string") o.color = fill;
    } else if (isShape(o)) o.fill = fill;
  });
}
export function applyStroke(stroke: string | null) {
  set({ stroke });
  if (stroke) pushRecentColor(stroke);
  updateSelected("Stroke", (o) => {
    if (isShape(o)) o.stroke = stroke;
  });
}
export function setStrokeStyle(patch: Partial<StrokeStyle>, label = "Stroke Style") {
  updateSelected(label, (o) => {
    if (!isShape(o)) return;
    const cur: StrokeStyle = o.strokeStyle ?? {};
    const next: StrokeStyle = { ...cur, ...patch };
    // Drop keys at their neutral value so documents stay small and comparable.
    if (next.align === "center") delete next.align;
    if (next.taper === "none") delete next.taper;
    if (next.minWidth !== undefined && next.taper === undefined) delete next.minWidth;
    o.strokeStyle = next;
  });
}

export function applyStrokeWidth(sw: number) {
  set({ sw });
  updateSelected("Stroke width", (o) => {
    if (isShape(o)) o.sw = sw;
  });
}

// ------------------------------------------------------------------ break apart
export function breakApart() {
  const s = getState();
  const placed = selectedPlaced(s);
  if (!placed.length) return;
  const ids = new Set(s.selIds);
  const newSel: string[] = [];
  mutateLayers("Break Apart", (layers, d) => {
    for (const l of layers) {
      const res = resolveLayer(l, s.frame);
      if (!res || !res.objs.some((o) => ids.has(o.id))) continue;
      const kf = editableKeyframe(l, s.frame);
      const out: Obj[] = [];
      for (const o of kf.objs) {
        if (!ids.has(o.id)) {
          out.push(o);
          continue;
        }
        if (isShape(o)) {
          if (o.kind === "path") {
            out.push(o);
            continue;
          }
          const { nodes, closed } = shapeToNodes(o);
          const p = mkPath(o.x, o.y, clone(nodes), closed, { fill: o.fill, stroke: o.stroke, sw: o.sw, sx: o.sx, sy: o.sy, rot: o.rot, skx: o.skx, alpha: o.alpha });
          newSel.push(p.id);
          out.push(p);
        } else if (o.kind === "text") {
          if (o.text.includes("\n") || o.text.trim().length < 2) {
            out.push(o);
            continue;
          }
          const m = measureText(o);
          const M = objMatrix(o);
          let acc = -m.w / 2;
          for (const ch of o.text) {
            const cw = measureText({ ...o, text: ch }).w;
            if (ch.trim()) {
              const [wx, wy] = apply(M, acc + cw / 2, 0);
              const t = { ...clone(o), id: uid(), text: ch, x: wx, y: wy, align: "center" as const };
              out.push(t);
              newSel.push(t.id);
            }
            acc += cw;
          }
        } else if (o.kind === "symbol") {
          const sym = d.symbols[o.symbolId];
          if (!sym) {
            out.push(o);
            continue;
          }
          const M = objMatrix(o);
          for (const sl of [...sym.layers].reverse()) {
            if (sl.type === "guide" || sl.type === "audio") continue;
            const r = resolveLayer(sl, 0);
            if (!r) continue;
            for (const c of r.objs) {
              const nc = clone(c);
              nc.id = uid();
              Object.assign(nc, decompose(mul(M, objMatrix(c))));
              nc.alpha = c.alpha * o.alpha;
              out.push(nc);
              newSel.push(nc.id);
            }
          }
        } else out.push(o);
      }
      kf.objs = out;
    }
  });
  set({ selIds: newSel });
}

// ------------------------------------------------------------------ shape operations
export type CombineOp = "union" | "subtract" | "intersect" | "exclude";

const COMBINE_LABEL: Record<CombineOp, string> = {
  union: "Union", subtract: "Subtract", intersect: "Intersect", exclude: "Exclude",
};

/**
 * Local-space rings of a shape object: the outer outline first, then any
 * boolean holes. `closed` describes the outer outline only.
 */
function localRings(o: ShapeObj, steps = 12): { rings: Ring[]; closed: boolean } {
  const { nodes, closed } = shapeToNodes(o);
  const rings: Ring[] = [nodesToRing(nodes, steps)];
  if (o.kind === "path") {
    for (const h of o.holes ?? []) rings.push(nodesToRing(h, steps));
  }
  return { rings: rings.filter((r) => r.length >= 3), closed };
}

/** World-space rings of a shape, honouring its transform. */
function worldRings(o: ShapeObj, steps = 12): Ring[] {
  const M = objMatrix(o);
  return localRings(o, steps).rings.map((r) => r.map(([x, y]) => apply(M, x, y)));
}

function ringsBounds(rings: Ring[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) {
    for (const [x, y] of r) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Build a path object from rings. `recenter` puts the nodes around their own
 * bounding box and returns the object at that world position; otherwise the
 * rings are used as local coordinates so the caller can keep a transform.
 */
function pathFromRings(rings: Ring[], style: Partial<PathObj>, recenter = true): PathObj | null {
  const clean = rings.filter((r) => r.length >= 3);
  if (!clean.length) return null;
  const b = ringsBounds(clean);
  const cx = recenter ? b.x + b.w / 2 : 0;
  const cy = recenter ? b.y + b.h / 2 : 0;
  const sets = ringsToNodes(clean.map((r) => r.map(([x, y]) => [x - cx, y - cy] as Pt)));
  if (!sets.length) return null;
  const [first, ...holes] = sets;
  const p = mkPath(cx, cy, first, true, { fill: "#ffffff", stroke: null, sw: 0, ...style });
  if (holes.length) p.holes = holes;
  return p;
}

/** Keep an object's position/transform when swapping its geometry. */
function keepTransform(from: ShapeObj, to: PathObj) {
  to.x = from.x;
  to.y = from.y;
  to.sx = from.sx;
  to.sy = from.sy;
  to.rot = from.rot;
  to.skx = from.skx;
  to.sky = from.sky;
  to.pivotX = from.pivotX;
  to.pivotY = from.pivotY;
  to.alpha = from.alpha;
}

/** Replace `ids` with `next` inside the keyframe(s) that hold them. */
function replaceObjects(ids: Set<string>, next: Obj, targetLayerId: string) {
  const s = getState();
  const stack = s.editStack;
  void stack;
  mutateLayers("Combine", (layers) => {
    let insertAt = -1;
    let host: Layer | null = null;
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      const hit = kf.objs.some((o) => ids.has(o.id));
      if (!hit) continue;
      const topIdx = kf.objs.reduce((acc, o, i) => (ids.has(o.id) ? i : acc), -1);
      if (l.id === targetLayerId) {
        host = l;
        insertAt = topIdx;
      }
      kf.objs = kf.objs.filter((o) => !ids.has(o.id));
    }
    if (!host) return;
    const kf = editableKeyframe(host, s.frame);
    kf.objs.splice(insertAt < 0 ? kf.objs.length : Math.min(insertAt, kf.objs.length), 0, next);
  });
}

/**
 * Combine two or more selected shapes with a polygon boolean. The bottom-most
 * shape is the base for Subtract/Intersect; the result takes its fill from the
 * bottom object and its stroke from the top one (as Animate does).
 */
export function combineShapes(op: CombineOp) {
  const s = getState();
  const placed = resolvedAll(s).filter((pl) => s.selIds.includes(pl.obj.id));
  const shapes = placed.filter((pl): pl is typeof pl & { obj: ShapeObj } => isShape(pl.obj));
  if (shapes.length < 2) return toast("Select two or more shapes to combine");
  const order = [...shapes].reverse(); // resolvedAll is top-first
  const groups = order.map((pl) => worldRings(pl.obj));
  if (groups.some((g) => !g.length)) return toast("Those shapes could not be converted to outlines");

  let acc = groups[0];
  if (op === "union") {
    acc = unionRings(groups.flat());
  } else {
    for (let i = 1; i < groups.length; i++) acc = booleanRings(acc, groups[i], op);
  }
  if (!acc.length) return toast("The result is empty — try a different operation");

  const bottom = order[0].obj;
  const top = order[order.length - 1].obj;
  const next = pathFromRings(acc, { fill: bottom.fill, stroke: top.stroke, sw: top.sw, alpha: top.alpha });
  if (!next) return toast("The result is empty — try a different operation");

  const ids = new Set(order.map((pl) => pl.obj.id));
  const targetLayer = order[order.length - 1].layer.id;
  beginGesture();
  replaceObjects(ids, next, targetLayer);
  endGesture(COMBINE_LABEL[op]);
  set({ selIds: [next.id] });
  toast(`${COMBINE_LABEL[op]}: ${acc.length} outline${acc.length === 1 ? "" : "s"}`);
}

/** Merge Drawing mode: new shapes fuse with the shapes they overlap. */
export function isMergeDrawing(): boolean {
  return !!getState().doc.meta?.mergeDrawing;
}

export function setMergeDrawing(on: boolean) {
  mutate("Drawing Mode", (d) => {
    if (!d.meta) return;
    d.meta.mergeDrawing = on;
  });
  toast(on ? "Merge Drawing on — new shapes fuse with what they touch" : "Object Drawing on — new shapes stay separate");
}

/**
 * Fuse freshly drawn shapes with whatever they overlap on their layer. This is
 * a real union through the polygon boolean engine: the new shape's fill wins,
 * and both originals are replaced by the merged outline.
 */
export function mergeDrawn(ids: string[]) {
  if (!isMergeDrawing()) return;
  const pending = new Set(ids);
  for (let pass = 0; pass < 24 && pending.size; pass++) {
    const id = [...pending][0];
    pending.delete(id);
    const s = getState();
    const pl = resolvedAll(s).find((p) => p.obj.id === id);
    if (!pl || !isShape(pl.obj)) continue;
    const box = worldAABB(pl.obj, s.doc);
    const others = resolvedAll(s)
      .filter((p): p is typeof p & { obj: ShapeObj } => p.layer.id === pl.layer.id && p.obj.id !== id && isShape(p.obj))
      .filter((p) => rectsIntersect(worldAABB(p.obj, s.doc), box));
    if (!others.length) continue;
    const rings = unionRings([worldRings(pl.obj), ...others.map((p) => worldRings(p.obj))].flat());
    if (!rings.length) continue;
    const merged = pathFromRings(rings, { fill: pl.obj.fill, stroke: pl.obj.stroke, sw: pl.obj.sw, alpha: pl.obj.alpha });
    if (!merged) continue;
    beginGesture();
    replaceObjects(new Set([pl.obj.id, ...others.map((p) => p.obj.id)]), merged, pl.layer.id);
    endGesture("Merge Drawing");
    pending.add(merged.id);
    set({ selIds: [merged.id] });
  }
}

/**
 * Convert the stroke of every selected shape into filled outlines (Animate's
 * Modify ▸ Shape ▸ Convert Lines to Fills). Curves are flattened, joins and caps
 * are round, and a holed shape yields one outline per boundary.
 */
export function strokeToFill() {
  const s = getState();
  const objs = selectedObjs(s).filter(isShape);
  const work = objs.filter((o) => o.stroke && o.sw > 0);
  if (!work.length) return toast("Select shapes that have a stroke first");
  const built: { ids: string[]; paths: PathObj[] }[] = [];
  for (const o of work) {
    const { rings, closed } = localRings(o, 8);
    if (!rings.length) continue;
    const bands: PathObj[] = [];
    rings.forEach((ring, i) => {
      const isOuter = i === 0;
      const outline = expandStroke(ring, o.sw, isOuter ? closed : true);
      const band = pathFromRings(outline, { fill: o.stroke, stroke: null, sw: 0, alpha: o.alpha }, false);
      if (!band) return;
      keepTransform(o, band);
      bands.push(band);
    });
    if (bands.length) built.push({ ids: [o.id], paths: bands });
  }
  if (!built.length) return toast("Nothing to convert");
  beginGesture();
  mutateLayers("Convert Stroke to Fill", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      const out: Obj[] = [];
      for (const o of kf.objs) {
        const hit = built.find((b) => b.ids.includes(o.id));
        if (!hit) {
          out.push(o);
          continue;
        }
        out.push(...hit.paths);
      }
      kf.objs = out;
    }
  });
  endGesture("Convert Stroke to Fill");
  const all = built.flatMap((b) => b.paths);
  set({ selIds: all.map((p) => p.id) });
  toast(`Converted ${built.length} stroke${built.length === 1 ? "" : "s"} to ${all.length} fill outline${all.length === 1 ? "" : "s"}`);
}

/** Grow (positive) or shrink (negative) selected fills by `amount` units. */
export function expandFillSelection(amount: number) {
  const s = getState();
  const objs = selectedObjs(s).filter(isShape);
  if (!objs.length) return toast("Select a fill to expand");
  const built: { id: string; path: PathObj }[] = [];
  for (const o of objs) {
    const rings = localRings(o, 10).rings;
    if (!rings.length) continue;
    const grown = expandFill(rings, amount);
    const path = pathFromRings(grown, { fill: o.fill, stroke: o.stroke, sw: o.sw, alpha: o.alpha }, false);
    if (!path) continue;
    keepTransform(o, path);
    built.push({ id: o.id, path });
  }
  if (!built.length) return toast("That expansion emptied the shape — try a smaller amount");
  beginGesture();
  mutateLayers(amount > 0 ? "Expand Fill" : "Contract Fill", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      const out: Obj[] = [];
      for (const o of kf.objs) {
        const hit = built.find((b) => b.id === o.id);
        out.push(hit ? hit.path : o);
      }
      kf.objs = out;
    }
  });
  endGesture(amount > 0 ? "Expand Fill" : "Contract Fill");
  set({ selIds: built.map((b) => b.path.id) });
}

// ------------------------------------------------------------------ symbols
export function convertToSymbol(name: string, type: SymbolType, reg: [number, number]) {
  const s = getState();
  const objs = selectedObjs(s);
  if (!objs.length) return toast("Select something to convert first");
  const B = boundsOfObjs(objs, s.doc)!;
  const rx = B.x + B.w * reg[0];
  const ry = B.y + B.h * reg[1];
  const children = objs.map((o) => {
    const c = clone(o);
    c.x -= rx;
    c.y -= ry;
    return c;
  });
  const sym = mkSymbol(name, type);
  sym.layers[0].keys[0].objs = children;
  const inst = mkSymbolInstance(rx, ry, sym.id);
  const ids = new Set(s.selIds);
  const targetLayer = resolvedAll(s).find((p) => ids.has(p.obj.id))?.layer.id ?? s.activeLayerId;
  mutateLayers("Convert to Symbol", (layers, d) => {
    d.symbols[sym.id] = sym;
    for (const l of layers) {
      const res = resolveLayer(l, s.frame);
      if (!res || !res.objs.some((o) => ids.has(o.id))) continue;
      const kf = editableKeyframe(l, s.frame);
      kf.objs = kf.objs.filter((o) => !ids.has(o.id));
    }
    const L = layers.find((l) => l.id === targetLayer) ?? layers[0];
    editableKeyframe(L, s.frame).objs.push(inst);
  });
  set({ selIds: [inst.id], libSel: sym.id, modal: null });
  toast(`Created symbol "${name}"`);
}

export function enterSymbol(id: string) {
  const s = getState();
  const sym = s.doc.symbols[id];
  if (!sym) return;
  set({
    editStack: [...s.editStack, id],
    editFrames: [...s.editFrames, s.frame],
    frame: 0,
    selIds: [],
    selFrames: null,
    activeLayerId: sym.layers[0].id,
    playing: false,
    fitTick: s.fitTick + 1,
  });
}
export function exitTo(level: number) {
  const s = getState();
  if (level >= s.editStack.length) return;
  const stack = s.editStack.slice(0, level);
  const frame = s.editFrames[level] ?? 0;
  const layers = stack.length ? s.doc.symbols[stack[stack.length - 1]]?.layers : s.doc.layers;
  set({
    editStack: stack,
    editFrames: s.editFrames.slice(0, level),
    frame,
    selIds: [],
    selFrames: null,
    activeLayerId: layers?.[0]?.id ?? "",
    playing: false,
    fitTick: s.fitTick + 1,
  });
}
export function newSymbol(name: string, type: SymbolType) {
  const sym = mkSymbol(name, type);
  mutate("New Symbol", (d) => {
    d.symbols[sym.id] = sym;
  });
  set({ libSel: sym.id, modal: null });
  enterSymbol(sym.id);
}
export function addInstance(symbolId: string, x?: number, y?: number) {
  const sr = stageRect();
  const inst = mkSymbolInstance(x ?? sr.x + sr.w / 2, y ?? sr.y + sr.h / 2, symbolId);
  addObjects([inst], "Add Instance");
}
function removeSymbolRefs(layers: Layer[], id: string) {
  for (const l of layers) for (const k of l.keys) k.objs = k.objs.filter((o) => !(o.kind === "symbol" && o.symbolId === id));
}
export function symbolUsage(id: string): number {
  const d = getState().doc;
  let n = 0;
  const scan = (layers: Layer[]) => {
    for (const l of layers) for (const k of l.keys) for (const o of k.objs) if (o.kind === "symbol" && o.symbolId === id) n++;
  };
  scan(d.layers);
  for (const sid of Object.keys(d.symbols)) if (sid !== id) scan(d.symbols[sid].layers);
  return n;
}
export function deleteSymbol(id: string) {
  const s = getState();
  if (s.editStack.includes(id)) exitTo(0);
  mutate("Delete Symbol", (d) => {
    delete d.symbols[id];
    removeSymbolRefs(d.layers, id);
    for (const k of Object.keys(d.symbols)) removeSymbolRefs(d.symbols[k].layers, id);
  });
  set({ libSel: null, selIds: [] });
}
export function renameSymbol(id: string, name: string) {
  if (!name.trim()) return;
  mutate("Rename Symbol", (d) => {
    if (d.symbols[id]) d.symbols[id].name = name.trim();
  });
}
export function setSymbolType(id: string, type: SymbolType) {
  mutate("Symbol Type", (d) => {
    if (d.symbols[id]) d.symbols[id].type = type;
  });
}
function freshLayer(l: Layer): Layer {
  const c = clone(l);
  c.id = uid("l");
  const map: Record<string, string> = {};
  for (const k of c.keys) {
    k.id = uid("k");
    for (const o of k.objs) {
      map[o.id] ??= uid();
      o.id = map[o.id];
    }
  }
  c.clips.forEach((cl) => (cl.id = uid("c")));
  return c;
}
export function duplicateSymbol(id: string) {
  const src = getState().doc.symbols[id];
  if (!src) return;
  const copy = mkSymbol(src.name + " copy", src.type, src.layers.map(freshLayer));
  mutate("Duplicate Symbol", (d) => {
    d.symbols[copy.id] = copy;
  });
  set({ libSel: copy.id });
}
/** Swap the symbol of selected instances. */
export function swapSymbol(newId: string) {
  updateSelected("Swap Symbol", (o) => {
    if (o.kind === "symbol") o.symbolId = newId;
  });
}

// ------------------------------------------------------------------ layers
export function setActiveLayer(id: string) {
  set({ activeLayerId: id });
}
export function addLayer(type: LayerType = (getState().doc.meta?.defaultLayerType ?? "normal")) {
  const s = getState();
  let newId = "";
  mutateLayers("New Layer", (layers) => {
    const len = timelineLength(layers);
    let n = layers.length + 1;
    while (layers.some((l) => l.name === (type === "audio" ? `Audio ${n}` : `Layer ${n}`))) n++;
    const l = mkLayer(type === "audio" ? `Audio ${n}` : `Layer ${n}`, type, len, layers.length);
    newId = l.id;
    const idx = layers.findIndex((x) => x.id === s.activeLayerId);
    layers.splice(idx < 0 ? 0 : idx, 0, l);
  });
  set({ activeLayerId: newId });
}
export function deleteLayer(id?: string) {
  const s = getState();
  const target = id ?? s.activeLayerId;
  const layers = curLayers(s);
  if (layers.length <= 1) return toast("A timeline needs at least one layer");
  const idx = layers.findIndex((l) => l.id === target);
  mutateLayers("Delete Layer", (ls) => {
    ls.splice(idx, 1);
  });
  const rest = curLayers(getState());
  set({ activeLayerId: rest[Math.min(idx, rest.length - 1)].id, selIds: [] });
}
export function duplicateLayer(id?: string) {
  const s = getState();
  const target = id ?? s.activeLayerId;
  let nid = "";
  mutateLayers("Duplicate Layer", (ls) => {
    const i = ls.findIndex((l) => l.id === target);
    if (i < 0) return;
    const c = freshLayer(ls[i]);
    c.name += " copy";
    nid = c.id;
    ls.splice(i, 0, c);
  });
  if (nid) set({ activeLayerId: nid });
}
export function updateLayer(id: string, patch: Partial<Layer>, label = "Layer") {
  mutateLayers(label, (ls) => {
    const l = ls.find((x) => x.id === id);
    if (l) Object.assign(l, patch);
  });
}
export function moveLayer(id: string, toIndex: number) {
  mutateLayers("Reorder Layers", (ls) => {
    const i = ls.findIndex((l) => l.id === id);
    if (i < 0) return;
    const [l] = ls.splice(i, 1);
    ls.splice(Math.max(0, Math.min(ls.length, toIndex)), 0, l);
  });
}

// ------------------------------------------------------------------ frames
function targets() {
  const s = getState();
  if (s.selFrames) return s.selFrames;
  const idx = Math.max(0, curLayers(s).findIndex((l) => l.id === s.activeLayerId));
  return { l0: idx, l1: idx, f0: s.frame, f1: s.frame };
}
function eachRow(layers: Layer[], fn: (l: Layer, t: ReturnType<typeof targets>) => void) {
  const t = targets();
  for (let i = t.l0; i <= t.l1; i++) {
    const l = layers[i];
    if (l && l.type !== "audio") fn(l, t);
  }
}
export function insertFrame() {
  mutateLayers("Insert Frame", (ls) => eachRow(ls, (l, t) => insertFrames(l, t.f0, t.f1 - t.f0 + 1)));
}
export function removeFrame() {
  mutateLayers("Remove Frames", (ls) => eachRow(ls, (l, t) => removeFrames(l, t.f0, t.f1 - t.f0 + 1)));
  set({ selFrames: null });
}
export function insertKey(blank: boolean) {
  mutateLayers(blank ? "Insert Blank Keyframe" : "Insert Keyframe", (ls) =>
    eachRow(ls, (l, t) => {
      for (let f = t.f0; f <= t.f1; f++) insertKeyframe(l, f, blank);
    }),
  );
}
export function clearKey() {
  mutateLayers("Clear Keyframe", (ls) =>
    eachRow(ls, (l, t) => {
      for (let f = t.f0; f <= t.f1; f++) clearKeyframe(l, f);
    }),
  );
}
export function addTween(kind: "motion" | "shape") {
  let ok = true;
  mutateLayers(kind === "motion" ? "Create Motion Tween" : "Create Shape Tween", (ls) =>
    eachRow(ls, (l, t) => {
      const k = keyAt(l, t.f0);
      if (!k || !k.objs.length) {
        ok = false;
        return;
      }
      createTween(l, t.f0, mkTween(kind));
    }),
  );
  if (!ok) toast("Tweens need a keyframe that contains artwork");
}
export function removeTween() {
  mutateLayers("Remove Tween", (ls) =>
    eachRow(ls, (l, t) => {
      for (const k of l.keys) if (k.start + k.len > t.f0 && k.start <= t.f1) k.tween = null;
    }),
  );
}
export function currentKeyframe(): { layer: Layer; kf: Keyframe } | null {
  const s = getState();
  const l = activeLayer(s);
  if (!l) return null;
  const kf = keyAt(l, s.frame);
  return kf ? { layer: l, kf } : null;
}
export function updateTween(patch: Partial<Tween>, label = "Tween") {
  const cur = currentKeyframe();
  if (!cur) return;
  mutateLayers(label, (ls) => {
    const l = ls.find((x) => x.id === cur.layer.id)!;
    const k = l.keys.find((x) => x.id === cur.kf.id);
    if (k?.tween) Object.assign(k.tween, patch);
  });
}
export function setKeyProps(patch: Partial<Pick<Keyframe, "label" | "action">>) {
  const cur = currentKeyframe();
  if (!cur) return;
  mutateLayers("Frame Properties", (ls) => {
    const k = ls.find((x) => x.id === cur.layer.id)?.keys.find((x) => x.id === cur.kf.id);
    if (k) Object.assign(k, patch);
  });
}
export function addMotionPath() {
  const cur = currentKeyframe();
  if (!cur || !cur.kf.tween) return;
  const nk = nextAdjacent(cur.layer, cur.kf);
  const a = cur.kf.objs[0];
  const b = nk?.objs.find((o) => o.id === a?.id) ?? nk?.objs[0];
  if (!a || !b) return toast("Needs an end keyframe with the same object");
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const nodes: PathNode[] = [
    { x: a.x, y: a.y, ix: 0, iy: 0, ox: dx / 3, oy: dy / 3 - dist * 0.25 },
    { x: b.x, y: b.y, ix: -dx / 3, iy: -dy / 3 - dist * 0.25, ox: 0, oy: 0 },
  ];
  updateTween({ path: nodes }, "Add Motion Path");
}
export function setTweenPath(nodes: PathNode[] | null) {
  updateTween({ path: nodes }, "Edit Motion Path");
}

export function copyFrames(cut = false) {
  const s = getState();
  const t = targets();
  const layers = curLayers(s);
  const rows: Keyframe[][] = [];
  for (let i = t.l0; i <= t.l1; i++) {
    const l = layers[i];
    const row: Keyframe[] = [];
    if (l && l.type !== "audio") {
      for (const k of l.keys) {
        const a = Math.max(k.start, t.f0);
        const b = Math.min(k.start + k.len, t.f1 + 1);
        if (b > a) row.push({ ...clone(k), start: a - t.f0, len: b - a });
      }
    }
    rows.push(row);
  }
  set({ clipFrames: { rows, span: t.f1 - t.f0 + 1 } });
  toast("Frames copied");
  if (cut) removeFrame();
}
export function pasteFrames() {
  const s = getState();
  const c = s.clipFrames;
  if (!c) return;
  const layers = curLayers(s);
  const base = Math.max(0, layers.findIndex((l) => l.id === s.activeLayerId));
  mutateLayers("Paste Frames", (ls) => {
    c.rows.forEach((row, i) => {
      const l = ls[base + i];
      if (!l || l.type === "audio") return;
      cutRange(l, s.frame, s.frame + c.span);
      for (const k of row) {
        const nk = clone(k);
        nk.id = uid("k");
        nk.start += s.frame;
        l.keys.push(nk);
      }
      sortKeys(l);
    });
  });
}
export function selectFrames(sel: { l0: number; l1: number; f0: number; f1: number } | null) {
  set({ selFrames: sel });
}

/**
 * Bake tweens into frame-by-frame keyframes on the active layer: every frame of
 * a tween span becomes a real keyframe holding the resolved pose, and the tween
 * is removed. Useful before hand-editing or exporting per-frame assets.
 */
export function convertTweenToFrames() {
  const s = getState();
  const layer = activeLayer(s);
  if (!layer || layer.type === "audio") return toast("Select a regular layer first");
  if (!layer.keys.some((k) => k.tween)) return toast("That layer has no tween to convert");
  beginGesture();
  mutateLayers("Convert Tween to Frames", (layers) => {
    const L = layers.find((l) => l.id === layer.id);
    if (!L) return;
    const sampled: Keyframe[] = [];
    for (const k of L.keys) {
      if (!k.tween) {
        sampled.push(k);
        continue;
      }
      for (let f = k.start; f < k.start + k.len; f++) {
        const r = resolveLayer(L, f);
        const nk = mkKeyframe(f, 1, r ? clone(r.objs) : []);
        nk.propKeys = f === k.start ? clone(k.propKeys) : undefined;
        if (f === k.start) {
          nk.label = k.label;
          nk.action = k.action;
          nk.comment = k.comment;
        }
        sampled.push(nk);
      }
    }
    L.keys = sampled.sort((a, b) => a.start - b.start);
  });
  endGesture("Convert Tween to Frames");
  toast("Tween baked to frame-by-frame keyframes");
}

/**
 * Reverse the frames of the active layer inside the selected frame range (the
 * whole layer when nothing is selected). Keyframe spans, tweens and property
 * keys are mirrored so playback runs backwards.
 */
export function reverseFrames() {
  const s = getState();
  const layer = activeLayer(s);
  if (!layer || layer.type === "audio") return toast("Select a regular layer first");
  const end = layer.keys.reduce((m, k) => Math.max(m, k.start + k.len), 0);
  const sel = s.selFrames;
  const useSel = !!sel && sel.f1 - sel.f0 >= 1;
  const a = useSel ? sel!.f0 : 0;
  const b = useSel ? sel!.f1 + 1 : end;
  if (b - a < 2) return toast("Select at least two frames to reverse");
  const inside = layer.keys.filter((k) => k.start >= a && k.start + k.len <= b);
  if (!inside.length) return toast("No keyframes fully inside that range");
  const total = b - a;
  const mirror = (f: number) => a + total - 1 - f;
  beginGesture();
  mutateLayers("Reverse Frames", (layers) => {
    const L = layers.find((l) => l.id === layer.id);
    if (!L) return;
    const outside = L.keys.filter((k) => !(k.start >= a && k.start + k.len <= b));
    const mirrored = inside.map((k) => {
      const nk = clone(k);
      nk.start = a + total - (k.start + k.len);
      if (nk.propKeys) {
        for (const props of Object.values(nk.propKeys)) {
          for (const list of Object.values(props)) {
            for (const pk of list ?? []) pk.frame = mirror(pk.frame);
            list?.sort((x, y) => x.frame - y.frame);
          }
        }
      }
      return nk;
    });
    L.keys = [...outside, ...mirrored].sort((x, y) => x.start - y.start);
  });
  endGesture("Reverse Frames");
  toast("Frames reversed");
}

// ------------------------------------------------------------------ playback & navigation
export function setFrame(f: number) {
  const s = getState();
  set({ frame: Math.max(0, Math.round(f)), editingText: null, selIds: s.selIds });
}
/** Label / comment / colour marker on the keyframe under the playhead (active layer). */
export function setFrameMeta(patch: { label?: string; comment?: string; marker?: string | null }) {
  const s = getState();
  const layer = activeLayer(s);
  if (!layer) return;
  const r = layer.type === "audio" ? null : resolveLayer(layer, s.frame);
  if (!r) {
    toast("No frame under the playhead");
    return;
  }
  const kfId = r.kf.id;
  mutate(patch.label !== undefined ? "Frame Label" : patch.marker !== undefined ? "Frame Marker" : "Frame Comment", (d) => {
    const l = ctxLayers(d, s.editStack).find((x) => x.id === layer.id);
    const kf = l?.keys.find((k) => k.id === kfId);
    if (!kf) return;
    if (patch.label !== undefined) kf.label = patch.label;
    if (patch.comment !== undefined) kf.comment = patch.comment;
    if (patch.marker !== undefined) kf.marker = patch.marker ?? undefined;
  });
}

export function stepFrame(d: number) {
  const s = getState();
  setFrame(Math.max(0, s.frame + d));
}
export function gotoEnd() {
  setFrame(Math.max(0, getState().doc ? timelineLength(curLayers()) - 1 : 0));
}

// ------------------------------------------------------------------ document
export function setDocProps(patch: Partial<Pick<Doc, "name" | "w" | "h" | "fps" | "bg" | "target">>) {
  mutate("Document Settings", (d) => Object.assign(d, patch));
}
export function addGuide(axis: "h" | "v", pos: number): string {
  const id = uid("g");
  mutate("Add Guide", (d) => {
    d.guides.push({ id, axis, pos });
  });
  return id;
}
export function moveGuide(id: string, pos: number) {
  if (guideLocked(id)) return;
  mutate("Move Guide", (d) => {
    const g = d.guides.find((x) => x.id === id);
    if (g) g.pos = pos;
  });
}
export function removeGuide(id: string) {
  if (guideLocked(id)) return;
  mutate("Remove Guide", (d) => {
    d.guides = d.guides.filter((g) => g.id !== id);
  });
}
export function clearGuides() {
  if (getState().viewOpts.guideLock) return toast("Unlock the guides first");
  mutate("Clear Guides", (d) => {
    d.guides = [];
  });
}
/** Replace/merge the document palette from a list of hex colours. */
export function importSwatches(list: string[], merge = true) {
  const clean = list.filter((c) => typeof c === "string" && /^#([0-9a-f]{3,8})$/i.test(c.trim())).map((c) => c.trim());
  if (!clean.length) return toast("No usable colours in that palette");
  mutate("Import Palette", (d) => {
    d.swatches = merge ? [...new Set([...d.swatches, ...clean])] : clean;
  });
  toast(`Palette: ${clean.length} colour${clean.length === 1 ? "" : "s"} ${merge ? "added" : "loaded"}`);
}

export function addSwatch(c: string) {
  mutate("Add Swatch", (d) => {
    if (!d.swatches.includes(c)) d.swatches.push(c);
  });
}
export function removeSwatch(c: string) {
  mutate("Remove Swatch", (d) => {
    d.swatches = d.swatches.filter((x) => x !== c);
  });
}

// ------------------------------------------------------------------ view
export function setZoom(z: number, cx = stageSize.w / 2, cy = stageSize.h / 2) {
  const v = getState().view;
  const nz = Math.max(0.05, Math.min(32, z));
  set({ view: { zoom: nz, ox: cx - ((cx - v.ox) * nz) / v.zoom, oy: cy - ((cy - v.oy) * nz) / v.zoom } });
}
export function zoomBy(f: number) {
  setZoom(getState().view.zoom * f);
}
export function fitView() {
  set((s) => ({ fitTick: s.fitTick + 1, fitMode: "stage" }));
}

export function fitSelectionView() {
  if (!getState().selIds.length) return fitView();
  set((st) => ({ fitTick: st.fitTick + 1, fitMode: "selection" }));
}

/** Put the stage back in the middle of the viewport without changing zoom. */
export function centerStage() {
  const v = getState().view;
  const d = getState().doc;
  set({ fitMode: "stage", view: { zoom: v.zoom, ox: (stageSize.w - d.w * v.zoom) / 2, oy: (stageSize.h - d.h * v.zoom) / 2 } });
}

export function toggleOutlineView() {
  const q = getState().viewOpts.quality;
  set({ viewOpts: { ...getState().viewOpts, quality: q === "outline" ? "full" : "outline" } });
}

export function toggleGuideLock() {
  const locked = !getState().viewOpts.guideLock;
  set({ viewOpts: { ...getState().viewOpts, guideLock: locked } });
  toast(locked ? "Guides locked" : "Guides unlocked");
}

/** Lock/unlock one guide so only that one stops moving. */
export function toggleGuideLockById(id: string) {
  mutate("Lock Guide", (d) => {
    const g = d.guides.find((x) => x.id === id);
    if (g) g.locked = !g.locked;
  });
}

export function setGrid(size: number, color?: string) {
  mutate("Grid Settings", (d) => {
    d.grid = { size: Math.max(2, Math.round(size)), color: color ?? d.grid.color };
  });
}

export function guideLocked(id: string): boolean {
  const s = getState();
  if (s.viewOpts.guideLock) return true;
  return !!s.doc.guides.find((g) => g.id === id)?.locked;
}



// ------------------------------------------------------------------ media import
function readFile(f: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });
}

export async function importImage(file: File, toStage = true) {
  if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/.test(file.type)) return toast(`Unsupported image type: ${file.type || file.name}`);
  const data = await readFile(file);
  const id = uid("m");
  const img = await registerImage(id, file.name, data);
  if (!img.naturalWidth) return toast("Could not decode that image");
  mutate("Import Image", (d) => {
    d.media[id] = { id, name: file.name, type: "image", w: img.naturalWidth, h: img.naturalHeight };
  });
  if (toStage) addBitmap(id);
  else toast(`Imported ${file.name} to library`);
}
export function addBitmap(id: string) {
  const s = getState();
  const m = s.doc.media[id];
  if (!m || !m.w || !m.h) return;
  const sr = stageRect();
  const k = Math.min(1, (sr.w * 0.8) / m.w, (sr.h * 0.8) / m.h);
  addObjects([mkBitmap(sr.x + sr.w / 2, sr.y + sr.h / 2, id, m.w * k, m.h * k)], "Place Image");
}
export async function importAudio(file: File, toTimeline = true) {
  if (!file.type.startsWith("audio/")) return toast(`Unsupported audio type: ${file.type || file.name}`);
  const data = await readFile(file);
  const id = uid("m");
  const entry = await registerSound(id, file.name, data);
  if (!entry.buffer) return toast("This browser could not decode that audio file");
  mutate("Import Audio", (d) => {
    d.media[id] = { id, name: file.name, type: "audio", duration: entry.duration };
  });
  if (toTimeline) addAudioToTimeline(id);
  else toast(`Imported ${file.name} to library`);
}
export function addAudioToTimeline(soundId: string) {
  const s = getState();
  let newId = "";
  mutateLayers("Add Sound", (layers, d) => {
    const name = d.media[soundId]?.name ?? "Audio";
    const l = mkLayer(name.replace(/\.[^.]+$/, ""), "audio", 1, layers.length);
    const clip: AudioClip = { id: uid("c"), soundId, start: s.frame, sync: "stream", loop: false, volume: 1 };
    l.clips.push(clip);
    newId = l.id;
    layers.unshift(l);
  });
  set({ activeLayerId: newId });
  const fps = s.doc.fps;
  const sd = getSound(soundId);
  if (sd) toast(`Sound added: ${(sd.duration).toFixed(1)}s ≈ ${Math.round(sd.duration * fps)} frames`);
}
export function updateClip(layerId: string, clipId: string, patch: Partial<AudioClip>) {
  mutateLayers("Sound", (ls) => {
    const c = ls.find((l) => l.id === layerId)?.clips.find((x) => x.id === clipId);
    if (c) Object.assign(c, patch);
  });
}
export function removeClip(layerId: string, clipId: string) {
  mutateLayers("Remove Sound", (ls) => {
    const l = ls.find((x) => x.id === layerId);
    if (l) l.clips = l.clips.filter((c) => c.id !== clipId);
  });
}
export function clipEndFrame(c: AudioClip, fps: number): number {
  const d = getSound(c.soundId)?.duration ?? 0;
  return c.start + Math.max(1, Math.ceil(d * fps));
}

// text helpers
export function createText(x: number, y: number): string {
  const s = getState();
  const t = mkText(x, y, "Text", { color: typeof s.fill === "string" ? s.fill : "#ffffff", size: 40 });
  // text origin is the centre; shift so the click point is the top-left corner
  const m = measureText(t);
  t.x += m.w / 2;
  t.y += m.h / 2;
  addObjects([t], "Text");
  return t.id;
}

export function localBoundsOf(o: Obj) {
  return localBounds(o, getState().doc);
}


export function mediaUsage(id: string): number {
  const d = getState().doc;
  let n = 0;
  const scan = (layers: Layer[]) => {
    for (const l of layers) {
      for (const k of l.keys) for (const o of k.objs) if (o.kind === "bitmap" && o.assetId === id) n++;
      for (const c of l.clips) if (c.soundId === id) n++;
    }
  };
  scan(d.layers);
  Object.values(d.symbols).forEach((s) => scan(s.layers));
  return n;
}
export function deleteMedia(id: string) {
  mutate("Delete Media", (d) => {
    delete d.media[id];
    const strip = (layers: Layer[]) => {
      for (const l of layers) {
        for (const k of l.keys) k.objs = k.objs.filter((o) => !(o.kind === "bitmap" && o.assetId === id));
        l.clips = l.clips.filter((c) => c.soundId !== id);
      }
    };
    strip(d.layers);
    Object.values(d.symbols).forEach((s) => strip(s.layers));
  });
  set({ libSel: null, selIds: [] });
}
export function renameMedia(id: string, name: string) {
  if (!name.trim()) return;
  mutate("Rename Media", (d) => {
    if (d.media[id]) d.media[id].name = name.trim();
  });
}

// ------------------------------------------------------------------ grouping
let groupCounter = 0;

/**
 * Group: wrap the selection in a graphic symbol instance. Symbols are the
 * document's real containers (they render, export, nest and edit in place), so a
 * group behaves like a nested movie with its own transform, alpha and blend.
 */
export function groupSelection() {
  const s = getState();
  if (selectedObjs(s).length < 2) return toast("Select two or more objects to group");
  groupCounter += 1;
  const existing = Object.values(s.doc.symbols).filter((sym) => /^Group \d+$/.test(sym.name)).length;
  convertToSymbol(`Group ${existing + 1 || groupCounter}`, "graphic", [0.5, 0.5]);
}

/** Ungroup: expand a selected symbol instance back into loose objects. */
export function ungroupSelection() {
  const s = getState();
  const sel = selectedObjs(s);
  if (!sel.length) return;
  if (!sel.every((o) => o.kind === "symbol")) return toast("Ungroup needs a group (symbol instance) selected");
  breakApart();
  toast("Ungrouped");
}

// ------------------------------------------------------------ selection helpers
function paintKey(o: Obj): string {
  const shape = o as Obj & { fill?: unknown; stroke?: string | null; sw?: number };
  return JSON.stringify([shape.fill ?? null, shape.stroke ?? null, shape.sw ?? 0]);
}

/**
 * Select every object that shares the first selected object's fill and stroke.
 * Scoped to visible objects on the current timeline frame.
 */
export function selectSimilar() {
  const s = getState();
  const first = selectedObjs(s)[0];
  if (!first) return toast("Select an object first");
  const key = paintKey(first);
  const ids: string[] = [];
  for (const p of resolvedAll(s)) {
    if (!p.layer.visible || p.layer.locked) continue;
    if (p.obj.kind !== first.kind) continue;
    if (paintKey(p.obj) === key) ids.push(p.obj.id);
  }
  selectIds(ids);
  toast(`${ids.length} similar object${ids.length === 1 ? "" : "s"} selected`);
}

/** Paste the copied object's appearance (fill, stroke, alpha, effects) onto the selection. */
export function pasteAttributes() {
  const s = getState();
  const src = s.clipObjs[0];
  if (!src) return toast("Copy an object first");
  const ids = new Set(s.selIds);
  if (!ids.size) return toast("Select what should receive the attributes");
  const paint = (o: Obj) => {
    const from = src as Obj & Record<string, unknown>;
    const to = o as Obj & Record<string, unknown>;
    for (const k of ["fill", "stroke", "sw", "strokeStyle", "alpha", "blend", "filters", "tint", "tintAmt", "bright", "blur", "shBlur", "shDist", "shAngle", "shColor", "glow", "glowColor"]) {
      if (k in from) to[k] = structuredClone(from[k]);
    }
    void paintKey;
  };
  mutateLayers("Paste Attributes", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) if (ids.has(o.id)) paint(o);
    }
  });
  toast("Attributes pasted");
}

// ------------------------------------------------------------- path node edits
function selectedPaths(): PathObj[] {
  return selectedObjs(getState()).filter((o): o is PathObj => o.kind === "path");
}

function editPathNodes(label: string, fn: (o: PathObj) => Partial<PathObj> | null) {
  const ids = new Set(selectedPaths().map((o) => o.id));
  if (!ids.size) return toast("Select a path first");
  const s = getState();
  mutateLayers(label, (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.kind !== "path" || !ids.has(o.id)) continue;
        const patch = fn(o);
        if (patch) Object.assign(o, patch);
      }
    }
  });
}

export function joinSelectedPaths() {
  const paths = selectedPaths();
  if (paths.length < 2) return toast("Select two open paths to join");
  if (paths.some((p) => p.closed)) return toast("Only open paths can be joined");
  const [a, b] = paths;
  const joined = joinPaths({ nodes: a.nodes, closed: false }, { nodes: b.nodes, closed: false });
  const s = getState();
  mutateLayers("Join Paths", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      const target = kf.objs.find((o) => o.id === a.id);
      if (!target || target.kind !== "path") continue;
      target.nodes = joined.nodes;
      target.closed = false;
      kf.objs = kf.objs.filter((o) => o.id !== b.id);
    }
  });
  selectIds([a.id]);
  toast("Paths joined");
}

export function splitSelectedPath() {
  const paths = selectedPaths();
  if (paths.length !== 1) return toast("Select one open path");
  const p = paths[0];
  if (p.closed) return toast("Split needs an open path");
  const mid = Math.floor(p.nodes.length / 2);
  const parts = splitPathAt(p.nodes, mid);
  if (!parts) return toast("That path is too short to split");
  const s = getState();
  const newId = uid();
  mutateLayers("Split Path", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      const target = kf.objs.find((o) => o.id === p.id);
      if (!target || target.kind !== "path") continue;
      target.nodes = parts.a.nodes;
      const second = { ...structuredClone(target), id: newId, nodes: parts.b.nodes };
      kf.objs.push(second as PathObj);
    }
  });
  selectIds([p.id, newId]);
  toast("Path split");
}

export function simplifySelectedPath(tolerance = 1.5) {
  editPathNodes("Simplify Path", (o) => {
    const r = simplifyPath(o.nodes, !!o.closed, tolerance);
    return { nodes: r.nodes, closed: r.closed };
  });
}

export function smoothSelectedPath() {
  editPathNodes("Smooth Path", (o) => ({ nodes: smoothHandles(o.nodes, !!o.closed) }));
}

export function straightenSelectedPath() {
  editPathNodes("Straighten Path", (o) => straightenPath(o.nodes, !!o.closed));
}

export function optimizeSelectedPath() {
  editPathNodes("Optimise Path", (o) => optimizePath(o.nodes, !!o.closed));
}

/** Closed/open toggle for the pen tool's result. */
export function togglePathClosed() {
  editPathNodes("Close Path", (o) => ({ closed: !o.closed }));
}

/** Drop a procedural spiral on the stage. */
export function addSpiral(radius = 60, turns = 3) {
  const s = getState();
  const nodes = spiralNodes(radius, 0.08, turns, 120);
  const p = mkPath(s.doc.w / 2, s.doc.h / 2, nodes, false, { stroke: s.stroke ?? "#1b1b1f", sw: s.sw, fill: null });
  const layer = activeLayer(s);
  if (!layer || layer.type === "audio") return toast("Select a drawing layer first");
  mutateLayers("Spiral", (layers) => {
    for (const l of layers) {
      if (l.id !== layer.id) continue;
      editableKeyframe(l, s.frame).objs.push(p);
    }
  });
  selectIds([p.id]);
}

// ---------------------------------------------------------------- typography
/** Turn the selected text into area text (wrap to a pixel width). */
export function setTextBoxWidth(width: number) {
  const ids = new Set(selectedObjs(getState()).filter((o) => o.kind === "text").map((o) => o.id));
  if (!ids.size) return toast("Select a text object");
  const s = getState();
  mutateLayers("Text Box", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) if (ids.has(o.id) && o.kind === "text") o.boxW = width > 4 ? width : undefined;
    }
  });
}

/**
 * Text on path: attach the selected text to the selected path's outline. The
 * outline is copied into the text object (in the text's local space), so the
 * result survives retiming, copying and symbol nesting.
 */
export function textOnPath() {
  const s = getState();
  const sel = selectedObjs(s);
  const text = sel.find((o): o is Extract<Obj, { kind: "text" }> => o.kind === "text");
  const path = sel.find((o): o is PathObj => o.kind === "path");
  if (!text || !path) return toast("Select one text object and one path");
  const toText = invert(objMatrix(text));
  const nodes = path.nodes.map((n) => {
    const a = apply(objMatrix(path), n.x, n.y);
    const i = apply(objMatrix(path), n.x + n.ix, n.y + n.iy);
    const o = apply(objMatrix(path), n.x + n.ox, n.y + n.oy);
    const la = toText ? apply(toText, a[0], a[1]) : a;
    const li = toText ? apply(toText, i[0], i[1]) : i;
    const lo = toText ? apply(toText, o[0], o[1]) : o;
    return { x: la[0], y: la[1], ix: li[0] - la[0], iy: li[1] - la[1], ox: lo[0] - la[0], oy: lo[1] - la[1] };
  });
  const pathId = path.id;
  mutateLayers("Text on Path", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.id !== text.id || o.kind !== "text") continue;
        o.pathNodes = nodes;
        o.pathOffset = 0;
        o.boxW = undefined;
      }
      kf.objs = kf.objs.filter((o) => o.id !== pathId);
    }
  });
  selectIds([text.id]);
  toast("Text attached to the path");
}

/** Detach text from its path (keeps the glyphs, drops the outline). */
export function detachTextFromPath() {
  const ids = new Set(selectedObjs(getState()).filter((o) => o.kind === "text").map((o) => o.id));
  if (!ids.size) return toast("Select a text object");
  const s = getState();
  mutateLayers("Detach Text", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.kind !== "text" || !ids.has(o.id)) continue;
        delete o.pathNodes;
        delete o.pathOffset;
      }
    }
  });
}
