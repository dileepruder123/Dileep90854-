import type { Doc, Scene } from "./types";
import { mkLayer, uid } from "./factory";

/** Add a default scene to legacy documents and normalize saved scene data. */
export function normalizeScenes(doc: Doc): Doc {
  const stored = Array.isArray(doc.scenes) ? doc.scenes : [];
  const seen = new Set<string>();
  const scenes: Scene[] = [];

  for (let index = 0; index < stored.length; index++) {
    const item = stored[index];
    if (!item || typeof item !== "object") continue;
    let id = typeof item.id === "string" && item.id.trim() ? item.id : uid("scene");
    if (seen.has(id)) id = uid("scene");
    seen.add(id);
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : `Scene ${index + 1}`;
    const layers = Array.isArray(item.layers) && item.layers.length
      ? structuredClone(item.layers)
      : [mkLayer("Layer 1", "normal", 1)];
    scenes.push({
      id, name, layers,
      bg: typeof item.bg === "string" ? item.bg : undefined,
      fps: typeof item.fps === "number" ? item.fps : undefined,
      camera: item.camera && typeof item.camera === "object" ? structuredClone(item.camera) : undefined,
      transition: item.transition === "fade" || item.transition === "cut" ? item.transition : undefined,
      transitionDur: typeof item.transitionDur === "number" && item.transitionDur > 0 ? item.transitionDur : undefined,
      frames: typeof item.frames === "number" && item.frames > 0 ? Math.round(item.frames) : undefined,
    });
  }

  if (!scenes.length) {
    const legacyLayers = Array.isArray(doc.layers) && doc.layers.length
      ? structuredClone(doc.layers)
      : [mkLayer("Layer 1", "normal", 1)];
    scenes.push({ id: uid("scene"), name: "Scene 1", layers: legacyLayers });
  }

  const activeSceneId = scenes.some((scene) => scene.id === doc.activeSceneId)
    ? doc.activeSceneId as string
    : scenes[0].id;
  const activeScene = scenes.find((scene) => scene.id === activeSceneId) ?? scenes[0];

  return {
    ...doc,
    scenes,
    activeSceneId: activeScene.id,
    // Legacy editor modules still use doc.layers. It always mirrors the active scene.
    layers: structuredClone(activeScene.layers),
  };
}

/** Copy the current legacy timeline back into its owning scene before persisting. */
export function syncActiveScene(doc: Doc): Doc {
  const scenes = doc.scenes;
  if (!Array.isArray(scenes) || !scenes.length) return doc;
  const active = scenes.find((scene) => scene.id === doc.activeSceneId) ?? scenes[0];
  return {
    ...doc,
    activeSceneId: active.id,
    scenes: scenes.map((scene) => scene.id === active.id
      ? { ...scene, layers: structuredClone(doc.layers) }
      : scene),
  };
}
