// Scene helpers: per-scene length / frame rate / background, and the
// sequence plan used by scene playback and the sequence preview.
import type { CameraState, Doc, Scene } from "../model/types";
import { timelineLength } from "./timeline";

/** Frames in a scene: explicit `frames` wins, otherwise the longest layer. */
export function sceneLength(scene: Scene): number {
  if (typeof scene.frames === "number" && scene.frames > 0) return Math.round(scene.frames);
  return Math.max(1, timelineLength(scene.layers));
}

/** Scene frame rate, falling back to the document. */
export function sceneFps(doc: Doc, scene: Scene | undefined | null): number {
  return scene?.fps && scene.fps > 0 ? scene.fps : doc.fps;
}

/** Scene background, falling back to the document background. */
export function sceneBackground(doc: Doc, scene: Scene | undefined | null): string {
  return scene?.bg ?? doc.bg;
}

/** Scene camera, falling back to the document camera. */
export function sceneCamera(doc: Doc, scene: Scene | undefined | null): CameraState {
  return scene?.camera ?? doc.camera ?? { x: doc.w / 2, y: doc.h / 2, zoom: 1, rot: 0 };
}

export function activeScene(doc: Doc): Scene | undefined {
  return doc.scenes?.find((s) => s.id === doc.activeSceneId) ?? doc.scenes?.[0];
}

export interface SequenceEntry {
  scene: Scene;
  index: number;
  start: number; // frame offset in the whole sequence
  len: number;
  fps: number;
}

/**
 * Ordered scene list with absolute frame offsets. Scenes may each have their own
 * frame rate, so `start` is expressed in the *document* frame rate grid (the
 * timeline the editor and exporters use).
 */
export function sequencePlan(doc: Doc): SequenceEntry[] {
  const scenes = doc.scenes ?? [];
  const out: SequenceEntry[] = [];
  let cursor = 0;
  scenes.forEach((scene, index) => {
    const fps = sceneFps(doc, scene);
    const len = Math.max(1, Math.round((sceneLength(scene) * doc.fps) / fps));
    out.push({ scene, index, start: cursor, len, fps });
    cursor += len;
  });
  return out;
}

export function sequenceLength(doc: Doc): number {
  const plan = sequencePlan(doc);
  return plan.length ? plan[plan.length - 1].start + plan[plan.length - 1].len : 1;
}

/** Which scene holds a given document-grid frame of the sequence. */
export function sceneAtSequenceFrame(doc: Doc, frame: number): { entry: SequenceEntry; local: number } | null {
  const plan = sequencePlan(doc);
  for (const entry of plan) if (frame >= entry.start && frame < entry.start + entry.len) return { entry, local: frame - entry.start };
  const last = plan[plan.length - 1];
  return last ? { entry: last, local: last.len - 1 } : null;
}

/**
 * Fade strength (0 = transparent, 1 = fully covered) for the first frames of a
 * scene. "cut" and "none" never fade; "fade" dips in from black over
 * `transitionDur` frames (12 by default).
 */
export function transitionAlpha(scene: Scene | undefined, frameInScene: number): number {
  if (!scene || scene.transition !== "fade") return 0;
  const dur = Math.max(1, Math.round(scene.transitionDur ?? 12));
  if (frameInScene >= dur) return 0;
  return Math.max(0, 1 - Math.max(0, frameInScene) / dur);
}
