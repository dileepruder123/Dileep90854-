import { useSyncExternalStore } from "react";
import type { Doc, Fill, Keyframe, Layer, Obj } from "./model/types";
import { demoDoc, makeDoc, mkLayer, uid } from "./model/factory";
import type { Scene } from "./model/types";
import { normalizeScenes, syncActiveScene } from "./model/scenes";
import { sceneLength, sequencePlan } from "./engine/scenes";
import { buildSceneFile, parseSceneFile, remapSceneFile } from "./io/sceneFile";
import { getImageData, getSoundData } from "./engine/assets";
import { resolveLayer, timelineLength } from "./engine/timeline";
import { applyRigToObjs } from "./engine/rig";
import { getPrefs } from "./prefs";

export type ToolId =
  | "select" | "subselect" | "transform" | "lasso" | "pen" | "pencil" | "brush" | "line" | "rect" | "oval"
  | "star" | "text" | "bucket" | "ink" | "eyedropper" | "eraser" | "hand" | "zoom"
  | "polylasso" | "pivot" | "bitmapselect";

export interface ToolOpts {
  radius: number;
  ovalStart: number;
  ovalEnd: number;
  sides: number;
  star: boolean;
  depth: number;
  inner: number;
  brushSize: number;
  brushMode: "classic" | "fluid";
  brushTaper: number; // 0-100: how far the ends taper to a point
  brushPressure: boolean; // honour stylus pressure when available
  brushSmoothing: number; // 0-100: width smoothing strength
  smooth: "smooth" | "straighten" | "ink";
  eraserMode: "objects" | "fills" | "lines" | "selected";
  eraserSize: number;
  brushSpacing: number; // % of brush size between stamps (1-200)
  bucketTolerance: number; // 0..255 colour distance for the flood fill
  bucketGap: number; // px of gap the bucket closes before filling
  bucketExpand: number; // px the filled region grows afterwards
}

export interface SelFrames {
  l0: number;
  l1: number;
  f0: number;
  f1: number;
}

export interface Workspace {
  timelineH: number;
  rightW: number;
  showTimeline: boolean;
  showRight: boolean;
  showTools: boolean;
  showPanel2: boolean;
  tab1: "properties" | "library";
  tab2:
    | "color" | "swatches" | "align" | "transform" | "history" | "scenes"
    | "motion" | "rig" | "camera" | "frames" | "filters" | "scripts" | "warp" | "lipsync" | "trace" | "a11y" | "view"
    | "diagnostics";
  // Panel docking: the secondary panel stack lives in the right column (default)
  // or as its own column to the left of the stage, with its own width.
  panel2Dock?: "right" | "left";
  panel2W?: number;
}

export const WORKSPACES: Record<string, Workspace> = {
  Essentials: { timelineH: 230, rightW: 290, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "properties", tab2: "color" },
  Animator: { timelineH: 320, rightW: 270, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "properties", tab2: "history" },
  Designer: { timelineH: 150, rightW: 320, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "properties", tab2: "color" },
  Classic: { timelineH: 260, rightW: 270, showTimeline: true, showRight: true, showTools: true, showPanel2: false, tab1: "library", tab2: "color" },
  "Stage Only": { timelineH: 200, rightW: 280, showTimeline: false, showRight: false, showTools: true, showPanel2: false, tab1: "properties", tab2: "color" },
  "Character Rigging": { timelineH: 250, rightW: 320, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "properties", tab2: "rig" },
  "Character Animation": { timelineH: 260, rightW: 320, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "properties", tab2: "lipsync" },
  "Motion Graphics": { timelineH: 340, rightW: 300, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "library", tab2: "motion" },
  Audio: { timelineH: 300, rightW: 280, showTimeline: true, showRight: true, showTools: true, showPanel2: true, tab1: "properties", tab2: "lipsync" },
};

export interface ViewOpts {
  pasteboard: string; // colour behind the stage
  snapTol: number; // snapping distance in screen pixels
  quality: "full" | "outline"; // full colour vs outline (wireframe) view
  guideLock: boolean; // block dragging/clearing all guides
  units: "px" | "in" | "cm" | "mm"; // ruler units
  showGuides: boolean;
}

export interface S {
  screen: "start" | "editor";
  docOpen: boolean;
  doc: Doc;
  hist: { doc: Doc; label: string }[];
  histIdx: number;
  savedDoc: Doc | null;
  tool: ToolId;
  toolOpts: ToolOpts;
  fill: Fill;
  stroke: string | null;
  sw: number;
  colorTarget: "fill" | "stroke";
  frame: number;
  activeLayerId: string;
  selIds: string[];
  selFrames: SelFrames | null;
  editStack: string[];
  editFrames: number[];
  playing: boolean;
  loop: boolean;
  mute: boolean;
  onion: {
    on: boolean; before: number; after: number; outline: boolean;
    colorBefore?: string; colorAfter?: string; opacity?: number;
  };
  view: { zoom: number; ox: number; oy: number };
  fitTick: number;
  fitMode: "stage" | "selection";
  viewOpts: ViewOpts;
  show: {
    rulers: boolean; grid: boolean; guides: boolean;
    snapGrid: boolean; snapGuides: boolean; snapObjects: boolean;
    camera: boolean; bones: boolean; safe: boolean;
  };
  boneId: string | null; // selected rig bone
  onionMode: "all" | "selected"; // onion skin scope
  ws: Workspace;
  wsName: string;
  modal: string | null;
  modalData: unknown;
  clipObjs: Obj[];
  clipFrames: { rows: Keyframe[][]; span: number } | null;
  toast: { msg: string; id: number } | null;
  libSel: string | null;
  shortcuts: Record<string, string>;
  editingText: string | null;
  lipTrack: import("./engine/lipsync").VisemeFrame[] | null; // last lip-sync analysis
  lipClipId: string | null; // audio clip the track came from
  warpEdit: boolean; // stage is showing/editing the Asset Warp mesh
  weightPaint: boolean; // stage is painting bone weights
  weightBrush: number; // paint strength 0..1
  recentColors: string[]; // recently applied colours (newest first)
  sceneClip: Scene | null; // copied scene waiting to be pasted
  sceneCtx: Record<string, SceneCtx>; // per-scene editing context, restored on activate
  seqPlay: boolean; // playback runs across all scenes in order
  version: number;
  tlZoom: number;
}

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key);
    return s ? { ...fallback, ...JSON.parse(s) } : fallback;
  } catch {
    return fallback;
  }
}

function initial(): S {
  const doc = normalizeScenes(makeDoc());
  return {
    screen: "start",
    docOpen: false,
    doc,
    hist: [{ doc, label: "New" }],
    histIdx: 0,
    savedDoc: doc,
    tool: "select",
    toolOpts: {
      radius: 0, ovalStart: 0, ovalEnd: 360, sides: 5, star: true, depth: 50, inner: 0, brushSize: 18, brushMode: "fluid",
      brushTaper: 60, brushPressure: true, brushSmoothing: 50,
      smooth: "smooth", eraserMode: "objects", eraserSize: 14,
      brushSpacing: 8, bucketTolerance: 32, bucketGap: 2, bucketExpand: 0,
    },
    fill: getPrefs().defaultFill,
    stroke: "#1b1b1f",
    sw: 3,
    colorTarget: "fill",
    frame: 0,
    activeLayerId: doc.layers[0].id,
    selIds: [],
    selFrames: null,
    editStack: [],
    editFrames: [],
    playing: false,
    loop: getPrefs().loopOnOpen,
    mute: getPrefs().muteOnOpen,
    onion: { on: getPrefs().onionOn, before: 2, after: 2, outline: false, colorBefore: "#3b82f6", colorAfter: "#22c55e", opacity: 0.6 },
    view: { zoom: 1, ox: 0, oy: 0 },
    fitTick: 0,
    fitMode: "stage",
    viewOpts: loadJSON<ViewOpts>("anistudio:viewopts", {
      pasteboard: "#34353c",
      snapTol: 6,
      quality: "full",
      guideLock: false,
      units: "px",
      showGuides: true,
    }),
    show: { rulers: true, grid: false, guides: true, snapGrid: false, snapGuides: true, snapObjects: true, camera: false, bones: true, safe: false },
    boneId: null,
    onionMode: "all",
    ws: loadJSON<Workspace>("anistudio:ws", WORKSPACES.Essentials),
    wsName: "Essentials",
    modal: null,
    modalData: null,
    clipObjs: [],
    clipFrames: null,
    toast: null,
    libSel: null,
    shortcuts: loadJSON<Record<string, string>>("anistudio:shortcuts", {}),
    editingText: null,
    lipTrack: null,
    lipClipId: null,
    warpEdit: false,
    weightPaint: false,
    weightBrush: 0.85,
    recentColors: (() => {
      try {
        return JSON.parse(localStorage.getItem("anistudio:recent") || "[]") as string[];
      } catch {
        return [];
      }
    })(),
    sceneClip: null,
    sceneCtx: {},
    seqPlay: false,
    version: 0,
    tlZoom: getPrefs().timelineZoom,
  };
}

let state: S = initial();
let lastViewOpts = state.viewOpts;
const subs = new Set<() => void>();

export const getState = () => state;
export function subscribe(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}
export function set(patch: Partial<S> | ((s: S) => Partial<S>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  if (state.viewOpts !== lastViewOpts) {
    lastViewOpts = state.viewOpts;
    try { localStorage.setItem("anistudio:viewopts", JSON.stringify(state.viewOpts)); } catch { /* quota */ }
  }
  subs.forEach((f) => f());
}
export function useStore<T>(sel: (s: S) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

// ------------------------------------------------------------------ history
let gesture = false;
let gestureLabel = "";
let gestureStart: Doc | null = null;

export function beginGesture() {
  gesture = true;
  gestureStart = state.doc;
}
export function endGesture(label?: string) {
  if (!gesture) return;
  gesture = false;
  if (state.doc !== gestureStart) pushHist(state.doc, label ?? gestureLabel);
  gestureStart = null;
}
function pushHist(d: Doc, label: string) {
  const h = state.hist.slice(0, state.histIdx + 1);
  h.push({ doc: d, label });
  const cap = Math.max(20, getPrefs().maxUndo);
  while (h.length > cap) h.shift();
  set({ doc: d, hist: h, histIdx: h.length - 1 });
}
export function mutate(label: string, fn: (d: Doc) => void) {
  const d = structuredClone(state.doc);
  fn(d);
  const nextDoc = syncActiveScene(d);
  if (gesture) {
    gestureLabel = label;
    set({ doc: nextDoc });
  } else pushHist(nextDoc, label);
}
export function ctxLayers(doc: Doc, stack: string[]): Layer[] {
  const id = stack[stack.length - 1];
  return id && doc.symbols[id] ? doc.symbols[id].layers : doc.layers;
}
export function mutateLayers(label: string, fn: (layers: Layer[], d: Doc) => void) {
  const stack = state.editStack;
  mutate(label, (d) => fn(ctxLayers(d, stack), d));
}

function fixAfterHistory(doc: Doc) {
  const layers = ctxLayers(doc, state.editStack);
  const ok = layers.some((l) => l.id === state.activeLayerId);
  const patch: Partial<S> = {};
  if (!ok && layers.length) patch.activeLayerId = layers[0].id;
  if (state.editStack.length && !doc.symbols[state.editStack[state.editStack.length - 1]]) {
    patch.editStack = [];
    patch.editFrames = [];
    patch.activeLayerId = doc.layers[0].id;
  }
  patch.selIds = [];
  set(patch);
}
export function undo() {
  if (state.histIdx <= 0) return;
  const i = state.histIdx - 1;
  set({ doc: state.hist[i].doc, histIdx: i });
  fixAfterHistory(state.doc);
}
export function redo() {
  if (state.histIdx >= state.hist.length - 1) return;
  const i = state.histIdx + 1;
  set({ doc: state.hist[i].doc, histIdx: i });
  fixAfterHistory(state.doc);
}
export function jumpHistory(i: number) {
  if (i < 0 || i >= state.hist.length) return;
  set({ doc: state.hist[i].doc, histIdx: i });
  fixAfterHistory(state.doc);
}

// ------------------------------------------------------------------ documents
export function loadDocument(doc: Doc, opts: { saved?: boolean } = {}) {
  const normalizedDoc = normalizeScenes(doc);
  const first = normalizedDoc.layers[0];
  set({
    screen: "editor",
    docOpen: true,
    doc: normalizedDoc,
    hist: [{ doc: normalizedDoc, label: "Open" }],
    histIdx: 0,
    savedDoc: opts.saved === false ? null : normalizedDoc,
    frame: 0,
    activeLayerId: first ? first.id : "",
    selIds: [],
    selFrames: null,
    editStack: [],
    editFrames: [],
    playing: false,
    fitTick: state.fitTick + 1,
    modal: null,
    libSel: null,
    editingText: null,
    lipTrack: null,
    lipClipId: null,
    warpEdit: false,
    weightPaint: false,
    weightBrush: 0.85,
  });
}
export function newDocument(o: { name?: string; w: number; h: number; fps: number; bg?: string }) {
  loadDocument(makeDoc(o), { saved: false });
}
export function openDemo() {
  loadDocument(demoDoc(), { saved: false });
}



// ------------------------------------------------------------------ scenes
export interface SceneCtx {
  frame: number;
  activeLayerId: string;
  selIds: string[];
}

/** Snapshot of the editing context for the scene we are leaving. */
function snapshotSceneCtx(): Record<string, SceneCtx> {
  const id = state.doc.activeSceneId;
  if (!id || state.editStack.length) return state.sceneCtx;
  return {
    ...state.sceneCtx,
    [id]: { frame: state.frame, activeLayerId: state.activeLayerId, selIds: [...state.selIds] },
  };
}

function resetSceneEditingContext() {
  const first = state.doc.layers[0];
  set({
    frame: 0,
    activeLayerId: first?.id ?? "",
    selIds: [],
    selFrames: null,
    editStack: [],
    editFrames: [],
    playing: false,
    libSel: null,
  });
}

function uniqueSceneName(base: string, scenes: Scene[]) {
  const names = new Set(scenes.map((scene) => scene.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index++;
  return `${base} ${index}`;
}

function freshSceneCopy(source: Scene): Scene {
  const copy = structuredClone(source);
  copy.id = uid("scene");
  copy.name = `${source.name} Copy`;
  for (const layer of copy.layers) {
    layer.id = uid("l");
    for (const key of layer.keys) {
      key.id = uid("k");
      for (const obj of key.objs) obj.id = uid("o");
    }
    for (const clip of layer.clips ?? []) clip.id = uid("a");
  }
  return copy;
}

function canEditScenes() {
  if (state.editStack.length) {
    toast("Exit symbol editing before managing scenes.");
    return false;
  }
  return true;
}

export function activateScene(sceneId: string) {
  if (!canEditScenes() || sceneId === state.doc.activeSceneId) return;
  const target = state.doc.scenes?.find((scene) => scene.id === sceneId);
  if (!target) return;
  const ctx = snapshotSceneCtx();
  mutate("Switch Scene", (doc) => {
    doc.activeSceneId = sceneId;
    doc.layers = structuredClone(target.layers);
  });
  // Restore this scene's own editing context so navigation never loses place.
  const saved = ctx[sceneId];
  const len = sceneLength(target);
  const layerIds = new Set(state.doc.layers.map((l) => l.id));
  const liveIds = new Set(state.doc.layers.flatMap((l) => l.keys.flatMap((k) => k.objs.map((o) => o.id))));
  set({
    sceneCtx: ctx,
    frame: saved ? Math.max(0, Math.min(len - 1, saved.frame)) : 0,
    activeLayerId: saved && layerIds.has(saved.activeLayerId) ? saved.activeLayerId : (state.doc.layers[0]?.id ?? ""),
    selIds: saved ? saved.selIds.filter((id) => liveIds.has(id)) : [],
    selFrames: null,
    editStack: [],
    editFrames: [],
    playing: false,
    libSel: null,
  });
}

export function nextScene() {
  const scenes = state.doc.scenes ?? [];
  const idx = scenes.findIndex((sc) => sc.id === state.doc.activeSceneId);
  if (idx < 0 || idx >= scenes.length - 1) return toast(scenes.length <= 1 ? "Only one scene in this document" : "Last scene");
  activateScene(scenes[idx + 1].id);
}

export function prevScene() {
  const scenes = state.doc.scenes ?? [];
  const idx = scenes.findIndex((sc) => sc.id === state.doc.activeSceneId);
  if (idx <= 0) return toast(scenes.length <= 1 ? "Only one scene in this document" : "First scene");
  activateScene(scenes[idx - 1].id);
}

/** Switch scene without touching undo history (used by sequence playback). */
export function showSceneForPlayback(sceneId: string) {
  const doc = state.doc;
  const target = doc.scenes?.find((sc) => sc.id === sceneId);
  if (!target) return;
  const synced = syncActiveScene(doc);
  set({
    doc: { ...synced, activeSceneId: sceneId, layers: structuredClone(target.layers) },
    frame: 0,
    selIds: [],
    selFrames: null,
    activeLayerId: target.layers[0]?.id ?? "",
  });
}

export function addScene() {
  if (!canEditScenes()) return;
  const id = uid("scene");
  const currentScenes = state.doc.scenes ?? [];
  const scene: Scene = {
    id,
    name: uniqueSceneName(`Scene ${currentScenes.length + 1}`, currentScenes),
    layers: [mkLayer("Layer 1", "normal", 1)],
  };
  mutate("Add Scene", (doc) => {
    doc.scenes = [...(doc.scenes ?? []), scene];
    doc.activeSceneId = id;
    doc.layers = structuredClone(scene.layers);
  });
  resetSceneEditingContext();
  toast(`${scene.name} created.`);
}

export function duplicateScene(sceneId: string) {
  if (!canEditScenes()) return;
  const source = state.doc.scenes?.find((scene) => scene.id === sceneId);
  if (!source) return;
  const copy = freshSceneCopy(source);
  copy.name = uniqueSceneName(copy.name, state.doc.scenes ?? []);
  mutate("Duplicate Scene", (doc) => {
    doc.scenes = [...(doc.scenes ?? []), copy];
    doc.activeSceneId = copy.id;
    doc.layers = structuredClone(copy.layers);
  });
  resetSceneEditingContext();
  toast(`${copy.name} duplicated.`);
}

export function renameScene(sceneId: string, nextName: string) {
  if (!canEditScenes()) return;
  const name = nextName.trim().slice(0, 64);
  if (!name) return;
  if (!state.doc.scenes?.some((scene) => scene.id === sceneId)) return;
  mutate("Rename Scene", (doc) => {
    const scene = doc.scenes?.find((item) => item.id === sceneId);
    if (scene) scene.name = name;
  });
}

export function deleteScene(sceneId: string) {
  if (!canEditScenes()) return;
  const currentScenes = state.doc.scenes ?? [];
  if (currentScenes.length <= 1) {
    toast("A document must contain at least one scene.");
    return;
  }
  const removedIndex = currentScenes.findIndex((scene) => scene.id === sceneId);
  if (removedIndex < 0) return;
  const wasActive = state.doc.activeSceneId === sceneId;
  mutate("Delete Scene", (doc) => {
    const remaining = (doc.scenes ?? []).filter((scene) => scene.id !== sceneId);
    doc.scenes = remaining;
    if (wasActive) {
      const next = remaining[Math.min(removedIndex, remaining.length - 1)];
      doc.activeSceneId = next.id;
      doc.layers = structuredClone(next.layers);
    }
  });
  if (wasActive) resetSceneEditingContext();
  toast("Scene deleted. Use Undo to restore it.");
}

export function copyScene(sceneId?: string) {
  const doc = syncActiveScene(state.doc);
  const target = sceneId ? doc.scenes?.find((sc) => sc.id === sceneId) : doc.scenes?.find((sc) => sc.id === doc.activeSceneId);
  if (!target) return toast("No scene to copy");
  set({ sceneClip: structuredClone(target) });
  toast(`Copied "${target.name}"`);
}

export function pasteScene() {
  if (!canEditScenes()) return;
  const clip = state.sceneClip;
  if (!clip) return toast("Copy a scene first");
  const doc = syncActiveScene(state.doc);
  const copy = freshSceneCopy(clip);
  copy.name = uniqueSceneName(clip.name, doc.scenes ?? []);
  const activeIdx = (doc.scenes ?? []).findIndex((sc) => sc.id === doc.activeSceneId);
  mutate("Paste Scene", (d) => {
    const scenes = [...(d.scenes ?? [])];
    scenes.splice(activeIdx < 0 ? scenes.length : activeIdx + 1, 0, copy);
    d.scenes = scenes;
    d.activeSceneId = copy.id;
    d.layers = structuredClone(copy.layers);
  });
  resetSceneEditingContext();
  toast(`Pasted "${copy.name}"`);
}

/** Portable payload for the active (or given) scene, including asset bytes. */
export function sceneFileFor(sceneId?: string) {
  const doc = syncActiveScene(state.doc);
  const scene = sceneId ? doc.scenes?.find((sc) => sc.id === sceneId) : doc.scenes?.find((sc) => sc.id === doc.activeSceneId);
  if (!scene) return null;
  const assets: Record<string, { name: string; kind: "image" | "audio"; data: string }> = {};
  for (const item of Object.values(doc.media)) {
    const data = item.type === "image" ? getImageData(item.id) : getSoundData(item.id)?.data ?? null;
    if (data) assets[item.id] = { name: item.name, kind: item.type, data };
  }
  return buildSceneFile(doc, scene, assets);
}

export function importSceneFromJSON(raw: string, fileName = "Imported scene") {
  if (!canEditScenes()) return;
  let file;
  try {
    file = parseSceneFile(raw);
  } catch (err) {
    toast(err instanceof Error ? err.message : "Could not read that scene file");
    return;
  }
  let createdId = "";
  mutate("Import Scene", (d) => {
    const { scene, symbols, media } = remapSceneFile(d, file);
    scene.name = uniqueSceneName(file.name || fileName.replace(/\.\w+$/, ""), d.scenes ?? []);
    d.symbols = { ...d.symbols, ...symbols };
    d.media = { ...d.media, ...media };
    d.scenes = [...(d.scenes ?? []), scene];
    d.activeSceneId = scene.id;
    d.layers = structuredClone(scene.layers);
    createdId = scene.id;
  });
  if (!createdId) return;
  resetSceneEditingContext();
  toast(`Imported "${getState().doc.scenes?.find((sc) => sc.id === createdId)?.name ?? fileName}"`);
}

export function downloadSceneFile(sceneId?: string) {
  const file = sceneFileFor(sceneId);
  if (!file) return toast("No active scene");
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${file.name.replace(/[^\w.-]+/g, "_") || "scene"}.scene.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Exported "${file.name}"`);
}

/** Play the whole document: scenes run in order with their own lengths/fps. */
export function playSequence() {
  if (state.editStack.length) return toast("Exit symbol editing to preview the sequence");
  const plan = sequencePlan(state.doc);
  if (!plan.length) return;
  showSceneForPlayback(plan[0].scene.id);
  set({ frame: 0, playing: true, seqPlay: true, loop: false });
}

export function toggleSeqPlay() {
  set({ seqPlay: !state.seqPlay });
}

export function moveScene(sceneId: string, direction: -1 | 1) {
  if (!canEditScenes()) return;
  const index = (state.doc.scenes ?? []).findIndex((scene) => scene.id === sceneId);
  const nextIndex = index + direction;
  if (index < 0 || nextIndex < 0 || nextIndex >= (state.doc.scenes?.length ?? 0)) return;
  mutate("Reorder Scenes", (doc) => {
    const scenes = [...(doc.scenes ?? [])];
    [scenes[index], scenes[nextIndex]] = [scenes[nextIndex], scenes[index]];
    doc.scenes = scenes;
  });
}

// ------------------------------------------------------------------ toast
export function toast(msg: string) {
  const id = Date.now() + Math.random();
  set({ toast: { msg, id } });
  setTimeout(() => {
    if (state.toast?.id === id) set({ toast: null });
  }, 2800);
}

// ------------------------------------------------------------------ selectors / helpers
export function curLayers(s: S = state): Layer[] {
  return ctxLayers(s.doc, s.editStack);
}
export function curLength(s: S = state): number {
  // A scene may pin its own length; inside a symbol the symbol's layers win.
  if (!s.editStack.length) {
    const scene = s.doc.scenes?.find((sc) => sc.id === s.doc.activeSceneId);
    if (scene && typeof scene.frames === "number" && scene.frames > 0) return Math.round(scene.frames);
  }
  return timelineLength(curLayers(s));
}
export function activeLayer(s: S = state): Layer | undefined {
  const ls = curLayers(s);
  return ls.find((l) => l.id === s.activeLayerId) ?? ls[0];
}

export interface Placed {
  layer: Layer;
  kf: Keyframe;
  obj: Obj;
}
let rcache: { doc: Doc; frame: number; stack: string[]; res: Placed[] } | null = null;
/** All objects visible at the current frame (interpolated), top-most first. */
export function resolvedAll(s: S = state): Placed[] {
  if (rcache && rcache.doc === s.doc && rcache.frame === s.frame && rcache.stack === s.editStack) return rcache.res;
  const res: Placed[] = [];
  for (const layer of curLayers(s)) {
    if (layer.type === "audio") continue;
    const r = resolveLayer(layer, s.frame);
    if (!r) continue;
    const bound = applyRigToObjs(r.objs, s.doc.rig, s.frame);
    for (let i = bound.length - 1; i >= 0; i--) res.push({ layer, kf: r.kf, obj: bound[i] });
  }
  rcache = { doc: s.doc, frame: s.frame, stack: s.editStack, res };
  return res;
}
export function selectedPlaced(s: S = state): Placed[] {
  if (!s.selIds.length) return [];
  const set_ = new Set(s.selIds);
  return resolvedAll(s).filter((p) => set_.has(p.obj.id));
}
export function selectedObjs(s: S = state): Obj[] {
  return selectedPlaced(s).map((p) => p.obj);
}

export function isDirty(s: S = state) {
  return s.savedDoc !== s.doc;
}
