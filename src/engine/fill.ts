/**
 * Raster paint-bucket support: flood fill with tolerance, gap closing by
 * morphological closing, growth, and contour extraction back to vector rings.
 *
 * Everything here is pure math on typed arrays so it can be unit tested in Node
 * without a canvas; `actions.bucketFillAt` renders the frame and calls in.
 */
import { marchingSquares } from "./trace";

export interface BucketOptions {
  tolerance: number; // 0..255 per-channel distance from the seed colour
  gap: number; // px of gap to close before filling (0..12)
  expand: number; // px to grow the filled region afterwards (0..12)
  minArea: number; // drop rings smaller than this (px²)
  simplify: number; // Douglas–Peucker epsilon for the resulting rings
}

export const DEFAULT_BUCKET: BucketOptions = { tolerance: 32, gap: 2, expand: 0, minArea: 12, simplify: 1.2 };

export type Pt = [number, number];

const idx = (x: number, y: number, w: number) => y * w + x;

/** Colour difference between two RGBA pixels (max channel delta, 0..255). */
export function pixelDistance(a: number, b: number, data: Uint8ClampedArray): number {
  return Math.max(
    Math.abs(data[a] - data[b]),
    Math.abs(data[a + 1] - data[b + 1]),
    Math.abs(data[a + 2] - data[b + 2]),
    Math.abs(data[a + 3] - data[b + 3]),
  );
}

/**
 * Scanline flood fill from `(x, y)`. Returns a 0/1 mask of the filled region.
 * Transparent pixels are only filled if the seed itself is transparent, so
 * clicking an empty area does not swallow the artwork.
 */
export function floodMask(
  data: Uint8ClampedArray, w: number, h: number, x: number, y: number, tolerance: number,
): Uint8Array {
  const mask = new Uint8Array(w * h);
  const sx = Math.max(0, Math.min(w - 1, Math.round(x)));
  const sy = Math.max(0, Math.min(h - 1, Math.round(y)));
  const seed = idx(sx, sy, w) * 4;
  const seedAlpha = data[seed + 3];
  const tol = Math.max(0, tolerance);
  const match = (px: number) => {
    const i = px * 4;
    if (seedAlpha < 8) return data[i + 3] < 8; // filling empty space: stay in empty space
    if (data[i + 3] < 8) return false; // do not leak into holes
    return pixelDistance(seed, i, data) <= tol;
  };
  const stack: number[] = [sx + sy * w];
  while (stack.length) {
    const p = stack.pop()!;
    if (mask[p]) continue;
    // `left`/`right` stay flat indices: the row scan only moves within one row.
    let left = p;
    while (left % w > 0 && !mask[left - 1] && match(left - 1)) left--;
    let right = p;
    while (right % w < w - 1 && !mask[right + 1] && match(right + 1)) right++;
    for (let cx = left; cx <= right; cx++) {
      mask[cx] = 1;
      if (cx - w >= 0 && !mask[cx - w] && match(cx - w)) stack.push(cx - w);
      if (cx + w < w * h && !mask[cx + w] && match(cx + w)) stack.push(cx + w);
    }
  }
  return mask;
}

/** Binary dilation by `r` pixels (Chebyshev/square radius, separable). */
export function dilate(grid: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const rad = Math.max(0, Math.round(r));
  if (!rad) return grid.slice();
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!grid[idx(x, y, w)]) continue;
      for (let dx = -rad; dx <= rad; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < w) tmp[idx(nx, y, w)] = 1;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!tmp[idx(x, y, w)]) continue;
      for (let dy = -rad; dy <= rad; dy++) {
        const ny = y + dy;
        if (ny >= 0 && ny < h) out[idx(x, ny, w)] = 1;
      }
    }
  }
  return out;
}

/** Binary erosion by `r` pixels. */
export function erode(grid: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const rad = Math.max(0, Math.round(r));
  if (!rad) return grid.slice();
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!grid[idx(x, y, w)]) continue;
      let keep = 1;
      for (let dy = -rad; dy <= rad && keep; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !grid[idx(nx, ny, w)]) {
            keep = 0;
            break;
          }
        }
      }
      if (keep) out[idx(x, y, w)] = 1;
    }
  }
  return out;
}

/**
 * Morphological closing: dilate then erode by the same radius. Small gaps in a
 * line (up to ~2r px) get bridged, so a bucket fill cannot leak through them,
 * while the overall silhouette stays put.
 */
export function morphClose(grid: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return erode(dilate(grid, w, h, r), w, h, r);
}

/**
 * Close gaps in the *obstacles* rather than the region: the classic paint-bucket
 * trick is to grow the artwork before flood filling. `blockMask` marks pixels
 * the fill must not cross.
 */
export function thickenObstacles(blockMask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return dilate(blockMask, w, h, r);
}

/** Connected-area statistics for tests and the UI. */
export function maskStats(mask: Uint8Array): { count: number; touchesEdge: boolean } {
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  return { count, touchesEdge: mask[0] === 1 || mask[mask.length - 1] === 1 };
}

/** Trace a 0/1 mask into simplified closed rings (pixel coordinates). */
export function maskToRings(grid: Uint8Array, w: number, h: number, o: Partial<BucketOptions> = {}): Pt[][] {
  const opts = { ...DEFAULT_BUCKET, ...o };
  const contours = marchingSquares(grid, w, h);
  return contours
    .filter((c) => c.length >= 3 && area(c) >= opts.minArea)
    .map((c) => simplifyClosed(c, opts.simplify));
}

function area(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

/** Douglas–Peucker on a closed ring. */
export function simplifyClosed(pts: Pt[], eps: number): Pt[] {
  if (pts.length <= 4 || eps <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  const dist = (p: Pt, a: Pt, b: Pt) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
  };
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let best = -1;
    let bestD = eps;
    for (let i = s + 1; i < e; i++) {
      const d = dist(pts[i], pts[s], pts[e]);
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([s, best], [best, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Full bucket pipeline on an RGBA buffer: flood from the seed, bridge gaps by
 * thickening the obstacles, optionally grow the result, then trace rings.
 */
export function bucketRings(
  data: Uint8ClampedArray, w: number, h: number, seed: Pt, o: Partial<BucketOptions> = {},
): { rings: Pt[][]; filled: number; leaked: boolean } {
  const opts: BucketOptions = { ...DEFAULT_BUCKET, ...o };
  const gap = Math.round(opts.gap);
  let mask: Uint8Array;
  if (gap > 0) {
    // Build an obstacle mask (anything the seed cannot cross), thicken it to
    // close the gaps, then flood through the remaining space.
    const open = new Uint8Array(w * h);
    const seedIdx = Math.max(0, Math.min(h - 1, Math.round(seed[1]))) * w + Math.max(0, Math.min(w - 1, Math.round(seed[0])));
    const seedAlpha = data[seedIdx * 4 + 3];
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      const isOpen = seedAlpha < 8 ? data[i + 3] < 8 : data[i + 3] >= 8 && pixelDistance(seedIdx * 4, i, data) <= opts.tolerance;
      open[p] = isOpen ? 1 : 0;
    }
    const blocked = thickenObstacles(open.map((v) => (v ? 0 : 1)) as Uint8Array, w, h, gap);
    const passable = blocked.map((v) => (v ? 0 : 1)) as Uint8Array;
    mask = floodMask(
      // feed a synthetic buffer: alpha 255 where passable
      new Uint8ClampedArray(Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? (passable[Math.floor(i / 4)] ? 255 : 0) : 0))),
      w, h, seed[0], seed[1], 0,
    );
  } else {
    mask = floodMask(data, w, h, seed[0], seed[1], opts.tolerance);
  }
  const grown = opts.expand > 0 ? dilate(mask, w, h, opts.expand) : mask;
  const stats = maskStats(grown);
  return { rings: maskToRings(grown, w, h, opts), filled: stats.count, leaked: stats.touchesEdge && stats.count > w * h * 0.6 };
}
