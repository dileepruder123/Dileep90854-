// Advanced editing actions: classic tweens, property keyframes, motion presets,
// camera layers, skeletal rigging/IK, filter stacks, scripts, accessibility,
// image trace and scene settings. Everything writes through the store, so
// undo/redo, autosave and .anistudio saving apply to all of it.
import type {
  A11yMeta, AudioClip, Bone, CameraState, Doc, DocMeta, FilterDef, Keyframe, Layer, MotionPreset, Obj, PathObj, PropKey,
  RigPose, Scene, StrokeStyle, Tween,
} from "./model/types";
import { mkBone, mkCamera, mkKeyframe, mkLayer, mkOval, mkPath, mkRect, mkSymbol, mkSymbolInstance, mkTween, uid } from "./model/factory";
import {
  activeLayer, curLayers, curLength, getState, mutate, mutateLayers, selectedObjs, set, toast,
} from "./store";
import { bonesAtFrame, chainTo, solveCCD, solveFK } from "./engine/rig";
import { cameraAt, cameraLayer, defaultCamera } from "./engine/camera";
import { editableKeyframe, keyAt, resolveLayer } from "./engine/timeline";
import { getImageData, registerImage } from "./engine/assets";
import { traceImage, type TraceOptions } from "./engine/trace";
import { checkSyntax, runScript } from "./engine/script";
import { downloadBlob } from "./io/project";
import { apply, localBounds, objMatrix } from "./engine/geometry";
import { makeWarpMesh, nudgeWarpNode, resetWarpMesh } from "./engine/warp";
import { VISEMES, analyzeVisemes, visemeRuns, type Viseme } from "./engine/lipsync";
import { getSound } from "./engine/assets";
import { computeWeights, makeBinds, restFromJoints, smoothWeights } from "./engine/skin";

const clone = <T,>(v: T): T => structuredClone(v);

// ------------------------------------------------------------------ classic tween
export function addClassicTween() {
  mutateLayers("Classic Tween", (layers) => {
    const layer = layers.find((l) => l.id === getState().activeLayerId);
    if (!layer || layer.type === "audio") return;
    const kf = keyAt(layer, getState().frame);
    if (!kf) return;
    kf.tween = mkTween("classic", { ease: 0 });
  });
  toast("Classic Tween created — set rotation/ease in Tween options.");
}

export function setTweenOptions(patch: Partial<Tween>) {
  mutateLayers("Tween Options", (layers) => {
    const st = getState();
    const layer = layers.find((l) => l.id === st.activeLayerId);
    if (!layer) return;
    const kf = keyAt(layer, st.frame);
    if (!kf?.tween) return;
    kf.tween = { ...kf.tween, ...patch };
  });
}

export function removeTweenHere() {
  mutateLayers("Remove Tween", (layers) => {
    const st = getState();
    const layer = layers.find((l) => l.id === st.activeLayerId);
    if (!layer) return;
    const kf = keyAt(layer, st.frame);
    if (kf) kf.tween = null;
  });
}

// ------------------------------------------------------------- property keyframes
export interface PropTrackView {
  prop: string;
  keys: PropKey[];
  value: number | string | null;
}

const NUM_PROPS = ["x", "y", "sx", "sy", "rot", "skx", "sky", "alpha", "bright", "blur"] as const;

function firstSelected(): Obj | null {
  return selectedObjs()[0] ?? null;
}

/** Editable keyframe that owns `objId` on the active layer (inserting if needed). */
function editableKf(l: Layer, f: number, objId: string | undefined): Keyframe | null {
  const kf = editableKeyframe(l, f);
  if (!kf) return null;
  if (objId && !kf.objs.some((o) => o.id === objId) && !keyAt(l, f)?.objs.some((o) => o.id === objId)) {
    // Object lives on another keyframe of this layer; walk back to find it.
    for (let i = l.keys.length - 1; i >= 0; i--) {
      const k = l.keys[i];
      if (k.start <= f && k.objs.some((o) => o.id === objId)) return k;
    }
  }
  return kf;
}

/** Property tracks for the current selection (active keyframe spans the layer). */
export function propTracks(): PropTrackView[] {
  const s = getState();
  const obj = firstSelected();
  const layer = activeLayer();
  if (!obj || !layer) return [];
  const merged = new Map<string, PropKey[]>();
  for (const k of layer.keys) {
    const tracks = k.propKeys?.[obj.id];
    if (!tracks) continue;
    for (const [prop, keys] of Object.entries(tracks)) {
      if (!keys?.length) continue;
      merged.set(prop, [...(merged.get(prop) ?? []), ...keys]);
    }
  }
  const props = Array.from(new Set<string>([...NUM_PROPS, ...merged.keys()]));
  return props.map((prop) => {
    const keys = [...(merged.get(prop) ?? [])].sort((a, b) => a.frame - b.frame);
    const local = keys.find((k) => k.frame === s.frame)?.value;
    const value = local ?? ((obj as unknown as Record<string, number>)[prop] ?? null);
    return { prop, keys, value };
  });
}

export function setPropKey(prop: string, value?: number | string) {
  const s = getState();
  const obj = firstSelected();
  const layer = activeLayer();
  if (!obj || !layer) {
    toast("Select an object to keyframe its properties.");
    return;
  }
  const v = value ?? (obj as unknown as Record<string, number>)[prop];
  if (v === undefined) return;
  mutateLayers("Property Key", (layers) => {
    const l = layers.find((it) => it.id === layer.id);
    if (!l) return;
    const kf = editableKf(l, s.frame, obj.id);
    if (!kf) return;
    const tracks = (kf.propKeys ??= {});
    const objTracks = (tracks[obj.id] ??= {});
    const list = (objTracks[prop] ?? []).filter((k) => k.frame !== s.frame);
    list.push({ frame: s.frame, value: v });
    objTracks[prop] = list.sort((a, b) => a.frame - b.frame);
  });
}

export function deletePropKey(prop: string, frame?: number) {
  const s = getState();
  const f = frame ?? s.frame;
  const obj = firstSelected();
  const layer = activeLayer();
  if (!obj || !layer) return;
  mutateLayers("Delete Property Key", (layers) => {
    for (const l of layers) {
      if (l.id !== layer.id) continue;
      for (const kf of l.keys) {
        const objTracks = kf.propKeys?.[obj.id];
        if (!objTracks?.[prop]) continue;
        const rest = objTracks[prop]!.filter((k) => k.frame !== f);
        if (rest.length) objTracks[prop] = rest;
        else delete objTracks[prop];
      }
    }
  });
}

export function clearPropKeys(prop?: string) {
  const obj = firstSelected();
  const layer = activeLayer();
  if (!obj || !layer) return;
  mutateLayers("Clear Property Keys", (layers) => {
    const l = layers.find((it) => it.id === layer.id);
    if (!l) return;
    for (const kf of l.keys as unknown as { propKeys?: Record<string, Record<string, unknown>> }[]) {
      const objTracks = kf.propKeys?.[obj.id];
      if (!objTracks) continue;
      if (prop) delete objTracks[prop];
      else delete kf.propKeys![obj.id];
    }
  });
}

// ------------------------------------------------------------- graph editor edits
/** Walk every property-key list of `prop` on the active layer (all keyframes). */
function eachPropList(prop: string, fn: (list: PropKey[]) => void) {
  const obj = firstSelected();
  const layer = activeLayer();
  if (!obj || !layer) return;
  mutateLayers("Property Key", (layers) => {
    const l = layers.find((it) => it.id === layer.id);
    if (!l) return;
    for (const kf of l.keys) {
      const list = kf.propKeys?.[obj.id]?.[prop];
      if (!list?.length) continue;
      fn(list);
      list.sort((a, b) => a.frame - b.frame);
    }
  });
}

/** Move a key to another frame and/or value (graph editor drag). */
export function movePropKey(prop: string, fromFrame: number, patch: { frame?: number; value?: number }) {
  const layer = activeLayer();
  const len = layer ? Math.max(1, layerEndOf(layer)) : Infinity;
  eachPropList(prop, (list) => {
    const k = list.find((it) => it.frame === fromFrame);
    if (!k) return;
    if (patch.value !== undefined && typeof k.value === "number") k.value = patch.value;
    if (patch.frame !== undefined) {
      const f = Math.max(0, Math.min(len - 1, Math.round(patch.frame)));
      k.frame = f;
      // two keys can never share a frame: the one being dragged wins
      for (let i = list.length - 1; i >= 0; i--) if (list[i] !== k && list[i].frame === f) list.splice(i, 1);
    }
  });
}

function layerEndOf(l: Layer): number {
  let e = 0;
  for (const k of l.keys) e = Math.max(e, k.start + k.len);
  return e;
}

/** Set (or clear, with null) the in/out tangent slope of one property key. */
export function setPropTangent(prop: string, frame: number, which: "in" | "out", slope: number | null) {
  eachPropList(prop, (list) => {
    const k = list.find((it) => it.frame === frame);
    if (!k) return;
    if (slope === null) {
      if (which === "in") delete k.inTan;
      else delete k.outTan;
      return;
    }
    if (which === "in") k.inTan = slope;
    else k.outTan = slope;
  });
}

/** Apply a cubic-bezier easing to the segment that starts at `frame`. */
export function setPropSegmentEase(prop: string, frame: number, bez: [number, number, number, number] | null) {
  eachPropList(prop, (list) => {
    const k = list.find((it) => it.frame === frame);
    if (!k) return;
    if (bez) k.bez = bez;
    else delete k.bez;
  });
}

/** Straighten a property curve: drop every tangent and bezier override. */
export function linearizePropTrack(prop: string) {
  eachPropList(prop, (list) => {
    for (const k of list) {
      delete k.outTan;
      delete k.inTan;
      delete k.bez;
    }
  });
  toast("Property curve is linear");
}

/** Smooth a property curve: tangents from the neighbouring keys (catmull-rom). */
export function smoothPropTrack(prop: string) {
  eachPropList(prop, (list) => {
    const sorted = [...list].sort((a, b) => a.frame - b.frame);
    sorted.forEach((k, i) => {
      const prev = sorted[i - 1];
      const next = sorted[i + 1];
      if (!prev || !next || typeof prev.value !== "number" || typeof next.value !== "number") {
        // endpoints: flat tangents give the classic ease-in / ease-out
        if (prev) delete k.inTan; else k.inTan = 0;
        if (next) delete k.outTan; else k.outTan = 0;
        return;
      }
      const slope = (Number(next.value) - Number(prev.value)) / Math.max(1, next.frame - prev.frame);
      const handled = knotTangents(sorted, i, slope);
      k.inTan = handled.in;
      k.outTan = handled.out;
    });
  });
  toast("Property curve smoothed");
}

/** Shared catmull-rom style tangents, clamped so the curve never overshoots a key. */
function knotTangents(sorted: PropKey[], i: number, slope: number): { in: number; out: number } {
  const k = sorted[i];
  const prev = sorted[i - 1];
  const next = sorted[i + 1];
  if (!prev || !next || typeof k.value !== "number"
    || typeof prev.value !== "number" || typeof next.value !== "number") return { in: slope, out: slope };
  const dPrev = k.frame - prev.frame || 1;
  const dNext = next.frame - k.frame || 1;
  // A monotone (Fritsch–Carlson) limit keeps smooth curves from overshooting.
  const sPrev = (Number(k.value) - Number(prev.value)) / dPrev;
  const sNext = (Number(next.value) - Number(k.value)) / dNext;
  if (sPrev * sNext <= 0) return { in: 0, out: 0 };
  const m = (sPrev + sNext) / 2;
  const lim = 3 * Math.min(Math.abs(sPrev), Math.abs(sNext));
  const v = Math.sign(m) * Math.min(Math.abs(m), lim);
  return { in: v, out: v };
}

/** Run `fn` on the tween of the keyframe at the playhead, creating hints as needed. */
function withTween(fn: (tw: Tween) => void, label = "Shape Hints") {
  mutateLayers(label, (layers) => {
    const st = getState();
    const layer = layers.find((l) => l.id === st.activeLayerId);
    if (!layer) return;
    const kf = keyAt(layer, st.frame);
    if (!kf?.tween) return;
    fn(kf.tween);
  });
}

const LIP_LAYER_NAME = "Lip Sync";

// ------------------------------------------------------------------ asset warp
/** Shapes that can hold a warp mesh (bitmaps included; text/symbols excluded). */
function warpCandidates(): Obj[] {
  const s = getState();
  return selectedObjs(s).filter((o) => o.kind !== "text" && o.kind !== "symbol");
}

export function addWarp(cols = 3, rows = 3) {
  const objs = warpCandidates();
  if (!objs.length) return toast("Select a shape or bitmap to warp first");
  const s = getState();
  mutateLayers("Add Warp", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (!objs.some((c) => c.id === o.id)) continue;
        const b = localBounds(o, s.doc);
        o.warp = makeWarpMesh(b, cols, rows);
      }
    }
  });
  set({ warpEdit: true });
  toast(`Warp mesh added (${cols}×${rows}) — drag the mesh points on stage`);
}

export function removeWarp() {
  const objs = warpCandidates().filter((o) => o.warp);
  if (!objs.length) return toast("That selection has no warp mesh");
  const s = getState();
  mutateLayers("Remove Warp", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (objs.some((c) => c.id === o.id)) delete o.warp;
      }
    }
  });
  set({ warpEdit: false });
}

export function resetWarp() {
  const objs = warpCandidates().filter((o) => o.warp);
  if (!objs.length) return toast("That selection has no warp mesh");
  const s = getState();
  mutateLayers("Reset Warp", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.warp && objs.some((c) => c.id === o.id)) o.warp = resetWarpMesh(o.warp);
      }
    }
  });
}

/** Rebuild the grid at a new resolution (keeps the mesh bounds, clears deform). */
export function setWarpGrid(cols: number, rows: number) {
  const objs = warpCandidates().filter((o) => o.warp);
  if (!objs.length) return toast("That selection has no warp mesh");
  const s = getState();
  mutateLayers("Warp Grid", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (!o.warp || !objs.some((c) => c.id === o.id)) continue;
        const { x, y, w, h } = o.warp;
        o.warp = makeWarpMesh({ x, y, w, h }, cols, rows);
      }
    }
  });
}

/** Move one mesh point (stage drag); `dx/dy` are deltas in local space. */
export function nudgeWarpPoint(objId: string, idx: number, dx: number, dy: number) {
  const s = getState();
  mutateLayers("Warp", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.id === objId && o.warp) o.warp = nudgeWarpNode(o.warp, idx, dx, dy);
      }
    }
  });
}

export function toggleWarpEdit() {
  set({ warpEdit: !getState().warpEdit });
}

// ---------------------------------------------------------------- shape hints
export function shapeHints(): [number, number][] {
  const st = getState();
  const layer = activeLayer();
  const kf = layer ? keyAt(layer, st.frame) : null;
  return kf?.tween?.hints ? [...kf.tween.hints] : [];
}

export function addShapeHint(from: number, to: number) {
  withTween((tw) => {
    const hints = tw.hints ? [...tw.hints] : [];
    if (hints.some(([a, b]) => a === from && b === to)) return;
    hints.push([Math.max(0, Math.round(from)), Math.max(0, Math.round(to))]);
    tw.hints = hints;
  });
}

export function setShapeHint(index: number, from: number, to: number) {
  withTween((tw) => {
    if (!tw.hints || !tw.hints[index]) return;
    tw.hints[index] = [Math.max(0, Math.round(from)), Math.max(0, Math.round(to))];
  });
}

export function removeShapeHint(index: number) {
  withTween((tw) => {
    const hints = (tw.hints ?? []).filter((_, i) => i !== index);
    tw.hints = hints.length ? hints : undefined;
  });
}

export function clearShapeHints() {
  withTween((tw) => {
    delete tw.hints;
  });
}

/**
 * Pair up start/end outline nodes by nearest distance, which is what the hint
 * tool does by hand: builds up to `count` conflict-free [from, to] pairs.
 */
export function autoShapeHints(count = 4) {
  const st = getState();
  const layer = activeLayer();
  if (!layer) return toast("Select a shape-tween layer first");
  const kf = keyAt(layer, st.frame);
  const nk = kf ? nextKeyframe(layer, kf) : null;
  if (!kf?.tween || kf.tween.kind !== "shape" || !nk) {
    return toast("Put the playhead on a shape tween to auto-generate hints");
  }
  const shapeA = kf.objs.find(isNodeShape);
  const shapeB = nk.objs.find(isNodeShape);
  if (!shapeA || !shapeB) return toast("Shape tweens need path nodes at both ends");
  const pairs: { a: number; b: number; d: number }[] = [];
  shapeA.nodes.forEach((p, i) => {
    shapeB.nodes.forEach((q, j) => pairs.push({ a: i, b: j, d: Math.hypot(p.x - q.x, p.y - q.y) }));
  });
  pairs.sort((p, q) => p.d - q.d);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const hints: [number, number][] = [];
  for (const p of pairs) {
    if (hints.length >= Math.max(1, Math.min(count, shapeA.nodes.length, shapeB.nodes.length))) break;
    if (usedA.has(p.a) || usedB.has(p.b)) continue;
    usedA.add(p.a);
    usedB.add(p.b);
    hints.push([p.a, p.b]);
  }
  withTween((tw) => {
    tw.hints = hints.length ? hints : undefined;
  });
  toast(hints.length ? `Added ${hints.length} shape hints` : "No hints could be matched");
}

/** Any object that carries an editable node ring (used by shape hints). */
export function isNodeShape(o: Obj): o is Extract<Obj, { kind: "path" }> {
  return o.kind === "path";
}

function nextKeyframe(l: Layer, k: Keyframe): Keyframe | null {
  return l.keys.find((x) => x.start === k.start + k.len) ?? null;
}

/** Frames holding any property key for every property of the selection. */
export function propKeyFrames(): number[] {
  return Array.from(new Set(propTracks().flatMap((t) => t.keys.map((k) => k.frame)))).sort((a, b) => a - b);
}

// ------------------------------------------------------------------ motion presets
export function motionPresets(): MotionPreset[] {
  return getState().doc.presets ?? [];
}

export function applyMotionPreset(id: string) {
  const preset = motionPresets().find((p) => p.id === id);
  if (!preset) return;
  mutateLayers("Apply Motion Preset", (layers) => {
    const st = getState();
    const layer = layers.find((l) => l.id === st.activeLayerId);
    if (!layer) return;
    const kf = keyAt(layer, st.frame);
    if (!kf) return;
    kf.tween = clone(preset.tween);
    const obj = kf.objs[0];
    if (obj && preset.propKeys && Object.keys(preset.propKeys).length) {
      const tracks: Record<string, PropKey[]> = {};
      for (const [prop, keys] of Object.entries(preset.propKeys)) {
        if (!keys?.length) continue;
        tracks[prop] = keys.map((k) => ({ frame: kf.start + k.frame, value: k.value }));
      }
      kf.propKeys = { ...(kf.propKeys ?? {}), [obj.id]: tracks };
    }
  });
  toast(`Applied preset “${preset.name}”.`);
}

export function saveMotionPreset(name: string, category: string) {
  const s = getState();
  const layer = activeLayer();
  if (!layer) return;
  const kf = keyAt(layer, s.frame);
  if (!kf?.tween) {
    toast("Add a tween to the current keyframe before saving a preset.");
    return;
  }
  const obj = kf.objs[0];
  const preset: MotionPreset = {
    id: uid("preset"),
    name: name.trim() || "Untitled preset",
    category: category.trim() || "Custom",
    tween: clone(kf.tween),
    propKeys: obj ? (clone(kf.propKeys?.[obj.id] ?? {}) as MotionPreset["propKeys"]) : undefined,
  };
  mutate("Save Motion Preset", (d) => {
    d.presets = [...(d.presets ?? []), preset];
  });
  toast(`Saved motion preset “${preset.name}”.`);
}

export function deleteMotionPreset(id: string) {
  mutate("Delete Motion Preset", (d) => {
    d.presets = (d.presets ?? []).filter((p) => p.id !== id);
  });
}

export function exportMotionPresets() {
  const data = JSON.stringify({ format: "anistudio-motion-presets", v: 1, presets: motionPresets() }, null, 2);
  downloadBlob(new Blob([data], { type: "application/json" }), "motion-presets.json");
}

export async function importMotionPresets(file: File) {
  try {
    const parsed = JSON.parse(await file.text()) as { presets?: MotionPreset[] };
    if (!Array.isArray(parsed.presets)) throw new Error("no presets array");
    const clean = parsed.presets.filter((p) => p && typeof p.name === "string" && p.tween && typeof p.tween.kind === "string");
    if (!clean.length) throw new Error("no valid presets");
    mutate("Import Motion Presets", (d) => {
      d.presets = [...(d.presets ?? []), ...clean.map((p) => ({ ...p, id: uid("preset") }))];
    });
    toast(`Imported ${clean.length} motion preset${clean.length === 1 ? "" : "s"}.`);
  } catch (e) {
    toast(`Preset import failed: ${(e as Error).message}`);
  }
}

// ------------------------------------------------------------------ camera
export function ensureCameraLayer(): Layer | null {
  const s = getState();
  const existing = cameraLayer(s.doc);
  if (existing) return existing;
  if (s.editStack.length) {
    toast("Exit symbol editing to add a camera layer.");
    return null;
  }
  const layer = mkLayer("Camera", "camera", Math.max(1, curLength(s)));
  layer.color = "#ff7bd5";
  mutate("Add Camera Layer", (d) => {
    d.layers.unshift(layer);
    d.camera = d.camera ?? mkCamera(d.w, d.h);
  });
  set({ activeLayerId: layer.id, show: { ...getState().show, camera: true } });
  return layer;
}

export function deleteCameraLayer() {
  const layer = cameraLayer(getState().doc);
  if (!layer) return;
  mutate("Delete Camera Layer", (d) => {
    d.layers = d.layers.filter((l) => l.id !== layer.id);
  });
}

export function cameraState(): CameraState {
  const s = getState();
  return cameraAt(s.doc, s.frame) ?? defaultCamera(s.doc);
}

export function setCamera(patch: Partial<CameraState>, key = false) {
  const s = getState();
  const cam = { ...cameraState(), ...patch };
  if (!key) {
    mutate("Camera", (d) => {
      const scene = d.scenes?.find((sc) => sc.id === d.activeSceneId);
      if (scene) scene.camera = cam;
      else d.camera = cam;
    });
    return;
  }
  const layer = cameraLayer(s.doc) ?? ensureCameraLayer();
  if (!layer) return;
  mutateLayers("Camera Key", (layers) => {
    const l = layers.find((it) => it.id === layer.id);
    if (!l) return;
    let kf = keyAt(l, s.frame);
    if (!kf) {
      kf = mkKeyframe(s.frame, 1);
      l.keys.push(kf);
      l.keys.sort((a, b) => a.start - b.start);
    }
    const tracks = (kf.propKeys ??= {});
    const camTracks = (tracks.camera ??= {}) as unknown as Record<string, PropKey[]>;
    const put = (k: string, v: number) => {
      const list = (camTracks[k] ?? []).filter((pk) => pk.frame !== s.frame);
      list.push({ frame: s.frame, value: v });
      camTracks[k] = list.sort((a, b) => a.frame - b.frame);
    };
    put("camX", cam.x);
    put("camY", cam.y);
    put("camZoom", cam.zoom);
    put("camRot", cam.rot);
  });
}

export function clearCameraKeys() {
  const layer = cameraLayer(getState().doc);
  if (!layer) return;
  mutate("Clear Camera Keys", (d) => {
    const l = d.layers.find((it) => it.id === layer.id);
    if (!l) return;
    for (const kf of l.keys) {
      if (kf.propKeys) delete (kf.propKeys as Record<string, unknown>).camera;
    }
  });
}

// ------------------------------------------------------------------ rigging & IK
export function rigBones(): Bone[] {
  return getState().doc.rig?.bones ?? [];
}

function ensureRig(d: Doc) {
  if (!d.rig) d.rig = { bones: [], poses: [], ikTargetBoneId: null, ikTarget: { x: d.w / 2, y: d.h / 2 } };
  return d.rig;
}

export function addRootBone() {
  const sel = selectedObjs()[0];
  let newId = "";
  mutate("Add Bone", (d) => {
    const rig = ensureRig(d);
    const bone = mkBone({
      name: `Bone ${rig.bones.length + 1}`,
      x: sel ? sel.x : d.w / 2,
      y: sel ? sel.y + 40 : d.h / 2,
      angle: -90,
      length: 90,
    });
    newId = bone.id;
    rig.bones.push(bone);
    rig.ikTargetBoneId = bone.id;
  });
  if (newId) set({ boneId: newId, show: { ...getState().show, bones: true } });
}

export function addChildBone(parentId: string) {
  const rig = getState().doc.rig;
  if (!rig) return;
  const joint = solveFK(rig.bones).find((j) => j.bone.id === parentId);
  if (!joint) return;
  let newId = "";
  mutate("Add Child Bone", (d) => {
    const r = ensureRig(d);
    const parent = r.bones.find((b) => b.id === parentId);
    if (!parent) return;
    const child = mkBone({
      name: `${parent.name}.child`,
      parentId,
      x: joint.endX,
      y: joint.endY,
      angle: 35,
      length: Math.max(20, parent.length * 0.8),
    });
    newId = child.id;
    r.bones.push(child);
    r.ikTargetBoneId = child.id;
  });
  if (newId) set({ boneId: newId });
}

export function updateBone(id: string, patch: Partial<Bone>) {
  mutate("Edit Bone", (d) => {
    const b = d.rig?.bones.find((it) => it.id === id);
    if (b) Object.assign(b, patch);
  });
}

export function deleteBone(id: string) {
  mutate("Delete Bone", (d) => {
    if (!d.rig) return;
    const doomed = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of d.rig.bones) {
        if (b.parentId && doomed.has(b.parentId) && !doomed.has(b.id)) {
          doomed.add(b.id);
          grew = true;
        }
      }
    }
    d.rig.bones = d.rig.bones.filter((b) => !doomed.has(b.id));
    d.rig.poses = d.rig.poses.map((p) => {
      const angles = { ...p.angles };
      doomed.forEach((bid) => delete angles[bid]);
      return { ...p, angles };
    });
    if (d.rig.ikTargetBoneId && doomed.has(d.rig.ikTargetBoneId)) d.rig.ikTargetBoneId = null;
  });
  if (getState().boneId === id) set({ boneId: null });
}

export function bindSelectionToBone(boneId: string) {
  const s = getState();
  const ids = s.selIds;
  if (!ids.length) {
    toast("Select artwork on the stage first, then bind it to a bone.");
    return;
  }
  const joint = s.doc.rig ? solveFK(bonesAtFrame(s.doc.rig, s.frame)).find((j) => j.bone.id === boneId) : null;
  mutateLayers("Bind to Bone", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const res = resolveLayer(l, s.frame);
      if (!res || !res.objs.some((o) => ids.includes(o.id))) continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (!ids.includes(o.id)) continue;
        if (joint && !o.boneId) {
          const a = (-joint.worldAngle * Math.PI) / 180;
          const dx = o.x - joint.x;
          const dy = o.y - joint.y;
          o.x = Math.cos(a) * dx - Math.sin(a) * dy;
          o.y = Math.sin(a) * dx + Math.cos(a) * dy;
          o.rot -= joint.worldAngle;
        }
        o.boneId = boneId;
      }
    }
  });
  toast("Bound selection to bone — pose the rig to animate it.");
}

export function unbindSelection() {
  const s = getState();
  if (!s.selIds.length) return;
  mutateLayers("Unbind from Bone", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      for (const kf of l.keys) for (const o of kf.objs) if (s.selIds.includes(o.id)) delete o.boneId;
    }
  });
}

export function boundBoneList(): { bone: Bone; bound: number }[] {
  const s = getState();
  const counts = new Map<string, number>();
  for (const l of curLayers(s)) {
    if (l.type === "audio") continue;
    const res = resolveLayer(l, s.frame);
    for (const o of res?.objs ?? []) if (o.boneId) counts.set(o.boneId, (counts.get(o.boneId) ?? 0) + 1);
  }
  return (s.doc.rig?.bones ?? []).map((bone) => ({ bone, bound: counts.get(bone.id) ?? 0 }));
}

/** CCD IK so the selected bone's tip reaches (x, y). */
export function solveIK(x: number, y: number) {
  const s = getState();
  const rig = s.doc.rig;
  if (!rig || !s.boneId) return;
  const chain = chainTo(rig.bones, s.boneId);
  if (!chain.length) return;
  const solved = solveCCD(rig.bones, chain, x, y);
  mutate("IK Solve", (d) => {
    if (!d.rig) return;
    for (const b of solved) {
      const target = d.rig.bones.find((it) => it.id === b.id);
      if (target) target.angle = b.angle;
    }
    d.rig.ikTarget = { x, y };
    d.rig.ikTargetBoneId = s.boneId;
  });
}

export function poseRig(name?: string) {
  const s = getState();
  const rig = s.doc.rig;
  if (!rig?.bones.length) return;
  const angles: Record<string, number> = {};
  for (const b of bonesAtFrame(rig, s.frame)) angles[b.id] = b.angle;
  const pose: RigPose = {
    id: uid("pose"), name: name?.trim() || `Pose ${rig.poses.length + 1}`, frame: s.frame, angles,
  };
  mutate("Capture Pose", (d) => {
    if (!d.rig) return;
    const existing = d.rig.poses.find((p) => p.frame === s.frame);
    if (existing) Object.assign(existing, { angles, name: pose.name });
    else d.rig.poses = [...d.rig.poses, pose].sort((a, b) => a.frame - b.frame);
  });
  toast(`Pose “${pose.name}” keyed at frame ${s.frame + 1}.`);
}

export function applyPose(id: string) {
  const pose = getState().doc.rig?.poses.find((p) => p.id === id);
  if (!pose) return;
  mutate("Apply Pose", (d) => {
    if (!d.rig) return;
    for (const b of d.rig.bones) {
      const a = pose.angles[b.id];
      if (a !== undefined) b.angle = a;
    }
  });
}

export function deletePose(id: string) {
  mutate("Delete Pose", (d) => {
    if (d.rig) d.rig.poses = d.rig.poses.filter((p) => p.id !== id);
  });
}

export function rigPoses(): RigPose[] {
  return getState().doc.rig?.poses ?? [];
}

// ------------------------------------------------------------------ filters & blend
export const FILTER_KINDS: { kind: FilterDef["kind"]; label: string }[] = [
  { kind: "blur", label: "Blur" },
  { kind: "contrast", label: "Contrast" },
  { kind: "saturate", label: "Saturation" },
  { kind: "hue", label: "Hue shift" },
  { kind: "sepia", label: "Sepia" },
  { kind: "grayscale", label: "Grayscale" },
  { kind: "brightness", label: "Brightness" },
  { kind: "inner-glow", label: "Glow (approx.)" },
  { kind: "inner-shadow", label: "Shadow (approx.)" },
];

function eachSelectedObj(fn: (o: Obj) => void) {
  const s = getState();
  if (!s.selIds.length) return;
  mutateLayers("Filter", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) if (s.selIds.includes(o.id)) fn(o);
    }
  });
}

export function addFilter(kind: FilterDef["kind"]) {
  const def: FilterDef = {
    kind,
    amount: kind === "blur" ? 4 : kind === "hue" ? 30 : kind.includes("glow") || kind.includes("shadow") ? 8 : 20,
    color: kind.includes("glow") ? "#6d7cff" : "#000000",
    on: true,
  };
  eachSelectedObj((o) => {
    o.filters = [...(o.filters ?? []), { ...def }];
  });
}

export function updateFilter(index: number, patch: Partial<FilterDef>) {
  eachSelectedObj((o) => {
    if (!o.filters?.[index]) return;
    o.filters[index] = { ...o.filters[index], ...patch };
  });
}

export function removeFilter(index: number) {
  eachSelectedObj((o) => {
    if (o.filters) o.filters = o.filters.filter((_, i) => i !== index);
  });
}

export function moveFilter(index: number, dir: -1 | 1) {
  eachSelectedObj((o) => {
    if (!o.filters) return;
    const next = index + dir;
    if (next < 0 || next >= o.filters.length) return;
    const arr = [...o.filters];
    [arr[index], arr[next]] = [arr[next], arr[index]];
    o.filters = arr;
  });
}

// ------------------------------------------------------------------ frame picker
export function setInstanceFrame(symbolId: string, frame: number) {
  const s = getState();
  if (!s.selIds.length) {
    toast("Select a symbol instance on the stage first.");
    return;
  }
  mutateLayers("Frame Picker", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      for (const kf of l.keys) {
        for (const o of kf.objs) {
          if (!s.selIds.includes(o.id) || o.kind !== "symbol" || o.symbolId !== symbolId) continue;
          o.first = Math.max(0, Math.round(frame));
        }
      }
    }
  });
}

// ------------------------------------------------------------------ scripts
export function setFrameScript(code: string) {
  const s = getState();
  mutateLayers("Frame Script", (layers) => {
    const l = layers.find((it) => it.id === s.activeLayerId);
    if (!l) return;
    const kf = keyAt(l, s.frame);
    if (kf) kf.script = code;
  });
}

export function frameScript(): string {
  const s = getState();
  const l = s.doc.layers.find((it) => it.id === s.activeLayerId);
  return l ? (keyAt(l, s.frame)?.script ?? "") : "";
}

export function setObjectScript(code: string) {
  const s = getState();
  if (!s.selIds.length) {
    toast("Select an object first.");
    return;
  }
  mutateLayers("Object Script", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      for (const kf of l.keys) for (const o of kf.objs) if (s.selIds.includes(o.id)) o.script = code;
    }
  });
}

export function objectScript(): string {
  return firstSelected()?.script ?? "";
}

export function setDocScript(name: string, code: string) {
  mutate("Document Script", (d) => {
    d.scripts = { ...(d.scripts ?? {}), [name]: code };
  });
}

export function deleteDocScript(name: string) {
  mutate("Delete Document Script", (d) => {
    if (!d.scripts) return;
    const next = { ...d.scripts };
    delete next[name];
    d.scripts = next;
  });
}

export function checkScript(code: string): string | null {
  return checkSyntax(code);
}

export function runFrameScript() {
  const code = frameScript();
  if (!code.trim()) {
    toast("No frame script on this keyframe.");
    return;
  }
  const err = checkSyntax(code);
  if (err) {
    toast(`Syntax error: ${err}`);
    return;
  }
  const s = getState();
  const result = runScript(code, {
    play: () => set({ playing: true }),
    stop: () => set({ playing: false }),
    gotoFrame: (n) => set({ frame: Math.max(0, Math.min(curLength(getState()) - 1, n)) }),
    gotoLabel: (label) => {
      for (const l of s.doc.layers) {
        const k = l.keys.find((it) => it.label === label);
        if (k) {
          set({ frame: k.start });
          return;
        }
      }
    },
  });
  if (!result.ok) toast(`Script error: ${result.error}`);
  else toast(result.logs.length ? result.logs.join(" · ").slice(0, 180) : "Frame script ran.");
}

// ------------------------------------------------------------------ accessibility
export function setA11y(patch: Partial<A11yMeta>) {
  const s = getState();
  if (!s.selIds.length) {
    toast("Select an object to edit accessibility settings.");
    return;
  }
  mutateLayers("Accessibility", (layers: Layer[]) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (!s.selIds.includes(o.id)) continue;
        o.a11y = { label: "", description: "", hidden: false, tabIndex: 0, ...(o.a11y ?? {}), ...patch };
      }
    }
  });
}

export function selectionA11y(): A11yMeta | null {
  return firstSelected()?.a11y ?? null;
}

// ------------------------------------------------------------------ image trace
export interface TraceApplyOptions extends TraceOptions {
  name?: string;
}

export async function traceImageToVector(assetId: string | null, file: File | null, opts: TraceApplyOptions, previewOnly = false) {
  const data = file ? await readDataUrl(file) : assetId ? getImageData(assetId) : null;
  if (!data) {
    toast("Tracing failed: no bitmap selected.");
    return null;
  }
  const img = await waitImage(data);
  if (!img) {
    toast("Tracing failed: the bitmap could not be decoded.");
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const traced = traceImage(pixels, canvas.width, canvas.height, opts);
  if (previewOnly) return { canvas, count: traced.length, traced };
  if (!traced.length) {
    toast("Trace produced no paths — try lowering the threshold or detail.");
    return null;
  }
  const s = getState();
  if (file) await registerImage(`trace-${uid("img")}`, opts.name ?? file.name, data);
  const scale = Math.min(s.doc.w / canvas.width, s.doc.h / canvas.height, 1) * 0.8;
  const objs: Obj[] = traced.map((t) => {
    const p = mkPath(s.doc.w / 2, s.doc.h / 2, t.nodes.map((n) => ({ ...n })), t.closed, {
      fill: "#1b1b1f",
      stroke: null,
      sw: 1,
      sx: scale,
      sy: scale,
    });
    return p;
  });
  mutateLayers(`Image Trace (${objs.length} paths)`, (layers) => {
    const layer = layers.find((l) => l.id === getState().activeLayerId) ?? layers[0];
    if (!layer) return;
    const kf = layer.keys[0];
    if (kf) kf.objs.push(...objs);
  });
  toast(`Traced ${objs.length} vector path${objs.length === 1 ? "" : "s"}.`);
  return { canvas, count: objs.length, traced };
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read file"));
    r.readAsDataURL(file);
  });
}

function waitImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// ------------------------------------------------------------------ scenes & document
export function setSceneProps(id: string, patch: Partial<Scene>) {
  mutate("Scene Settings", (d) => {
    const sc = d.scenes?.find((it) => it.id === id);
    if (sc) Object.assign(sc, patch);
  });
}

export function moveSceneTo(id: string, index: number) {
  mutate("Reorder Scenes", (d) => {
    if (!d.scenes) return;
    const from = d.scenes.findIndex((sc) => sc.id === id);
    if (from < 0) return;
    const [sc] = d.scenes.splice(from, 1);
    d.scenes.splice(Math.max(0, Math.min(d.scenes.length, index)), 0, sc);
  });
}

export function setDocMeta(patch: Partial<DocMeta>) {
  mutate("Document Settings", (d) => {
    d.meta = {
      units: "px", resolution: 72, transparent: false, orientation: d.w >= d.h ? "landscape" : "portrait",
      loop: true, defaultLayerType: "normal", defaultSymbolType: "movieclip", exportScale: 1,
      colorProfile: "sRGB", createdAt: new Date().toISOString(),
      modifiedAt: new Date().toISOString(), author: "",
      ...(d.meta ?? {}), ...patch,
    };
  });
}

export function clearWorkArea() {
  mutate("Clear Work Area", (d) => { d.workArea = null; });
}

export function setWorkArea(start: number, end: number) {
  mutate("Work Area", (d) => {
    d.workArea = { start: Math.max(0, Math.min(start, end)), end: Math.max(start, end) };
  });
}

// ------------------------------------------------------------------- lip sync
/** Simple mouth artwork per viseme, drawn around the origin so instances place cleanly. */
function mouthArt(v: Viseme): Obj[] {
  const line = (w: number, h: number) => mkOval(0, 0, w, h, { fill: null, stroke: "#241a1a", sw: 3, strokeStyle: { width: 3, cap: "round" } as StrokeStyle });
  const lip = (w: number, h: number, fill = "#7a2b2b") => mkOval(0, 0, w, h, { fill });
  switch (v) {
    case "AI": return [lip(56, 44), mkOval(0, 0, 40, 26, { fill: "#20100f" })];
    case "E": return [lip(50, 30), mkOval(0, 0, 38, 12, { fill: "#20100f" })];
    case "O": return [lip(34, 38), mkOval(0, 0, 20, 22, { fill: "#20100f" })];
    case "U": return [lip(24, 26), mkOval(0, 0, 12, 14, { fill: "#20100f" })];
    case "MBP": return [lip(46, 12), line(46, 1)];
    case "FV": return [lip(46, 20), mkRect(0, -4, 34, 5, { fill: "#f6f2ea" }), line(40, 4)];
    case "L": return [lip(40, 28), mkOval(0, 2, 30, 14, { fill: "#20100f" }), mkRect(0, -6, 12, 10, { fill: "#c4566a" })];
    case "WQ": return [lip(20, 22), line(16, 10)];
    case "ETC": return [lip(38, 22), mkOval(0, 0, 26, 10, { fill: "#20100f" })];
    default: return [mkPath(0, 0, [{ x: -22, y: 0, ix: -8, iy: -6, ox: 8, oy: -6 }, { x: 22, y: 0, ix: -8, iy: 6, ox: 8, oy: 6 }], true, { fill: "#7a2b2b" })];
  }
}

/** Create one graphic symbol per viseme ("Mouth AI" … "Mouth REST"). */
export function createMouthSymbols() {
  const created: string[] = [];
  mutate("Create Mouth Symbols", (d) => {
    for (const v of VISEMES) {
      const name = `Mouth ${v}`;
      if (Object.values(d.symbols).some((sym) => sym.name === name)) continue;
      const sym = mkSymbol(name, "graphic");
      sym.layers[0].keys[0].objs = mouthArt(v);
      d.symbols[sym.id] = sym;
      created.push(name);
    }
  });
  toast(created.length ? `Created ${created.length} mouth symbols` : "Mouth symbols already exist");
}

function visemeSymbolMap(doc: Doc): Record<string, string> {
  const map: Record<string, string> = {};
  for (const sym of Object.values(doc.symbols)) {
    const m = /mouth\s*[·-]?\s*(AI|E|O|U|MBP|FV|L|WQ|ETC|REST)$/i.exec(sym.name.trim());
    if (m) map[m[1].toUpperCase()] = sym.id;
  }
  return map;
}

/** Audio clips that lip-sync can listen to, in timeline order. */
export function audioClipsInDoc(): { layerId: string; clip: AudioClip; buffer: AudioBuffer | null }[] {
  const s = getState();
  const out: { layerId: string; clip: AudioClip; buffer: AudioBuffer | null }[] = [];
  for (const l of s.doc.layers) {
    if (l.type !== "audio") continue;
    for (const c of l.clips) out.push({ layerId: l.id, clip: c, buffer: getSound(c.soundId)?.buffer ?? null });
  }
  return out.sort((a, b) => a.clip.start - b.clip.start);
}

/** Analyse the chosen (or first) audio clip; results land in `lipTrack`. */
export function lipSyncAnalyse(soundId?: string) {
  const s = getState();
  const clips = audioClipsInDoc();
  if (!clips.length) return toast("Add an audio clip to the timeline first");
  const pick = (soundId ? clips.find((c) => c.clip.soundId === soundId) : clips[0]) ?? clips[0];
  const buf = pick.buffer;
  if (!buf) return toast("That clip is still decoding — try again in a moment");
  const track = analyzeVisemes(buf.getChannelData(0), buf.sampleRate, {
    fps: s.doc.fps,
    floor: 0.05,
    hold: 2,
    minRun: 2,
  });
  const offset = Math.round(pick.clip.start - (pick.clip.inPoint ?? 0) * s.doc.fps);
  const shifted = track.map((t) => ({ ...t, frame: t.frame + offset })).filter((t) => t.frame >= 0);
  const runs = visemeRuns(shifted);
  set({ lipTrack: shifted, lipClipId: pick.clip.id });
  toast(`Analysed ${pick.clip.id.slice(0, 4)}… → ${runs.length} visemes over ${shifted.length} frames`);
}

export function clearLipTrack() {
  set({ lipTrack: null, lipClipId: null });
}

/** Build a "Lip Sync" layer of symbol instances from the analysed track. */
export function lipSyncGenerate(anchor?: { x: number; y: number; sx: number; sy: number }) {
  const s = getState();
  const track = s.lipTrack;
  if (!track || !track.length) return toast("Analyse an audio clip first");
  let map = visemeSymbolMap(s.doc);
  if (!Object.keys(map).length) {
    createMouthSymbols();
    map = visemeSymbolMap(getState().doc);
  }
  const runs = visemeRuns(track);
  const place = anchor ?? { x: s.doc.w / 2, y: s.doc.h / 2, sx: 1, sy: 1 };
  const total = runs.reduce((n, r) => Math.max(n, r.start + r.len), 1);
  mutateLayers("Generate Lip Sync", (layers, d) => {
    // replace a previous generated layer so re-running is idempotent
    const old = layers.findIndex((l) => l.name === LIP_LAYER_NAME);
    if (old >= 0) layers.splice(old, 1);
    const layer = mkLayer(LIP_LAYER_NAME, "normal", Math.max(total, 1), layers.length);
    layer.keys = [];
    let placed = 0;
    for (const run of runs) {
      const symId = map[run.viseme];
      if (!symId) continue;
      const inst = mkSymbolInstance(place.x, place.y, symId);
      inst.sx = place.sx;
      inst.sy = place.sy;
      layer.keys.push(mkKeyframe(run.start, run.len, [inst]));
      placed++;
    }
    if (!layer.keys.length) return;
    const audioIdx = layers.findIndex((l) => l.id === s.lipClipId || (l.type === "audio" && l.clips.some((c) => c.id === s.lipClipId)));
    layers.splice(audioIdx >= 0 ? audioIdx : 0, 0, layer);
    void d;
  });
  const made = getState().doc.layers.find((l) => l.name === LIP_LAYER_NAME);
  set({ activeLayerId: made?.id ?? s.activeLayerId, lipTrack: null, lipClipId: null });
  toast(`Lip sync layer built from ${runs.length} visemes`);
}

export function clearLipSync() {
  mutateLayers("Clear Lip Sync", (layers) => {
    for (let i = layers.length - 1; i >= 0; i--) if (layers[i].name === LIP_LAYER_NAME) layers.splice(i, 1);
  });
  toast("Removed generated lip-sync layer");
}

// ----------------------------------------------------------------- soft skin
/** World-space pose of every bone at the playhead. */
function currentPoses() {
  const s = getState();
  const rig = s.doc.rig;
  if (!rig?.bones.length) return [];
  return restFromJoints(solveFK(bonesAtFrame(rig, s.frame)));
}

/** Bind the selected paths to the skeleton with distance-based node weights. */
export function bindSoftSkin(falloff = 2) {
  const s = getState();
  const poses = currentPoses();
  if (!poses.length) return toast("Add a bone to the rig first");
  const paths = selectedObjs(s).filter((o): o is PathObj => o.kind === "path" && o.nodes.length > 1);
  if (!paths.length) return toast("Select a path with at least two nodes");
  let bound = 0;
  mutateLayers("Bind Soft Skin", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.kind !== "path" || !paths.some((p) => p.id === o.id)) continue;
        const M = objMatrix(o);
        const world = o.nodes.map((n) => {
          const p = apply(M, n.x, n.y);
          return { x: p[0], y: p[1] };
        });
        const w = computeWeights(world, poses, { falloff });
        if (!w.length) continue;
        o.skin = smoothWeights(makeBinds(w, poses), true, 1);
        bound++;
      }
    }
  });
  if (bound) {
    set({ weightPaint: true });
    toast(`Soft-bound ${bound} path${bound > 1 ? "s" : ""} to ${poses.length} bones — paint weights on stage`);
  }
}

export function unbindSoftSkin() {
  const s = getState();
  mutateLayers("Unbind Soft Skin", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) if (o.id && s.selIds.includes(o.id)) delete o.skin;
    }
  });
  set({ weightPaint: false });
  toast("Soft skin removed");
}

/** Smooth (blur) the stored weights a few more times. */
export function smoothSoftSkin(iterations = 1) {
  const s = getState();
  mutateLayers("Smooth Weights", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.kind !== "path" || !o.skin?.length || !s.selIds.includes(o.id)) continue;
        o.skin = smoothWeights(o.skin, true, iterations);
      }
    }
  });
}

/**
 * Paint one node's weight for a bone (0..1) and renormalise the rest, so the
 * blend always stays a partition of unity.
 */
export function paintSkinWeight(objId: string, nodeIndex: number, boneId: string, value: number) {
  const s = getState();
  const clamped = Math.max(0, Math.min(1, value));
  mutateLayers("Paint Weights", (layers) => {
    for (const l of layers) {
      if (l.type === "audio") continue;
      const kf = editableKeyframe(l, s.frame);
      for (const o of kf.objs) {
        if (o.id !== objId || o.kind !== "path" || !o.skin?.length) continue;
        const bind = o.skin.find((b) => b.boneId === boneId);
        if (!bind) continue;
        bind.weights[nodeIndex] = clamped;
        const rest = o.skin.filter((b) => b !== bind);
        const other = rest.reduce((sum, b) => sum + (b.weights[nodeIndex] ?? 0), 0);
        if (rest.length && other > 1e-4) {
          const scale = (1 - clamped) / other;
          for (const b of rest) b.weights[nodeIndex] = (b.weights[nodeIndex] ?? 0) * scale;
        }
      }
    }
  });
}

export function toggleWeightPaint() {
  set({ weightPaint: !getState().weightPaint });
}

/** Weights of the selected path, for the rig panel readout. */
export function skinSummary(): { objId: string; bones: string[]; nodes: number; painted: number } | null {
  const s = getState();
  const o = selectedObjs(s).find((x) => x.kind === "path" && x.skin?.length);
  if (!o || o.kind !== "path" || !o.skin) return null;
  const painted = o.nodes.filter((_, i) => o.skin!.some((b) => (b.weights[i] ?? 0) > 0.01)).length;
  return { objId: o.id, bones: o.skin.map((b) => s.doc.rig?.bones.find((x) => x.id === b.boneId)?.name ?? "?"), nodes: o.nodes.length, painted };
}
