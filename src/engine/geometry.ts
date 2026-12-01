import type { Doc, Obj, PathNode, ShapeObj, TextObj } from "../model/types";
import { warpShapeRings } from "./warp";
import { node } from "../model/factory";

export type Mat = [number, number, number, number, number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Pt = [number, number];

export const IDENT: Mat = [1, 0, 0, 1, 0, 0];
export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function invert(m: Mat): Mat | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  const id = 1 / det;
  return [
    m[3] * id, -m[1] * id, -m[2] * id, m[0] * id,
    (m[2] * m[5] - m[3] * m[4]) * id,
    (m[1] * m[4] - m[0] * m[5]) * id,
  ];
}
export function apply(m: Mat, x: number, y: number): Pt {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
const D2R = Math.PI / 180;
export function objMatrix(o: {
  x: number; y: number; sx: number; sy: number; rot: number; skx: number;
  sky?: number; pivotX?: number; pivotY?: number;
}): Mat {
  const r = o.rot * D2R;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const kx = Math.tan(o.skx * D2R);
  const ky = Math.tan((o.sky ?? 0) * D2R);
  // T(x,y) * R * SkewX * SkewY * S * T(-pivot) — pivot defaults to (0,0),
  // which reproduces the legacy centre-based geometry exactly.
  const px = o.pivotX ?? 0;
  const py = o.pivotY ?? 0;
  // Linear part: R * SkewX * SkewY * S, where SkewX*SkewY = [[1+kx*ky, kx],[ky, 1]]
  const q00 = 1 + kx * ky;
  const q01 = kx;
  const q10 = ky;
  const q11 = 1;
  const a00 = (c * q00 - s * q10) * o.sx;
  const a10 = (s * q00 + c * q10) * o.sx;
  const a01 = (c * q01 - s * q11) * o.sy;
  const a11 = (s * q01 + c * q11) * o.sy;
  const tx = o.x - (a00 * px + a01 * py);
  const ty = o.y - (a10 * px + a11 * py);
  return [a00, a10, a01, a11, tx, ty];
}

// ---------- text measuring ----------
let mctx: CanvasRenderingContext2D | null = null;
function measureCtx(): CanvasRenderingContext2D {
  if (!mctx) mctx = document.createElement("canvas").getContext("2d")!;
  return mctx;
}
// Strong RTL code points (Hebrew, Arabic, Syriac, Thaana, NKo, presentation forms).
const RTL_CHAR = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

/** Paragraph direction from a string: the first strong character wins. */
export function detectDir(text: string): "ltr" | "rtl" {
  for (const ch of text) {
    if (/[A-Za-z\u00c0-\u02ff\u0370-\u058f]/.test(ch)) return "ltr";
    if (RTL_CHAR.test(ch)) return "rtl";
    if (/[\u0660-\u06f9\d]/.test(ch)) continue; // weak: digits do not decide
  }
  return "ltr";
}

/** Direction used for one line of a text object. */
export function lineDir(o: TextObj, line: string): "ltr" | "rtl" {
  if (o.dir === "rtl" || o.dir === "ltr") return o.dir;
  return detectDir(line);
}

/** Width of a string in the object's font (same metrics the renderer uses). */
export function measureStr(t: TextObj, str: string): number {
  const c = measureCtx();
  c.font = fontString(t);
  return c.measureText(str).width + (t.ls + (t.kern ?? 0)) * str.length;
}

export function fontString(t: TextObj): string {
  return `${t.italic ? "italic " : ""}${t.bold ? "bold " : ""}${Math.max(1, t.size)}px ${t.font}`;
}
/**
 * Wrap words to a pixel width (area text). Explicit newlines always break, and a
 * single word longer than the box is broken by character so nothing overflows.
 */
export function wrapText(text: string, maxW: number, widthOf: (s: string) => number): string[] {
  const out: string[] = [];
  const chop = (line: string) => {
    // break words that are wider than the box on their own
    let rest = line;
    while (widthOf(rest) > maxW && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && widthOf(rest.slice(0, cut)) > maxW) cut--;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    out.push(rest);
  };
  for (const para of text.split("\n")) {
    const words = para.split(/(\s+)/).filter((w) => w.length);
    let line = "";
    for (const word of words) {
      const next = line + word;
      if (widthOf(next) <= maxW || !line.trim()) {
        line = next;
        continue;
      }
      out.push(line.replace(/\s+$/, ""));
      line = word.replace(/^\s+/, "");
    }
    const trimmed = line.replace(/\s+$/, "");
    if (widthOf(trimmed) > maxW) chop(trimmed);
    else out.push(trimmed);
  }
  return out.length ? out : [""];
}

/** Default tab stop interval: four space widths when the text defines no stops. */
export const TAB_SPACES = 4;

/**
 * Split one line at tab characters and place each run on the next tab stop.
 * Stops are absolute distances from the line start; when the object defines no
 * stops, a default four-space grid is used and repeats past the last stop.
 */
export function tabRuns(
  line: string, stops: number[] | undefined, widthOf: (s: string) => number, spaceW: number,
): { width: number; runs: { x: number; text: string }[] } {
  const runs: { x: number; text: string }[] = [];
  const sorted = (stops ?? []).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const step = Math.max(4, spaceW * TAB_SPACES);
  let x = 0;
  const parts = line.split("\t");
  const nextStop = (from: number) => {
    if (sorted.length) {
      const hit = sorted.find((s) => s > from + 0.01);
      if (hit) return hit;
      // past the last explicit stop: keep repeating its width
      const last = sorted[sorted.length - 1];
      const gap = sorted.length > 1 ? last - sorted[sorted.length - 2] : last;
      return last + Math.max(1, gap) * Math.ceil((from - last) / Math.max(1, gap) + 1);
    }
    return Math.ceil((from + 0.01) / step) * step;
  };
  parts.forEach((part, i) => {
    if (part) {
      runs.push({ x, text: part });
      x += widthOf(part);
    }
    if (i < parts.length - 1) x = nextStop(x);
  });
  return { width: x, runs };
}

export function measureText(t: TextObj): { w: number; h: number; lines: string[]; paraOf: number[] } {
  const c = measureCtx();
  c.font = fontString(t);
  const inset = (t.marginL ?? 0) + (t.marginR ?? 0);
  const avail = t.boxW && t.boxW > 4 ? Math.max(8, t.boxW - inset) : 0;
  const widthOf = (str: string) => c.measureText(str).width + (t.ls + (t.kern ?? 0)) * str.length;
  const lines: string[] = [];
  const paraOf: number[] = [];
  const spaceW = c.measureText(" ").width + t.ls;
  // A line containing tab stops is laid out on the stop grid instead of being
  // word-wrapped, so tabs never collapse into a single space.
  const widthOfLine = (l: string) => (l.includes("\t") ? tabRuns(l, t.tabs, widthOf, spaceW).width : widthOf(l));
  const paras = t.text.split("\n");
  paras.forEach((para, i) => {
    const indent = t.indent ?? 0;
    const chunk = avail && !para.includes("\t") ? wrapText(para, Math.max(8, avail - indent), widthOf) : [para];
    for (const ln of chunk) {
      lines.push(ln);
      paraOf.push(i);
    }
  });
  let w = 0;
  for (const l of lines) w = Math.max(w, widthOfLine(l));
  const boxW = avail ? avail + inset : 0;
  const paraExtra = Math.max(0, paras.length - 1) * (t.paraSpacing ?? 0);
  const contentH = lines.length * t.size * t.lh + paraExtra + (t.marginT ?? 0);
  // A fixed box height (area text) makes vertical alignment use the box.
  const h = Math.max(contentH, t.size, t.boxH ?? 0);
  return { w: Math.max(boxW || w + inset, 4), h, lines, paraOf };
}

/**
 * Per-line baseline placement for a text object in its local space, honouring
 * alignment, vertical alignment, box margins, first-line indent and paragraph
 * spacing. Shared by the canvas renderer and every exporter so they agree.
 */
export interface TextRun { x: number; text: string }
export function textLayout(o: TextObj): {
  w: number; h: number; lines: string[]; xs: number[]; ys: number[];
  runs: TextRun[][]; lineW: number[];
} {
  const mt = measureText(o);
  const marginL = o.marginL ?? 0;
  const marginR = o.marginR ?? 0;
  const baseX = o.align === "left" ? -mt.w / 2 + marginL : o.align === "center" ? 0 : mt.w / 2 - marginR;
  const valign = o.valign ?? "top";
  const yOff = valign === "middle"
    ? -mt.h / 2 + (mt.h - o.size * o.lh) / 2
    : valign === "bottom" ? -mt.h / 2 + (mt.h - o.size * o.lh) : -mt.h / 2 + (o.marginT ?? 0);
  const indent = o.indent ?? 0;
  const ps = o.paraSpacing ?? 0;
  const xs: number[] = [];
  const ys: number[] = [];
  // Tab runs are measured once here so canvas, SVG and the HTML5 runtime agree.
  const runs: TextRun[][] = [];
  const lineW: number[] = [];
  const spaceW = measureStr(o, " ");
  const widthOf = (str: string) => measureStr(o, str);
  let extra = 0;
  let prev = -1;
  mt.lines.forEach((_ln, i) => {
    const para = mt.paraOf[i] ?? 0;
    const first = para !== prev;
    if (first && prev >= 0) extra += ps;
    prev = para;
    xs.push(baseX + (first ? indent : 0));
    ys.push(yOff + i * o.size * o.lh + extra);
    const ln = mt.lines[i];
    if (ln.includes("\t")) {
      const tr = tabRuns(ln, o.tabs, widthOf, spaceW);
      runs.push(tr.runs);
      lineW.push(tr.width);
    } else {
      runs.push([]);
      lineW.push(0);
    }
  });
  return { w: mt.w, h: mt.h, lines: mt.lines, xs, ys, runs, lineW };
}

// ---------- paths ----------
export function nodesToPath(nodes: PathNode[], closed: boolean, into?: Path2D): Path2D {
  const p = into ?? new Path2D();
  if (!nodes.length) return p;
  p.moveTo(nodes[0].x, nodes[0].y);
  const seg = (a: PathNode, b: PathNode) =>
    p.bezierCurveTo(a.x + a.ox, a.y + a.oy, b.x + b.ix, b.y + b.iy, b.x, b.y);
  for (let i = 1; i < nodes.length; i++) seg(nodes[i - 1], nodes[i]);
  if (closed && nodes.length > 1) {
    seg(nodes[nodes.length - 1], nodes[0]);
    p.closePath();
  }
  return p;
}

export function bezierPoint(a: PathNode, b: PathNode, t: number): Pt {
  const x0 = a.x, y0 = a.y;
  const x1 = a.x + a.ox, y1 = a.y + a.oy;
  const x2 = b.x + b.ix, y2 = b.y + b.iy;
  const x3 = b.x, y3 = b.y;
  const u = 1 - t;
  return [
    u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
    u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
  ];
}

export function flattenNodes(nodes: PathNode[], closed: boolean, steps = 16): Pt[] {
  const out: Pt[] = [];
  if (!nodes.length) return out;
  const n = nodes.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    for (let s = 0; s < steps; s++) out.push(bezierPoint(a, b, s / steps));
  }
  out.push(closed ? [nodes[0].x, nodes[0].y] : [nodes[n - 1].x, nodes[n - 1].y]);
  return out;
}

export function nodeBounds(nodes: PathNode[], closed: boolean): Rect {
  const pts = flattenNodes(nodes, closed, 10);
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Arc-length parameterised sampling of a node path (for motion paths). */
export interface PathSampler {
  at(t: number): { x: number; y: number; angle: number };
  length: number;
}
export function makeSampler(nodes: PathNode[]): PathSampler {
  const pts = flattenNodes(nodes, false, 24);
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = cum[cum.length - 1] || 1e-6;
  return {
    length: total,
    at(t: number) {
      const d = Math.max(0, Math.min(1, t)) * total;
      let lo = 0;
      let hi = cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= d) lo = mid;
        else hi = mid;
      }
      const seg = cum[hi] - cum[lo] || 1e-6;
      const f = (d - cum[lo]) / seg;
      const a = pts[lo];
      const b = pts[hi] ?? a;
      return {
        x: a[0] + (b[0] - a[0]) * f,
        y: a[1] + (b[1] - a[1]) * f,
        angle: Math.atan2(b[1] - a[1], b[0] - a[0]) / D2R,
      };
    },
  };
}

/** Tapered width at normalised distance `t` along a stroke. */
export function taperWidth(t: number, sw: number, taper: "none" | "both" | "start" | "end", minW = 0.15): number {
  if (taper === "none") return sw;
  const m = Math.max(0.01, Math.min(1, minW));
  const ramp = (u: number) => m + (1 - m) * Math.max(0, Math.min(1, u));
  if (taper === "both") return sw * ramp(2 * Math.min(t, 1 - t));
  if (taper === "start") return sw * ramp(2 * t);
  return sw * ramp(2 * (1 - t));
}

/**
 * Outline polygon of a variable-width stroke: the centreline is sampled, each
 * sample offset by half its tapered width along the local normal, and the two
 * sides are joined into one closed ring. Used by the canvas renderer and the
 * SVG / vector exporters so tapered strokes are real geometry everywhere.
 */
export function taperOutline(
  nodes: PathNode[], closed: boolean, sw: number, taper: "none" | "both" | "start" | "end", minW = 0.15,
): Pt[] {
  const pts = flattenNodes(nodes, closed, 24);
  if (pts.length < 2) return [];
  const seg: number[] = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = seg[seg.length - 1] || 1;
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const w = Math.max(0.1, taperWidth(seg[i] / total, sw, taper, minW)) / 2;
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    left.push([pts[i][0] + nx * w, pts[i][1] + ny * w]);
    right.push([pts[i][0] - nx * w, pts[i][1] - ny * w]);
  }
  return left.concat(right.reverse());
}

/** Catmull-Rom style smoothing of raw points into bezier nodes. */
export function smoothNodes(pts: Pt[], closed = false, tension = 0.5): PathNode[] {
  const n = pts.length;
  const out: PathNode[] = pts.map((p) => node(p[0], p[1]));
  if (n < 3) return out;
  for (let i = 0; i < n; i++) {
    const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const dx = (next[0] - prev[0]) * tension / 3;
    const dy = (next[1] - prev[1]) * tension / 3;
    if (!closed && i === 0) {
      out[i].ox = (pts[1][0] - pts[0][0]) / 3;
      out[i].oy = (pts[1][1] - pts[0][1]) / 3;
    } else if (!closed && i === n - 1) {
      out[i].ix = (pts[n - 2][0] - pts[n - 1][0]) / 3;
      out[i].iy = (pts[n - 2][1] - pts[n - 1][1]) / 3;
    } else {
      out[i].ix = -dx;
      out[i].iy = -dy;
      out[i].ox = dx;
      out[i].oy = dy;
    }
  }
  return out;
}

/** Ramer–Douglas–Peucker simplification. */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let md = 0;
    let mi = -1;
    const [ax, ay] = pts[s];
    const [bx, by] = pts[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps && mi > 0) {
      keep[mi] = true;
      stack.push([s, mi], [mi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Corner radii in TL, TR, BR, BL order, clamped to the rectangle. */
export function rectRadii(o: { w: number; h: number; r: number; rc?: [number, number, number, number] }): [number, number, number, number] {
  const hw = Math.abs(o.w) / 2;
  const hh = Math.abs(o.h) / 2;
  const clamp = (v: number) => Math.max(0, Math.min(v, hw, hh));
  const rc = o.rc;
  if (!rc) {
    const r = clamp(o.r);
    return [r, r, r, r];
  }
  return [clamp(rc[0]), clamp(rc[1]), clamp(rc[2]), clamp(rc[3])];
}

function rrect(p: Path2D, x: number, y: number, w: number, h: number, radii: number | [number, number, number, number]) {
  const [r0, r1, r2, r3] = typeof radii === "number" ? [radii, radii, radii, radii] : radii;
  const maxR = Math.min(Math.abs(w) / 2, Math.abs(h) / 2);
  const R = [r0, r1, r2, r3].map((v) => Math.max(0, Math.min(v, maxR)));
  if (R.every((v) => v <= 0)) {
    p.rect(x, y, w, h);
    return;
  }
  // clockwise from the top edge, rounding each corner with its own radius
  p.moveTo(x + R[0], y);
  p.lineTo(x + w - R[1], y);
  if (R[1] > 0) p.arcTo(x + w, y, x + w, y + h, R[1]);
  p.lineTo(x + w, y + h - R[2]);
  if (R[2] > 0) p.arcTo(x + w, y + h, x, y + h, R[2]);
  p.lineTo(x + R[3], y + h);
  if (R[3] > 0) p.arcTo(x, y + h, x, y, R[3]);
  p.lineTo(x, y + R[0]);
  if (R[0] > 0) p.arcTo(x, y, x + w, y, R[0]);
  p.closePath();
}

export function buildPath(o: Obj): Path2D | null {
  switch (o.kind) {
    case "rect": {
      const p = new Path2D();
      rrect(p, -o.w / 2, -o.h / 2, o.w, o.h, rectRadii(o));
      return p;
    }
    case "oval": {
      const p = new Path2D();
      const rx = Math.max(0.01, o.w / 2);
      const ry = Math.max(0.01, o.h / 2);
      const full = Math.abs(o.a1 - o.a0) >= 359.99;
      const a0 = o.a0 * D2R;
      const a1 = o.a1 * D2R;
      const ik = Math.max(0, Math.min(99, o.inner)) / 100;
      if (full && ik <= 0) {
        p.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      } else if (full) {
        p.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        p.moveTo(rx * ik, 0);
        p.ellipse(0, 0, rx * ik, ry * ik, 0, 0, Math.PI * 2, true);
      } else if (ik <= 0) {
        p.moveTo(0, 0);
        p.ellipse(0, 0, rx, ry, 0, a0, a1);
        p.closePath();
      } else {
        p.ellipse(0, 0, rx, ry, 0, a0, a1);
        p.ellipse(0, 0, rx * ik, ry * ik, 0, a1, a0, true);
        p.closePath();
      }
      return p;
    }
    case "star": {
      const p = new Path2D();
      const n = Math.max(3, Math.round(o.sides));
      const rx = o.w / 2;
      const ry = o.h / 2;
      const inner = o.star ? 1 - Math.max(0, Math.min(95, o.depth)) / 100 : 1;
      const count = o.star ? n * 2 : n;
      for (let i = 0; i < count; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
        const k = o.star && i % 2 === 1 ? inner : 1;
        const x = Math.cos(ang) * rx * k;
        const y = Math.sin(ang) * ry * k;
        if (i === 0) p.moveTo(x, y);
        else p.lineTo(x, y);
      }
      p.closePath();
      return p;
    }
    case "path": {
      const p = nodesToPath(o.nodes, o.closed);
      // Boolean results can carry hole sub-paths; appended to the same Path2D so
      // an even-odd fill punches them out.
      for (const hole of o.holes ?? []) nodesToPath(hole, true, p);
      return p;
    }
    default:
      return null;
  }
}

/** Convert primitive shapes into editable bezier path objects. */
/**
 * Path2D for a shape, run through its Asset Warp mesh when it has one. The
 * mesh is a piecewise-bilinear map, so warped output stays vector geometry.
 */
export function buildWarpedPath(o: ShapeObj): Path2D | null {
  if (!o.warp) return buildPath(o);
  const { nodes, closed } = shapeToNodes(o);
  const w = warpShapeRings({ nodes, holes: o.kind === "path" ? o.holes : undefined }, o.warp);
  const p = new Path2D();
  nodesToPath(w.nodes, closed, p);
  for (const h of w.holes ?? []) nodesToPath(h, true, p);
  return p;
}

export function shapeToNodes(o: ShapeObj): { nodes: PathNode[]; closed: boolean } {
  switch (o.kind) {
    case "path":
      return { nodes: o.nodes, closed: o.closed };
    case "rect": {
      const hw = o.w / 2, hh = o.h / 2;
      const [tl, tr, br, bl] = rectRadii(o);
      if (tl <= 0.01 && tr <= 0.01 && br <= 0.01 && bl <= 0.01) {
        return { nodes: [node(-hw, -hh), node(hw, -hh), node(hw, hh), node(-hw, hh)], closed: true };
      }
      const k = (r: number) => r * 0.5523;
      return {
        closed: true,
        nodes: [
          node(-hw + tl, -hh, -k(tl), 0, 0, 0), node(hw - tr, -hh, 0, 0, k(tr), 0),
          node(hw, -hh + tr, 0, -k(tr), 0, 0), node(hw, hh - br, 0, 0, 0, k(br)),
          node(hw - br, hh, k(br), 0, 0, 0), node(-hw + bl, hh, 0, 0, -k(bl), 0),
          node(-hw, hh - bl, 0, k(bl), 0, 0), node(-hw, -hh + tl, 0, 0, 0, -k(tl)),
        ],
      };
    }
    case "oval": {
      const rx = o.w / 2, ry = o.h / 2;
      const kx = rx * 0.5523, ky = ry * 0.5523;
      return {
        closed: true,
        nodes: [
          node(0, -ry, -kx, 0, kx, 0), node(rx, 0, 0, -ky, 0, ky),
          node(0, ry, kx, 0, -kx, 0), node(-rx, 0, 0, ky, 0, -ky),
        ],
      };
    }
    case "star": {
      const n = Math.max(3, Math.round(o.sides));
      const inner = o.star ? 1 - o.depth / 100 : 1;
      const count = o.star ? n * 2 : n;
      const nodes: PathNode[] = [];
      for (let i = 0; i < count; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
        const k = o.star && i % 2 === 1 ? inner : 1;
        nodes.push(node(Math.cos(ang) * (o.w / 2) * k, Math.sin(ang) * (o.h / 2) * k));
      }
      return { nodes, closed: true };
    }
  }
}

// ---------- bounds ----------
export function localBounds(o: Obj, doc: Doc | null, depth = 0): Rect {
  switch (o.kind) {
    case "rect":
    case "oval":
    case "star":
    case "bitmap":
      return { x: -o.w / 2, y: -o.h / 2, w: o.w, h: o.h };
    case "path": {
      const b = nodeBounds(o.nodes, o.closed);
      return b;
    }
    case "text": {
      const m = measureText(o);
      return { x: -m.w / 2, y: -m.h / 2, w: m.w, h: m.h };
    }
    case "symbol": {
      const sym = doc?.symbols[o.symbolId];
      if (!sym || depth > 5) return { x: -20, y: -20, w: 40, h: 40 };
      let r: Rect | null = null;
      for (const l of sym.layers) {
        if (l.type === "guide" || l.type === "audio") continue;
        const k = l.keys[0];
        if (!k) continue;
        for (const c of k.objs) {
          const b = worldAABB(c, doc, depth + 1);
          r = r ? unionRect(r, b) : b;
        }
      }
      return r && r.w + r.h > 0 ? r : { x: -20, y: -20, w: 40, h: 40 };
    }
  }
}

export function unionRect(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function worldCorners(o: Obj, doc: Doc | null): Pt[] {
  const b = localBounds(o, doc);
  const m = objMatrix(o);
  return [apply(m, b.x, b.y), apply(m, b.x + b.w, b.y), apply(m, b.x + b.w, b.y + b.h), apply(m, b.x, b.y + b.h)];
}
export function worldAABB(o: Obj, doc: Doc | null, depth = 0): Rect {
  const b = localBounds(o, doc, depth);
  const m = objMatrix(o);
  const cs = [apply(m, b.x, b.y), apply(m, b.x + b.w, b.y), apply(m, b.x + b.w, b.y + b.h), apply(m, b.x, b.y + b.h)];
  const xs = cs.map((c) => c[0]);
  const ys = cs.map((c) => c[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}
export function boundsOfObjs(objs: Obj[], doc: Doc | null): Rect | null {
  let r: Rect | null = null;
  for (const o of objs) {
    const b = worldAABB(o, doc);
    r = r ? unionRect(r, b) : b;
  }
  return r;
}

// ---------- hit testing ----------
let hctx: CanvasRenderingContext2D | null = null;
function hitCtx(): CanvasRenderingContext2D {
  if (!hctx) hctx = document.createElement("canvas").getContext("2d")!;
  return hctx;
}

export function hitObject(o: Obj, px: number, py: number, doc: Doc | null, tol: number): boolean {
  const inv = invert(objMatrix(o));
  if (!inv) return false;
  const [lx, ly] = apply(inv, px, py);
  const avg = (Math.abs(o.sx) + Math.abs(o.sy)) / 2 || 1;
  const lt = tol / avg;
  if (o.kind === "text" || o.kind === "bitmap" || o.kind === "symbol") {
    const b = localBounds(o, doc);
    return lx >= b.x - lt && lx <= b.x + b.w + lt && ly >= b.y - lt && ly <= b.y + b.h + lt;
  }
  const path = o.warp ? buildWarpedPath(o) : buildPath(o);
  if (!path) return false;
  const c = hitCtx();
  if (o.fill && c.isPointInPath(path, lx, ly)) return true;
  c.lineWidth = Math.max(o.stroke ? o.sw : 0, lt * 2, 0.5);
  return c.isPointInStroke(path, lx, ly);
}

export function pointInPoly(pt: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

/** Decompose a matrix into the object transform fields used by the document model. */
export function decompose(m: Mat): { x: number; y: number; sx: number; sy: number; rot: number; skx: number } {
  const sx = Math.hypot(m[0], m[1]) || 1e-6;
  const rot = Math.atan2(m[1], m[0]);
  const det = m[0] * m[3] - m[1] * m[2];
  const sy = det / sx;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const k = (m[2] * c + m[3] * s) / (sy || 1e-6);
  return { x: m[4], y: m[5], sx, sy, rot: rot / D2R, skx: Math.atan(k) / D2R };
}
