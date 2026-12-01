// Camera sampling. A `camera` layer holds camera keyframes: each keyframe may
// carry a `camera` property track ({ camX, camY, camZoom, camRot }) authored by
// the Camera panel, or embed a camera object in `objs[0].camera`.
import type { CameraState, Doc, Layer, PropKey } from "../model/types";
import { samplePropTrack } from "./timeline";

export function defaultCamera(doc: Doc): CameraState {
  return doc.camera ?? { x: doc.w / 2, y: doc.h / 2, zoom: 1, rot: 0 };
}

/** First visible camera layer of the document (scene camera is the base). */
export function cameraLayer(doc: Doc): Layer | null {
  return doc.layers.find((l) => l.type === "camera") ?? null;
}

type CamTracks = Partial<Record<"camX" | "camY" | "camZoom" | "camRot", PropKey[]>>;

/** All camera property tracks of a camera layer, flattened across its keyframes. */
export function cameraTracks(layer: Layer): CamTracks {
  const out: CamTracks = {};
  for (const k of layer.keys) {
    const tracks = k.propKeys?.camera as CamTracks | undefined;
    if (!tracks) continue;
    for (const key of Object.keys(tracks) as (keyof CamTracks)[]) {
      const list = tracks[key];
      if (!list?.length) continue;
      out[key] = [...(out[key] ?? []), ...list];
    }
  }
  return out;
}

/**
 * Camera state for a frame: the scene camera is the base, then camera-layer
 * property keyframes (camX/camY/camZoom/camRot) are sampled on top.
 */
export function cameraAt(doc: Doc, frame: number): CameraState {
  const scene = doc.scenes?.find((s) => s.id === doc.activeSceneId);
  const base: CameraState = scene?.camera ?? defaultCamera(doc);
  const layer = cameraLayer(doc);
  if (!layer || !layer.visible) return base;
  const tracks = cameraTracks(layer);
  const num = (k: keyof CamTracks, fb: number) => {
    const keys = tracks[k];
    if (!keys || !keys.length) return fb;
    const v = samplePropTrack(keys, frame);
    return typeof v === "number" ? v : fb;
  };
  return {
    x: num("camX", base.x),
    y: num("camY", base.y),
    zoom: num("camZoom", base.zoom),
    rot: num("camRot", base.rot),
  };
}

/** True when a camera layer exists and has at least one animated track. */
export function cameraAnimated(doc: Doc): boolean {
  const layer = cameraLayer(doc);
  if (!layer) return false;
  const t = cameraTracks(layer);
  return Object.values(t).some((keys) => (keys?.length ?? 0) > 0);
}
