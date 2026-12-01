// Asset Warp: a regular deform grid over an object's local bounds. Deformation
// is a piecewise-bilinear map, so it works for vector paths, strokes and
// bitmap cells alike and can be reproduced by every exporter.
import type { Obj, PathNode, WarpMesh } from "../model/types";

export interface Pt2 {
  x: number;
  y: number;
}

export const WARP_LIMIT = 12; // max cells per axis

/** Rest (undeformed) position of grid node `i,j` for a mesh. */
export function restNode(m: WarpMesh, i: number, j: number): Pt2 {
  return { x: m.x + (m.w * i) / m.cols, y: m.y + (m.h * j) / m.rows };
}

export function nodeIndex(m: WarpMesh, i: number, j: number): number {
  return j * (m.cols + 1) + i;
}

/** Build an evenly spaced mesh covering `bounds`, in the object's local space. */
export function makeWarpMesh(bounds: { x: number; y: number; w: number; h: number }, cols = 3, rows = 3): WarpMesh {
  const c = Math.max(1, Math.min(WARP_LIMIT, Math.round(cols)));
  const r = Math.max(1, Math.min(WARP_LIMIT, Math.round(rows)));
  const w = Math.max(0.5, bounds.w);
  const h = Math.max(0.5, bounds.h);
  const mesh: WarpMesh = { cols: c, rows: r, x: bounds.x, y: bounds.y, w, h, pts: [] };
  for (let j = 0; j <= r; j++) {
    for (let i = 0; i <= c; i++) mesh.pts.push(restNode(mesh, i, j));
  }
  return mesh;
}

/** Copy of a mesh with no displacement. */
export function resetWarpMesh(m: WarpMesh): WarpMesh {
  const out: WarpMesh = { ...m, pts: [] };
  for (let j = 0; j <= m.rows; j++) {
    for (let i = 0; i <= m.cols; i++) out.pts.push(restNode(m, i, j));
  }
  return out;
}

/** True when at least one node was moved away from its rest position. */
export function warpIsDeformed(m: WarpMesh | undefined): boolean {
  if (!m) return false;
  for (let j = 0; j <= m.rows; j++) {
    for (let i = 0; i <= m.cols; i++) {
      const r = restNode(m, i, j);
      const p = m.pts[nodeIndex(m, i, j)];
      if (!p) return true;
      if (Math.hypot(p.x - r.x, p.y - r.y) > 0.01) return true;
    }
  }
  return false;
}

export function setWarpNode(m: WarpMesh, idx: number, x: number, y: number): WarpMesh {
  if (idx < 0 || idx >= m.pts.length) return m;
  const pts = m.pts.map((p, i) => (i === idx ? { x, y } : p));
  return { ...m, pts };
}

/** Move a node by a delta (used while dragging, so the drag stays relative). */
export function nudgeWarpNode(m: WarpMesh, idx: number, dx: number, dy: number): WarpMesh {
  return setWarpNode(m, idx, (m.pts[idx]?.x ?? 0) + dx, (m.pts[idx]?.y ?? 0) + dy);
}

/**
 * Map a local-space point through the mesh. Points outside the rest grid are
 * clamped to the nearest edge cell, so nothing escapes the warp.
 */
export function warpPoint(m: WarpMesh, p: Pt2): Pt2 {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return p;
  const u = ((p.x - m.x) / m.w) * m.cols;
  const v = ((p.y - m.y) / m.h) * m.rows;
  const cu = Math.max(0, Math.min(m.cols - 1, Math.floor(u)));
  const cv = Math.max(0, Math.min(m.rows - 1, Math.floor(v)));
  const fu = Math.max(0, Math.min(1, u - cu));
  const fv = Math.max(0, Math.min(1, v - cv));
  const n00 = m.pts[nodeIndex(m, cu, cv)] ?? restNode(m, cu, cv);
  const n10 = m.pts[nodeIndex(m, cu + 1, cv)] ?? restNode(m, cu + 1, cv);
  const n01 = m.pts[nodeIndex(m, cu, cv + 1)] ?? restNode(m, cu, cv + 1);
  const n11 = m.pts[nodeIndex(m, cu + 1, cv + 1)] ?? restNode(m, cu + 1, cv + 1);
  const top = { x: n00.x + (n10.x - n00.x) * fu, y: n00.y + (n10.y - n00.y) * fu };
  const bot = { x: n01.x + (n11.x - n01.x) * fu, y: n01.y + (n11.y - n01.y) * fu };
  return { x: top.x + (bot.x - top.x) * fv, y: top.y + (bot.y - top.y) * fv };
}

/** Warp a node ring, moving anchors and Bézier handles consistently. */
export function warpNodes(nodes: PathNode[], m: WarpMesh): PathNode[] {
  return nodes.map((n) => {
    const a = warpPoint(m, { x: n.x, y: n.y });
    const i = warpPoint(m, { x: n.x + n.ix, y: n.y + n.iy });
    const o = warpPoint(m, { x: n.x + n.ox, y: n.y + n.oy });
    return { x: a.x, y: a.y, ix: i.x - a.x, iy: i.y - a.y, ox: o.x - a.x, oy: o.y - a.y };
  });
}

/** Each grid cell as its four warped corners (for the on-stage mesh overlay). */
export function meshCells(m: WarpMesh): { i: number; j: number; idx: number[]; quad: Pt2[] }[] {
  const out: { i: number; j: number; idx: number[]; quad: Pt2[] }[] = [];
  for (let j = 0; j < m.rows; j++) {
    for (let i = 0; i < m.cols; i++) {
      const idx = [nodeIndex(m, i, j), nodeIndex(m, i + 1, j), nodeIndex(m, i + 1, j + 1), nodeIndex(m, i, j + 1)];
      out.push({ i, j, idx, quad: idx.map((k) => m.pts[k] ?? { x: 0, y: 0 }) });
    }
  }
  return out;
}

/** Warped outline of a shape object (outer ring first, then holes). */
export function warpShapeRings(
  shape: { nodes: PathNode[]; holes?: PathNode[][] },
  m: WarpMesh,
): { nodes: PathNode[]; holes?: PathNode[][] } {
  return {
    nodes: warpNodes(shape.nodes, m),
    holes: shape.holes?.map((h) => warpNodes(h, m)),
  };
}

/** Does this object need warp handling? */
export function hasWarp(o: Obj | null | undefined): boolean {
  return !!o?.warp && warpIsDeformed(o.warp);
}
