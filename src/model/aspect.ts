// Pixel / display aspect ratio (a 1.25 "wide-pixel" document renders 25% wider).
// Split into its own module so the renderer and the exporters can share it
// without importing the editor store.
import type { Doc } from "./types";

/** Width/height of a single pixel (square = 1). */
export function pixelAspect(doc: Doc): number {
  const p = doc.meta?.pixelAspect;
  return Number.isFinite(p) && p && p > 0 ? p : 1;
}

/** Target display width/height (defaults to the stage size). */
export function displayAspect(doc: Doc): number {
  const d = doc.meta?.displayAspect;
  if (Number.isFinite(d) && d && d > 0) return d;
  return doc.w / doc.h;
}

/**
 * Scale multipliers `[x, y]` that stretch design coordinates into output pixels.
 * Wide pixels stretch the frame horizontally, tall pixels vertically.
 */
export function aspectScale(doc: Doc): [number, number] {
  const current = (doc.w * pixelAspect(doc)) / doc.h;
  const target = displayAspect(doc);
  if (!(target > 0) || !Number.isFinite(target)) return [1, 1];
  return [1, current / target];
}

/** Output pixel size of a frame at `scale`, honouring the aspect ratio. */
export function frameSize(doc: Doc, scale = 1): { w: number; h: number } {
  const [, ay] = aspectScale(doc);
  return { w: Math.max(1, Math.round(doc.w * scale)), h: Math.max(1, Math.round(doc.h * scale * ay)) };
}
