import type { Doc, Layer } from "../model/types";
import { makeDoc } from "../model/factory";
import { normalizeScenes, syncActiveScene } from "../model/scenes";
import { getImageData, getSoundData, registerImage, registerSound } from "../engine/assets";

export const FORMAT = "anistudio";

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
  return JSON.stringify({ format: FORMAT, version: 1, savedAt: new Date().toISOString(), doc: synchronizedDoc, media });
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
  if (p.version !== 1 || !p.doc) throw new Error(`Unsupported project version: ${String(p.version)}`);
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
  d.bg ??= "#ffffff";
  for (const [id, m] of Object.entries(p.media ?? {})) {
    if (m.type === "image") await registerImage(id, m.name, m.data);
    else if (m.type === "audio") await registerSound(id, m.name, m.data);
  }
  return normalizeScenes(d);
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
