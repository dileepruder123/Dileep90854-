// ---------------------------------------------------------------------------
// Build 9 — the remaining editor features that do not fit the earlier modules:
// named colour sets, library folders, asset relinking, audio clip editing,
// export profiles / batch export, user workspaces, brush presets, GIF / image
// sequence / video import and the automation command host.
//
// Everything here is wired to real state: no menu entry exists without a code
// path behind it.
// ---------------------------------------------------------------------------
import type { AudioClip, Doc, ExportProfile, Layer, MediaItem, Sym } from "./model/types";
import { mkSymbol, mkSymbolInstance, mkBitmap, uid } from "./model/factory";
import { getState, mutate, mutateLayers, set, toast, type Workspace } from "./store";
import { getPrefs, setPrefs, type BrushPreset, type SavedWorkspace } from "./prefs";
import { getImage, getImageData, getSound, getSoundData, registerImage, registerSound } from "./engine/assets";
import { splitClip, trimClip } from "./engine/audio";
import { folderPaths, rewriteFolderPath } from "./model/library";
import { COMMANDS, pickFile, runCmd } from "./commands";
import { downloadBlob } from "./io/project";
import { aspectScale as aspectScaleOf } from "./model/aspect";
import { curLayers, resolvedAll, selectedObjs } from "./store";
import { exportPNG, exportGIF, exportSVG, exportSequence, exportSpriteSheet, exportWebM, exportHTML5, exportVectorHTML5, videoSupport } from "./io/exporters";

// ------------------------------------------------------------------ colour sets
export function saveColorSet(name: string, colors: string[]) {
  const clean = colors.filter(Boolean).slice(0, 48);
  if (!clean.length) {
    toast("Nothing to save — pick a few swatches first");
    return;
  }
  mutate("Save Colour Set", (d) => {
    d.colorSets ??= [];
    const existing = d.colorSets.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    if (existing) existing.colors = clean;
    else d.colorSets.push({ id: uid("cs"), name: name.trim() || `Set ${(d.colorSets.length || 0) + 1}`, colors: clean });
  });
}

export function deleteColorSet(id: string) {
  mutate("Delete Colour Set", (d) => {
    d.colorSets = (d.colorSets ?? []).filter((c) => c.id !== id);
  });
}

export function setColorSetColors(id: string, colors: string[]) {
  mutate("Edit Colour Set", (d) => {
    const set_ = (d.colorSets ?? []).find((c) => c.id === id);
    if (set_) set_.colors = colors.slice(0, 48);
  });
}

// ------------------------------------------------------------------ library folders
/** Every distinct folder path in the library, including implied parents. */
export function libraryFolders(d: Doc = getState().doc): string[] {
  return folderPaths(d);
}

export function setSymbolFolder(symbolId: string, folder: string) {
  mutate("Move Symbol to Folder", (d) => {
    const s = d.symbols[symbolId];
    if (!s) return;
    if (folder) s.folder = folder;
    else delete s.folder;
  });
}

export function setMediaFolder(assetId: string, folder: string) {
  mutate("Move Asset to Folder", (d) => {
    const m = d.media[assetId];
    if (!m) return;
    if (folder) m.folder = folder;
    else delete m.folder;
  });
}

export function renameLibraryFolder(from: string, to: string) {
  const target = to.trim().replace(/^\/+|\/+$/g, "");
  if (!target || target === from) return;
  const rewrite = (p?: string) => rewriteFolderPath(p, from, target);
  mutate("Rename Library Folder", (d) => {
    Object.values(d.symbols).forEach((s) => {
      const next = rewrite(s.folder);
      if (next) s.folder = next;
    });
    Object.values(d.media).forEach((m) => {
      const next = rewrite(m.folder);
      if (next) m.folder = next;
    });
  });
}

// ------------------------------------------------------------------ relink assets
/**
 * Re-attach a file to a media asset whose bytes went missing. Images and sounds
 * share the same path: register the bytes, then refresh the stored size/name.
 */
export async function relinkAsset(assetId: string, file: File): Promise<boolean> {
  const d = getState().doc;
  const item = d.media[assetId];
  if (!item) {
    toast("That asset is no longer in the library");
    return false;
  }
  try {
    if (item.type === "audio") {
      const buf = await file.arrayBuffer();
      let binary = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await registerSound(assetId, file.name, btoa(binary));
    } else {
      const url = URL.createObjectURL(file);
      try {
        await registerImage(assetId, file.name, url);
      } finally {
        // The bitmap store keeps its own reference; the object URL can be revoked later.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    }
    mutate("Relink Asset", (doc) => {
      const m = doc.media[assetId];
      if (m) {
        m.name = file.name;
        delete m.missing;
      }
    });
    toast(`Relinked ${file.name}`);
    return true;
  } catch (err) {
    toast(`Could not relink: ${(err as Error).message}`);
    return false;
  }
}

/** Media entries whose bytes are not in the asset store (imported from a file we no longer have). */
export function missingMedia(d: Doc = getState().doc): MediaItem[] {
  return Object.values(d.media).filter((m) => m.missing);
}

// ------------------------------------------------------------------ audio clip editing
function findClip(layers: Layer[], clipId: string): { layer: Layer; clip: AudioClip } | null {
  for (const l of layers) {
    const clip = l.clips.find((c) => c.id === clipId);
    if (clip) return { layer: l, clip };
  }
  return null;
}

/** The audio clip under the playhead on the active layer (or any audio layer). */
export function clipAtPlayhead(): { layer: Layer; clip: AudioClip } | null {
  const s = getState();
  const layers = curLayers(s);
  const active = layers.find((l) => l.id === s.activeLayerId && l.type === "audio");
  const pool = active ? [active] : layers.filter((l) => l.type === "audio");
  for (const l of pool) {
    const clip = l.clips.find((c) => {
      const len = Math.max(1, Math.ceil(((c.outPoint ?? 0) - (c.inPoint ?? 0)) * s.doc.fps) || l.clips.length);
      return s.frame >= c.start && s.frame < c.start + len;
    });
    if (clip) return { layer: l, clip };
  }
  return null;
}

export function updateClip(clipId: string, patch: Partial<AudioClip>, label = "Edit Audio Clip") {
  mutateLayers(label, (layers) => {
    const found = findClip(layers, clipId);
    if (!found) return;
    Object.assign(found.clip, patch);
    if (found.clip.inPoint !== undefined && found.clip.outPoint !== undefined && found.clip.outPoint <= found.clip.inPoint) {
      found.clip.outPoint = found.clip.inPoint + 0.05;
    }
  });
}

/** Trim one edge of a clip to the playhead. */
export function trimClipToPlayhead(clipId: string, edge: "in" | "out") {
  const s = getState();
  const found = findClip(curLayers(s), clipId);
  if (!found) return;
  const duration = getSound(found.clip.soundId)?.duration ?? 0;
  const next = trimClip(found.clip, edge, s.frame, s.doc.fps, duration);
  updateClip(clipId, { start: next.start, inPoint: next.inPoint, outPoint: next.outPoint }, edge === "in" ? "Trim Audio In" : "Trim Audio Out");
}

/** Split a clip (default: the one under the playhead) at the playhead. */
export function splitClipAtPlayhead(targetId?: string) {
  const s = getState();
  const found = targetId ? findClip(curLayers(s), targetId) : clipAtPlayhead();
  if (!found) {
    toast("No audio clip under the playhead");
    return;
  }
  const { clip, layer } = found;
  const duration = getSound(clip.soundId)?.duration ?? 0;
  const parts = splitClip(clip, s.frame, s.doc.fps, uid("c"), duration);
  if (!parts) {
    toast("Move the playhead inside the clip to split it");
    return;
  }
  mutateLayers("Split Audio Clip", (layers) => {
    const l = layers.find((x) => x.id === layer.id);
    if (!l) return;
    const i = l.clips.findIndex((x) => x.id === clip.id);
    if (i < 0) return;
    l.clips[i] = parts.left;
    l.clips.push(parts.right);
    l.clips.sort((a, b) => a.start - b.start);
  });
}

// ------------------------------------------------------------------ export profiles + batch
export function saveExportProfile(name: string, p: Omit<ExportProfile, "id" | "name">) {
  mutate("Save Export Profile", (d) => {
    d.exportProfiles ??= [];
    const clean = { ...p, id: uid("ep"), name: name.trim() || `Profile ${(d.exportProfiles.length || 0) + 1}` };
    const i = d.exportProfiles.findIndex((x) => x.name.toLowerCase() === clean.name.toLowerCase());
    if (i >= 0) d.exportProfiles[i] = { ...clean, id: d.exportProfiles[i].id };
    else d.exportProfiles.push(clean);
  });
}

export function deleteExportProfile(id: string) {
  mutate("Delete Export Profile", (d) => {
    d.exportProfiles = (d.exportProfiles ?? []).filter((p) => p.id !== id);
  });
}

export interface BatchProgress {
  (index: number, total: number, label: string): void;
}

/**
 * Run every saved export profile in order. Formats map onto the existing
 * exporters; unsupported combinations are skipped with a message instead of
 * producing an empty file.
 */
export async function runBatchExport(profiles: ExportProfile[], onProgress?: BatchProgress): Promise<{ ok: number; failed: string[] }> {
  const doc = getState().doc;
  const noop = () => {};
  const tok = { cancelled: false };
  const failed: string[] = [];
  let ok = 0;
  for (let i = 0; i < profiles.length; i++) {
    const p = profiles[i];
    onProgress?.(i, profiles.length, p.name);
    try {
      const f0 = Math.max(0, Math.min(doc ? Number.MAX_SAFE_INTEGER : 0, (p.from ?? 1) - 1));
      const f1 = Math.max(f0, (p.to ?? 1) - 1);
      const scale = p.scale || 1;
      switch (p.format) {
        case "png":
        case "jpg":
          await exportPNG(doc, f0, scale, p.transparent, p.format === "jpg", p.quality ?? 0.85);
          break;
        case "svg":
          exportSVG(doc, f0);
          break;
        case "png-seq":
          await exportSequence(doc, f0, f1, scale, p.transparent, "png", noop, tok);
          break;
        case "svg-seq":
          await exportSequence(doc, f0, f1, scale, false, "svg", noop, tok);
          break;
        case "gif":
          await exportGIF(doc, f0, f1, scale, noop, tok);
          break;
        case "webm":
          if (!videoSupport().ok) throw new Error("WebM recording is not available in this browser");
          await exportWebM(doc, f0, f1, scale, true, noop, tok);
          break;
        case "html5":
          await exportHTML5(doc, f0, f1, scale, p.quality ?? 0.85, true, noop, tok);
          break;
        case "vector-html5":
          await exportVectorHTML5(doc, f0, f1, scale, { loop: true, transparent: p.transparent, autoplay: true }, noop, tok);
          break;
        case "sprite":
        case "spritesheet":
          await exportSpriteSheet(doc, f0, f1, scale, { padding: 2 }, noop, tok);
          break;
        default:
          throw new Error(`Unknown format "${p.format}"`);
      }
      ok++;
    } catch (err) {
      failed.push(`${p.name}: ${(err as Error).message}`);
    }
  }
  return { ok, failed };
}

// ------------------------------------------------------------------ workspaces
export function saveWorkspace(name: string) {
  const ws = getState().ws as unknown as Record<string, unknown>;
  const list = getPrefs().workspaces.filter((w) => w.name !== name.trim());
  const entry: SavedWorkspace = { name: name.trim() || `Workspace ${list.length + 1}`, ws: structuredClone(ws) };
  setPrefs({ workspaces: [...list, entry] });
  toast(`Saved workspace “${entry.name}”`);
}

export function applyWorkspace(name: string) {
  const w = getPrefs().workspaces.find((x) => x.name === name);
  if (!w) return;
  set({ ws: { ...getState().ws, ...(w.ws as Partial<Workspace>) } });
  toast(`Workspace “${name}” applied`);
}

export function deleteWorkspace(name: string) {
  setPrefs({ workspaces: getPrefs().workspaces.filter((w) => w.name !== name) });
}

export function workspaceNames(): string[] {
  return getPrefs().workspaces.map((w) => w.name);
}

// ------------------------------------------------------------------ brush presets
export function saveBrushPreset(name: string) {
  const o = getState().toolOpts;
  const preset: BrushPreset = {
    id: uid("bp"),
    name: name.trim() || `Brush ${getPrefs().brushPresets.length + 1}`,
    size: o.brushSize,
    taper: o.brushTaper,
    smoothing: o.brushSmoothing,
    spacing: o.brushSpacing,
    mode: o.brushMode,
  };
  const list = getPrefs().brushPresets.filter((p) => p.name !== preset.name);
  setPrefs({ brushPresets: [...list, preset] });
  toast(`Saved brush preset “${preset.name}”`);
}

export function applyBrushPreset(id: string) {
  const p = getPrefs().brushPresets.find((x) => x.id === id);
  if (!p) return;
  set((s) => ({
    toolOpts: { ...s.toolOpts, brushSize: p.size, brushTaper: p.taper, brushSmoothing: p.smoothing, brushSpacing: p.spacing, brushMode: p.mode },
  }));
}

export function deleteBrushPreset(id: string) {
  setPrefs({ brushPresets: getPrefs().brushPresets.filter((p) => p.id !== id) });
}

// ------------------------------------------------------------------ import: GIF frames, image sequences, video
/** Decode every frame of an animated GIF (WebCodecs ImageDecoder). */
export async function importGifFrames(file: File): Promise<number> {
  const Ctor = (globalThis as unknown as { ImageDecoder?: new (init: { data: ArrayBuffer; type: string }) => unknown }).ImageDecoder;
  if (!Ctor) {
    toast("This browser cannot decode animated GIFs frame by frame (WebCodecs ImageDecoder missing)");
    return 0;
  }
  const decoder = new Ctor({ data: await file.arrayBuffer(), type: file.type || "image/gif" }) as unknown as {
    tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
    decode: (o: { frameIndex: number }) => Promise<{ image: CanvasImageSource & { close(): void }; complete: boolean }>;
    close: () => void;
  };
  await decoder.tracks.ready;
  const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
  if (!count) {
    toast("No frames found in that GIF");
    return 0;
  }
  const ids: string[] = [];
  const sizes: Record<string, { w: number; h: number }> = {};
  for (let i = 0; i < Math.min(count, 240); i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    const c = document.createElement("canvas");
    c.width = (image as unknown as HTMLVideoFrameLike).displayWidth ?? 0;
    c.height = (image as unknown as HTMLVideoFrameLike).displayHeight ?? 0;
    const ctx = c.getContext("2d");
    if (ctx) ctx.drawImage(image, 0, 0);
    const id = uid("gif");
    const name = `${file.name}#${i + 1}`;
    const img = await registerImage(id, name, c.toDataURL("image/png"));
    sizes[id] = { w: img.naturalWidth || c.width, h: img.naturalHeight || c.height };
    ids.push(id);
    image.close();
  }
  if (ids.length) {
    mutate("Import GIF Frames", (d) => {
      ids.forEach((id, i) => {
        d.media[id] = { id, name: `${file.name}#${i + 1}`, type: "image", w: sizes[id].w, h: sizes[id].h };
      });
    });
  }
  decoder.close();
  buildMovieclipFromFrames(ids, file.name.replace(/\.gif$/i, ""));
  toast(`Imported ${ids.length} GIF frames as a movie clip`);
  return ids.length;
}

interface HTMLVideoFrameLike {
  displayWidth: number;
  displayHeight: number;
}

/** Group imported frames into a movie-clip symbol placed on the stage. */
function buildMovieclipFromFrames(ids: string[], name: string) {
  const s = getState();
  const doc = s.doc;
  const firstMedia = doc.media[ids[0]];
  const firstImg = getImage(ids[0]);
  const w = firstMedia?.w ?? firstImg?.naturalWidth ?? 320;
  const h = firstMedia?.h ?? firstImg?.naturalHeight ?? 240;
  const symId = uid("sym");
  const mono: Layer = {
    id: uid("l"),
    name: "Frames",
    type: "normal",
    visible: true,
    locked: false,
    outline: false,
    color: "#6d7cff",
    clips: [],
    keys: ids.map((assetId, i) => ({
      id: uid("k"),
      start: i,
      len: 1,
      tween: null,
      label: "",
      action: "",
      objs: [mkBitmap(0, 0, assetId, w, h)],
    })),
  };
  const sym: Sym = { ...mkSymbol(name, "movieclip"), id: symId, layers: [mono] };
  // Place the movie clip in the centre of the stage (symbol content is centred
  // on its own origin because the frames are bitmaps at 0,0).
  const cx = s.editStack.length ? 0 : doc.w / 2;
  const cy = s.editStack.length ? 0 : doc.h / 2;
  const inst = mkSymbolInstance(cx, cy, symId, { name });
  mutateLayers("Import Frames", (layers, d) => {
    d.symbols[symId] = sym;
    const layer = layers[layers.length - 1];
    if (!layer) return;
    const live = layer.keys.filter((k) => s.frame >= k.start && s.frame < k.start + k.len);
    const key = live[live.length - 1] ?? layer.keys[layer.keys.length - 1];
    if (!key) return;
    key.objs = [...key.objs, inst];
    set({ selIds: [inst.id] });
  });
}

/** Import a batch of stills (explorer multi-select) as a frame sequence. */
export async function importImageSequence(files: File[], fps: number) {
  const ordered = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const ids: string[] = [];
  const sizes: Record<string, { w: number; h: number }> = {};
  for (const f of ordered) {
    const url = URL.createObjectURL(f);
    const id = uid("seq");
    try {
      const img = await registerImage(id, f.name, url);
      sizes[id] = { w: img.naturalWidth || 320, h: img.naturalHeight || 240 };
      ids.push(id);
    } catch {
      URL.revokeObjectURL(url);
    }
  }
  if (ids.length) {
    mutate("Import Sequence", (d) => {
      ids.forEach((id, i) => {
        d.media[id] = { id, name: ordered[i].name, type: "image", w: sizes[id].w, h: sizes[id].h };
      });
    });
  }
  if (!ids.length) {
    toast("No images could be imported");
    return;
  }
  buildMovieclipFromFrames(ids, `Sequence ${fps}fps`);
  toast(`Imported ${ids.length} images as a ${fps} fps sequence symbol`);
}

/**
 * Sample a video into frames (honest video support: no live video layer, the
 * clip is converted into an animation). Seeking is done off-screen; each frame
 * becomes an image asset inside a movie clip.
 */
export async function importVideoFrames(file: File, fps: number, maxFrames = 180): Promise<number> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("This browser cannot decode that video file"));
  });
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  if (!duration) {
    URL.revokeObjectURL(url);
    toast("Video has no readable duration");
    return 0;
  }
  const frames = Math.min(maxFrames, Math.max(1, Math.round(duration * fps)));
  const w = video.videoWidth || 320;
  const h = video.videoHeight || 240;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const ids: string[] = [];
  for (let i = 0; i < frames; i++) {
    const t = (i / fps) % duration;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      video.onseeked = done;
      video.currentTime = t;
    });
    ctx?.drawImage(video, 0, 0, w, h);
    const id = uid("vid");
    await registerImage(id, `${file.name}#${i + 1}`, canvas.toDataURL("image/jpeg", 0.85));
    ids.push(id);
  }
  if (ids.length) {
    mutate("Import Video Frames", (d) => {
      ids.forEach((id, i) => {
        d.media[id] = { id, name: `${file.name}#${i + 1}`, type: "image", w, h };
      });
    });
  }
  URL.revokeObjectURL(url);
  buildMovieclipFromFrames(ids, file.name.replace(/\.[^.]+$/, ""));
  toast(`Sampled ${ids.length} frames from the video (${fps} fps)`);
  return ids.length;
}

// ------------------------------------------------------------------ asset export
/** Write a library asset (bitmap or sound) back out as a file. */
export function exportAsset(assetId: string) {
  const m = getState().doc.media[assetId];
  if (!m) {
    toast("That asset is no longer in the library");
    return;
  }
  const data = m.type === "image" ? getImageData(assetId) : getSoundData(assetId)?.data;
  if (!data) {
    toast(`“${m.name}” has no bytes to export — relink it first`);
    return;
  }
  const ext = /^data:([^;]+)/.exec(data)?.[1]?.split("/")[1]?.replace("mpeg", "mp3") ?? (m.type === "image" ? "png" : "mp3");
  fetch(data)
    .then((r) => r.blob())
    .then((b) => downloadBlob(b, `${m.name.replace(/\.[^.]+$/, "")}.${ext}`))
    .catch(() => toast("Could not read that asset"));
}

// ------------------------------------------------------------------ aspect ratio
export function setAspectRatio(pixelAspect: number, displayAspect: number) {
  mutate("Aspect Ratio", (d) => {
    d.meta = {
      ...(d.meta ?? ({} as Doc["meta"]))!,
      pixelAspect: Math.max(0.05, Math.min(20, pixelAspect)),
      displayAspect: Math.max(0.05, Math.min(20, displayAspect)),
    } as Doc["meta"];
  });
}

/** Effective output scale used by every exporter (see `model/aspect.ts`). */
export function aspectScale(d: Doc = getState().doc): [number, number] {
  return aspectScaleOf(d);
}

// ------------------------------------------------------------------ automation host
export interface AutomationResult {
  ok: boolean;
  log: string[];
  error?: string;
}

/**
 * JSFL-style automation: run a script with a small, documented `ani` API over the
 * command table instead of exposing internals. This is the honest in-browser
 * counterpart of JSFL (ExtendScript), not a compatibility layer for .jsfl files.
 */
export function runAutomation(code: string): AutomationResult {
  const log: string[] = [];
  const push = (m: string) => log.push(m);
  const api = {
    list: () => COMMANDS.map((c) => `${c.id}\t${c.cat}\t${c.label}`),
    run: (id: string) => {
      const cmd = COMMANDS.find((c) => c.id === id);
      if (!cmd) throw new Error(`Unknown command "${id}"`);
      runCmd(id);
      push(`ran ${id}`);
      return true;
    },
    frame: (n?: number) => {
      if (typeof n === "number") {
        set({ frame: Math.max(0, Math.round(n as number)) });
        push(`frame -> ${Math.round(n)}`);
      }
      return getState().frame + 1;
    },
    select: (ids: string[]) => {
      set({ selIds: [...ids] });
      push(`selected ${ids.length}`);
    },
    selected: () => getState().selIds,
    objects: () => resolvedAll(getState()).map((p) => ({ id: p.obj.id, kind: p.obj.kind, name: p.obj.instanceName ?? "", x: p.obj.x, y: p.obj.y })),
    doc: () => {
      const d = getState().doc;
      return { name: d.name, w: d.w, h: d.h, fps: d.fps, scenes: d.scenes?.map((s) => s.name) ?? [], layers: d.layers.map((l) => l.name) };
    },
    log: (m: unknown) => {
      push(String(m));
    },
    alert: (m: unknown) => toast(String(m)),
    has: (id: string) => COMMANDS.some((c) => c.id === id),
    tool: (id: string) => runCmd(`tool.${id}`),
  };
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function("ani", `"use strict";\n${code}\n`);
    fn(api);
    return { ok: true, log };
  } catch (err) {
    return { ok: false, log, error: (err as Error).message };
  }
}

/** Example automation script offered in the Script panel. */
export const AUTOMATION_SAMPLE = `// JSFL-style automation: drive the editor through documented commands.
ani.log(ani.doc().name + " @ " + ani.doc().fps + " fps");
ani.frame(1);
ani.run("mod.addLayer");           // any command id from ani.list()
ani.select(ani.objects().map(function (o) { return o.id; }));
ani.run("edit.selectAll");
ani.alert("Automation finished on frame " + ani.frame());
`;

void selectedObjs;

// ------------------------------------------------------------------ commands
// Menu-less command entries so the final-pass features are reachable from the
// command table (and therefore from automation via ani.list()/ani.run()).
function pickManyImages() {
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = "image/*";
  inp.multiple = true;
  inp.onchange = () => {
    const files = Array.from(inp.files ?? []);
    if (!files.length) return;
    const fps = Number(window.prompt("Sequence frame rate (fps)", String(getState().doc.fps)) ?? getState().doc.fps);
    void importImageSequence(files, Number.isFinite(fps) && fps > 0 ? fps : getState().doc.fps);
  };
  inp.click();
}

const extraCommands = [
  {
    id: "file.importGif",
    label: "Import Animated GIF Frames…",
    cat: "File",
    run: () => pickFile("image/gif", (f) => void importGifFrames(f), false),
  },
  { id: "file.importSequence", label: "Import Image Sequence…", cat: "File", run: pickManyImages },
  {
    id: "file.importVideo",
    label: "Import Video (sample to frames)…",
    cat: "File",
    run: () =>
      pickFile("video/*", (f) => {
        const fps = Number(window.prompt("Sample rate — frames per second (max 180 frames)", String(getState().doc.fps)) ?? getState().doc.fps);
        void importVideoFrames(f, Number.isFinite(fps) && fps > 0 ? fps : getState().doc.fps);
      }, false),
  },
  { id: "tl.audioSplit", label: "Split Audio at Playhead", cat: "Timeline", run: () => splitClipAtPlayhead() },
  {
    id: "win.dockPanel2",
    label: "Dock Panel Stack Left/Right",
    cat: "Window",
    run: () => set((st) => ({ ws: { ...st.ws, panel2Dock: st.ws.panel2Dock === "left" ? "right" : "left" } })),
  },
];
// Guard against hot-reload double registration.
for (const cmd of extraCommands) if (!COMMANDS.some((c) => c.id === cmd.id)) COMMANDS.push(cmd);
