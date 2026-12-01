import type { Doc, Layer, Scene } from "../model/types";
import { makeDoc, uid } from "../model/factory";
import { normalizeScenes, syncActiveScene } from "../model/scenes";
import { migrateDoc } from "../model/migrate";
import { getImageData, getSoundData, registerImage, registerSound } from "../engine/assets";

export const FORMAT = "anistudio";
export const CURRENT_VERSION = 2;

export function serializeProject(doc: Doc): string {
  const media: Record<string, { name: string; type: string; data: string }> = {};
  for (const m of Object.values(doc.media)) {
    if (m.type === "image") {
      const data = getImageData(m.id);
      if (data) media[m.id] = { name: m.name, type: "image", data };
    } else {
      const s = getSoundData(m.id);
      if (s) media[m.id] = { name: s.name, type: "audio", data: s.data };
    }
  }
  const synchronizedDoc = syncActiveScene(doc);
  synchronizedDoc.meta = { ...synchronizedDoc.meta, modifiedAt: new Date().toISOString() } as Doc["meta"];
  return JSON.stringify({ format: FORMAT, version: CURRENT_VERSION, savedAt: new Date().toISOString(), doc: synchronizedDoc, media });
}

function checkLayers(layers: unknown, where: string) {
  if (!Array.isArray(layers)) throw new Error(`${where}: layers must be an array`);
  for (const l of layers as Layer[]) {
    if (!l || typeof l.id !== "string" || !Array.isArray(l.keys)) throw new Error(`${where}: invalid layer`);
    l.clips ??= [];
    for (const k of l.keys) {
      if (typeof k.start !== "number" || typeof k.len !== "number" || k.len < 1 || !Array.isArray(k.objs)) {
        throw new Error(`${where}: layer "${l.name}" has an invalid keyframe`);
      }
      k.tween ??= null;
      k.label ??= "";
      k.action ??= "";
    }
  }
}

export async function parseProject(text: string): Promise<Doc> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON, so it cannot be an Animation Studio project.");
  }
  const p = raw as { format?: string; version?: number; doc?: Doc; media?: Record<string, { name: string; type: string; data: string }> };
  if (!p || p.format !== FORMAT) throw new Error("Not an Animation Studio project (.anistudio) file.");
  if (!p.doc) throw new Error("Project file has no document data.");
  if (typeof p.version !== "number" || p.version < 1 || p.version > CURRENT_VERSION) {
    throw new Error(`Unsupported project version: ${String(p.version)} (this build reads v1–v${CURRENT_VERSION}).`);
  }
  const d = p.doc;
  if (typeof d.w !== "number" || typeof d.h !== "number" || d.w < 1 || d.h < 1 || typeof d.fps !== "number" || d.fps < 1) {
    throw new Error("Project has invalid stage dimensions or frame rate.");
  }
  checkLayers(d.layers, "Main timeline");
  if (!d.layers.length) throw new Error("Project has no layers.");
  if (d.scenes !== undefined) {
    if (!Array.isArray(d.scenes)) throw new Error("Project scenes must be an array.");
    for (const [index, scene] of d.scenes.entries()) {
      if (!scene || typeof scene.id !== "string" || typeof scene.name !== "string") {
        throw new Error(`Project contains an invalid scene at position ${index + 1}.`);
      }
      checkLayers(scene.layers, `Scene "${scene.name}"`);
    }
  }
  d.symbols ??= {};
  for (const s of Object.values(d.symbols)) checkLayers(s.layers, `Symbol "${s.name}"`);
  const base = makeDoc();
  d.media ??= {};
  d.guides ??= [];
  d.grid ??= base.grid;
  d.swatches ??= base.swatches;
  d.target ??= "html5";
  if ((d.target as string) === "webgl") {
    // older builds offered a "WebGL" target that always used the Canvas 2D renderer.
    d.target = "html5";
  }
  d.bg ??= "#ffffff";
  for (const [id, m] of Object.entries(p.media ?? {})) {
    const entry = d.media[id];
    if (!m.data) {
      // Media record without bytes (stripped project): flag it for relinking.
      if (entry) entry.missing = true;
      continue;
    }
    try {
      if (m.type === "image") await registerImage(id, m.name, m.data);
      else if (m.type === "audio") await registerSound(id, m.name, m.data);
    } catch {
      if (entry) entry.missing = true;
    }
    if (entry) {
      const loaded = m.type === "image" ? getImageData(id) : getSoundData(id);
      if (!loaded) entry.missing = true;
      else delete entry.missing;
    }
  }
  const migrated = migrateDoc(d).doc;
  return normalizeScenes(migrated);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function safeName(n: string) {
  return n.replace(/[^\w\-. ]+/g, "_").trim() || "animation";
}

export function saveProjectFile(doc: Doc) {
  const json = serializeProject(doc);
  downloadBlob(new Blob([json], { type: "application/json" }), safeName(doc.name) + ".anistudio");
  rememberLocal(doc, json);
}

/** Save As: download under a new name and remember it as a recent. */
export function saveAsProjectFile(doc: Doc, newName: string) {
  const renamed = { ...doc, name: newName.trim() || doc.name };
  const json = serializeProject(renamed);
  downloadBlob(new Blob([json], { type: "application/json" }), safeName(renamed.name) + ".anistudio");
  rememberLocal(renamed, json);
  return renamed;
}

/** Save a Copy: download without changing the working document's name. */
export function saveCopyProjectFile(doc: Doc) {
  const json = serializeProject(doc);
  downloadBlob(new Blob([json], { type: "application/json" }), safeName(doc.name) + "-copy.anistudio");
}

// ---- scene import / export -------------------------------------------------
export const SCENE_FORMAT = "anistudio-scene";

export function serializeScene(scene: Scene): string {
  return JSON.stringify({ format: SCENE_FORMAT, version: 1, savedAt: new Date().toISOString(), scene });
}

export function parseScene(text: string): Scene {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON, so it cannot be a scene file.");
  }
  const p = raw as { format?: string; scene?: Scene };
  if (!p || p.format !== SCENE_FORMAT || !p.scene) throw new Error("Not an Animation Studio scene (.scene.json) file.");
  const s = p.scene;
  if (typeof s.id !== "string" || !Array.isArray(s.layers)) throw new Error("Scene file has invalid data.");
  checkLayers(s.layers, `Scene "${s.name}"`);
  return s;
}

export function exportSceneFile(scene: Scene) {
  downloadBlob(new Blob([serializeScene(scene)], { type: "application/json" }), safeName(scene.name) + ".scene.json");
}

/** Fresh ids so an imported scene never collides with existing content. */
export function freshSceneIds(scene: Scene): Scene {
  const copy = structuredClone(scene);
  copy.id = uid("scene");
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

// ---- version history (browser-local snapshots) -----------------------------
export interface HistoryEntry {
  ts: number;
  label: string;
  json: string;
}

const HIST_KEY = (docId: string) => `anistudio:history:${docId}`;
const HIST_MAX = 20;

export function pushHistory(doc: Doc, label: string) {
  try {
    const key = HIST_KEY(doc.id);
    const list: HistoryEntry[] = JSON.parse(localStorage.getItem(key) || "[]");
    list.unshift({ ts: Date.now(), label, json: serializeProject(doc) });
    localStorage.setItem(key, JSON.stringify(list.slice(0, HIST_MAX)));
  } catch {
    /* quota: history is best-effort */
  }
}

export function listHistory(docId: string): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(HIST_KEY(docId)) || "[]");
  } catch {
    return [];
  }
}

/** Download a full backup (project JSON). Restore = Open that file. */
export function backupProjectFile(doc: Doc) {
  const json = serializeProject(doc);
  downloadBlob(new Blob([json], { type: "application/json" }), safeName(doc.name) + "-backup-" + new Date().toISOString().slice(0, 10) + ".anistudio");
}

// ---- browser-local recents & auto-recovery -------------------------------------------------
export interface Recent {
  id: string;
  name: string;
  w: number;
  h: number;
  fps: number;
  ts: number;
}
export function getRecents(): Recent[] {
  try {
    return JSON.parse(localStorage.getItem("anistudio:recents") || "[]");
  } catch {
    return [];
  }
}
function rememberLocal(doc: Doc, json?: string) {
  try {
    const data = json ?? serializeProject(doc);
    localStorage.setItem("anistudio:doc:" + doc.id, data);
    const rec = getRecents().filter((r) => r.id !== doc.id);
    rec.unshift({ id: doc.id, name: doc.name, w: doc.w, h: doc.h, fps: doc.fps, ts: Date.now() });
    localStorage.setItem("anistudio:recents", JSON.stringify(rec.slice(0, 8)));
  } catch {
    /* quota exceeded: file download still succeeded */
  }
}
export function loadRecent(id: string): string | null {
  try {
    return localStorage.getItem("anistudio:doc:" + id);
  } catch {
    return null;
  }
}
export function writeRecovery(doc: Doc) {
  try {
    localStorage.setItem("anistudio:recovery", serializeProject(doc));
  } catch {
    /* ignore */
  }
}
export function readRecovery(): string | null {
  try {
    return localStorage.getItem("anistudio:recovery");
  } catch {
    return null;
  }
}
export function clearRecovery() {
  try {
    localStorage.removeItem("anistudio:recovery");
  } catch {
    /* ignore */
  }
}
