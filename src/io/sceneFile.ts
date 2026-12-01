// Scene import / export. A scene file is self-contained: the scene's layers
// plus every symbol it references (transitively) and the media metadata for
// bitmaps/audio it uses. Binary asset bytes travel separately in `assets` when
// the caller can supply them, so a scene can move between documents intact.
import type { Doc, Layer, MediaItem, Obj, Scene, Sym } from "../model/types";
import { uid } from "../model/factory";

export const SCENE_FILE_FORMAT = "anistudio-scene";
export const SCENE_FILE_VERSION = 1;

export interface SceneAsset {
  name: string;
  kind: "image" | "audio";
  data: string; // data URL
}

export interface SceneFile {
  format: typeof SCENE_FILE_FORMAT;
  version: number;
  name: string;
  scene: Scene;
  symbols: Record<string, Sym>;
  media: Record<string, MediaItem>;
  assets?: Record<string, SceneAsset>;
  created?: string;
}

/** Ids a scene depends on: symbol ids (transitive) and media ids. */
export function collectSceneRefs(scene: Scene, symbols: Record<string, Sym>): { symbolIds: Set<string>; mediaIds: Set<string> } {
  const symbolIds = new Set<string>();
  const mediaIds = new Set<string>();
  const scanLayers = (layers: Layer[]) => {
    for (const layer of layers) {
      for (const clip of layer.clips ?? []) if (clip.soundId) mediaIds.add(clip.soundId);
      for (const key of layer.keys) {
        for (const obj of key.objs) {
          if (obj.kind === "symbol") {
            if (!symbolIds.has(obj.symbolId) && symbols[obj.symbolId]) {
              symbolIds.add(obj.symbolId);
              scanLayers(symbols[obj.symbolId].layers);
            }
          } else if (obj.kind === "bitmap" && obj.assetId) {
            mediaIds.add(obj.assetId);
          }
        }
      }
    }
  };
  scanLayers(scene.layers);
  return { symbolIds, mediaIds };
}

/** Build the portable payload for one scene. */
export function buildSceneFile(doc: Doc, scene: Scene, assets?: Record<string, SceneAsset>): SceneFile {
  const refs = collectSceneRefs(scene, doc.symbols);
  const symbols: Record<string, Sym> = {};
  for (const id of refs.symbolIds) if (doc.symbols[id]) symbols[id] = structuredClone(doc.symbols[id]);
  const media: Record<string, MediaItem> = {};
  for (const id of refs.mediaIds) if (doc.media[id]) media[id] = { ...doc.media[id] };
  const usedAssets: Record<string, SceneAsset> = {};
  if (assets) for (const id of refs.mediaIds) if (assets[id]) usedAssets[id] = assets[id];
  return {
    format: SCENE_FILE_FORMAT,
    version: SCENE_FILE_VERSION,
    name: scene.name,
    scene: structuredClone(scene),
    symbols,
    media,
    assets: Object.keys(usedAssets).length ? usedAssets : undefined,
    created: new Date().toISOString(),
  };
}

/** Parse + validate; throws an Error with a human message on bad input. */
export function parseSceneFile(raw: string): SceneFile {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const f = data as Partial<SceneFile>;
  if (!f || f.format !== SCENE_FILE_FORMAT) throw new Error("Not an AniStudio scene file.");
  if (!f.scene || typeof f.scene !== "object" || !Array.isArray((f.scene as Scene).layers)) {
    throw new Error("The scene file has no layers.");
  }
  return {
    format: SCENE_FILE_FORMAT,
    version: typeof f.version === "number" ? f.version : SCENE_FILE_VERSION,
    name: typeof f.name === "string" && f.name ? f.name : (f.scene as Scene).name || "Imported scene",
    scene: f.scene as Scene,
    symbols: f.symbols && typeof f.symbols === "object" ? f.symbols : {},
    media: f.media && typeof f.media === "object" ? f.media : {},
    assets: f.assets && typeof f.assets === "object" ? f.assets : undefined,
  };
}

function remapLayerIds(layers: Layer[]) {
  for (const layer of layers) {
    layer.id = uid("l");
    for (const key of layer.keys) {
      key.id = uid("k");
      for (const obj of key.objs) obj.id = uid("o");
    }
    for (const clip of layer.clips ?? []) clip.id = uid("a");
  }
}

function walkObjs(layers: Layer[], fn: (o: Obj) => void) {
  for (const layer of layers) for (const key of layer.keys) for (const obj of key.objs) fn(obj);
}

/**
 * Prepare a parsed file for insertion into a document: fresh ids everywhere,
 * symbol references re-pointed at new copies, and media reused when the target
 * document already has an entry with the same name and kind.
 */
export function remapSceneFile(doc: Doc, file: SceneFile): { scene: Scene; symbols: Record<string, Sym>; media: Record<string, MediaItem> } {
  const scene = structuredClone(file.scene);
  const symbols = structuredClone(file.symbols);
  const media = structuredClone(file.media);

  // symbols get new ids; internal instance references follow the mapping
  const symbolMap = new Map<string, string>();
  for (const oldId of Object.keys(symbols)) symbolMap.set(oldId, uid("s"));
  const newSymbols: Record<string, Sym> = {};
  for (const [oldId, sym] of Object.entries(symbols)) {
    const next = symbolMap.get(oldId)!;
    sym.id = next;
    remapLayerIds(sym.layers);
    walkObjs(sym.layers, (o) => {
      if (o.kind === "symbol" && symbolMap.has(o.symbolId)) o.symbolId = symbolMap.get(o.symbolId)!;
    });
    newSymbols[next] = sym;
  }

  // media: reuse identical name+kind already in the document, else keep new id
  const mediaMap = new Map<string, string>();
  const newMedia: Record<string, MediaItem> = {};
  for (const [oldId, item] of Object.entries(media)) {
    const existing = Object.entries(doc.media).find(([, m]) => m.name === item.name && m.type === item.type);
    if (existing) {
      mediaMap.set(oldId, existing[0]);
    } else {
      const next = uid("m");
      mediaMap.set(oldId, next);
      newMedia[next] = { ...item, id: next };
    }
  }

  // scene ids + references
  scene.id = uid("scene");
  remapLayerIds(scene.layers);
  walkObjs(scene.layers, (o) => {
    if (o.kind === "symbol" && symbolMap.has(o.symbolId)) o.symbolId = symbolMap.get(o.symbolId)!;
    if (o.kind === "bitmap" && mediaMap.has(o.assetId)) o.assetId = mediaMap.get(o.assetId)!;
  });
  for (const layer of scene.layers) for (const clip of layer.clips ?? []) if (mediaMap.has(clip.soundId)) clip.soundId = mediaMap.get(clip.soundId)!;

  return { scene, symbols: newSymbols, media: newMedia };
}
