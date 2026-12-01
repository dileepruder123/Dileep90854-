import type { BitmapObj, BlendMode, CameraState, Doc, Fill, Gradient, Layer, Obj, PatternFill, SymObj, TextObj, WarpMesh } from "../model/types";
import { aspectScale } from "../model/aspect";
import { buildPath, buildWarpedPath, fontString, lineDir, localBounds, makeSampler, measureText, objMatrix, shapeToNodes, taperOutline, textLayout, type Rect } from "./geometry";
import { isPatternFill } from "../model/types";
import { resolveLayer, timelineLength } from "./timeline";
import { rgbaCss } from "./color";
import { getImage } from "./assets";
import { applyRigToObjs } from "./rig";
import { nodeIndex } from "./warp";

export interface RenderOpts {
  doc: Doc;
  live: boolean; // Test Movie / export: movie clips run, buttons respond
  clock: number; // elapsed frames (fractional) for movie clips
  editor: boolean; // show guide layers, outline layers, ghost masks
  btn?: Record<string, number>;
  forceOutline?: string | null;
  depth?: number;
  camera?: CameraState | null; // when set, the stage is viewed through this camera
}

/** Canvas composite operations for every exposed blend mode (all genuinely supported). */
export const BLEND_MAP: Record<BlendMode, GlobalCompositeOperation> = {
  normal: "source-over",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
  difference: "difference",
  add: "lighter",
  subtract: "difference", // canvas has no subtract; difference is the closest honest mapping
  "hard-light": "overlay",
  "soft-light": "soft-light",
  "color-dodge": "color-dodge",
  "color-burn": "color-burn",
  hue: "hue",
  saturation: "saturation",
  color: "color",
  luminosity: "luminosity",
};

export const BLEND_MODES = Object.keys(BLEND_MAP) as BlendMode[];

/** Camera transform: translate focal point to centre, zoom, rotate. */
export function cameraMatrix(cam: CameraState, w: number, h: number): [number, number, number, number, number, number] {
  const r = (-cam.rot * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const z = cam.zoom || 1;
  // T(w/2,h/2) * R * S(z) * T(-cam.x,-cam.y)
  const a = c * z;
  const b = s * z;
  const cc = -s * z;
  const d = c * z;
  const tx = w / 2 - (a * cam.x + cc * cam.y);
  const ty = h / 2 - (b * cam.x + d * cam.y);
  return [a, b, cc, d, tx, ty];
}

interface DrawInfo {
  outline: boolean;
  color: string;
  kfStart: number;
  frame: number;
}

// ---------------------------------------------------------- temp canvas pool
const pool: HTMLCanvasElement[] = [];
let poolIdx = 0;
function acquire(w: number, h: number) {
  let c = pool[poolIdx];
  if (!c) {
    c = document.createElement("canvas");
    pool[poolIdx] = c;
  }
  poolIdx++;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const x = c.getContext("2d")!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.globalCompositeOperation = "source-over";
  x.filter = "none";
  x.clearRect(0, 0, w, h);
  return { c, x };
}
function release() {
  poolIdx = Math.max(0, poolIdx - 1);
}

// ---------------------------------------------------------- layers
export type Item = { layer?: Layer; mask?: Layer; masked?: Layer[] };
export function buildItems(layers: Layer[]): Item[] {
  const items: Item[] = [];
  for (let i = 0; i < layers.length; i++) {
    const L = layers[i];
    if (L.type === "mask") {
      const masked: Layer[] = [];
      let j = i + 1;
      while (j < layers.length && layers[j].type === "masked") {
        masked.push(layers[j]);
        j++;
      }
      items.push({ mask: L, masked });
      i = j - 1;
    } else items.push({ layer: L });
  }
  return items;
}

export function renderLayers(ctx: CanvasRenderingContext2D, layers: Layer[], frame: number, o: RenderOpts) {
  if ((o.depth ?? 0) > 8) return;
  const items = buildItems(layers);
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.layer) drawLayer(ctx, it.layer, frame, o);
    else if (it.mask) drawMaskGroup(ctx, it.mask, it.masked ?? [], frame, o);
  }
}

function layerShown(l: Layer, o: RenderOpts) {
  if (!l.visible || l.type === "audio") return false;
  if (l.type === "guide" && !o.editor) return false;
  if ((l.type === "folder" || l.type === "camera" || l.type === "script" || l.type === "pose") && !o.editor) return false;
  return true;
}

function drawLayer(ctx: CanvasRenderingContext2D, l: Layer, frame: number, o: RenderOpts) {
  if (!layerShown(l, o)) return;
  const r = resolveLayer(l, frame);
  if (!r) return;
  const outline = !!o.forceOutline || (o.editor && l.outline);
  const color = o.forceOutline ?? l.color;
  const opacity = l.opacity ?? 1;
  const blend = l.blend ?? "normal";
  ctx.save();
  if (opacity < 1) ctx.globalAlpha *= opacity;
  if (blend !== "normal") ctx.globalCompositeOperation = BLEND_MAP[blend];
  const objs = applyRigToObjs(r.objs, o.doc.rig, frame);
  for (const ob of objs) drawObject(ctx, ob, { outline, color, kfStart: r.kf.start, frame }, o);
  ctx.restore();
}

function drawMaskGroup(ctx: CanvasRenderingContext2D, mask: Layer, masked: Layer[], frame: number, o: RenderOpts) {
  const apply = (mask.locked || !o.editor) && mask.visible;
  if (!apply) {
    for (let i = masked.length - 1; i >= 0; i--) drawLayer(ctx, masked[i], frame, o);
    if (o.editor) {
      ctx.save();
      ctx.globalAlpha *= 0.35;
      drawLayer(ctx, mask, frame, o);
      ctx.restore();
    }
    return;
  }
  const m = ctx.getTransform();
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const A = acquire(w, h);
  A.x.setTransform(m);
  for (let i = masked.length - 1; i >= 0; i--) drawLayer(A.x, masked[i], frame, o);
  const B = acquire(w, h);
  B.x.setTransform(m);
  drawLayer(B.x, mask, frame, { ...o, forceOutline: null });
  A.x.save();
  A.x.setTransform(1, 0, 0, 1, 0, 0);
  A.x.globalCompositeOperation = "destination-in";
  A.x.drawImage(B.c, 0, 0);
  A.x.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(A.c, 0, 0);
  ctx.restore();
  release();
  release();
}

// ---------------------------------------------------------- objects
export function hasFx(ob: Obj) {
  const stack = ob.filters?.some((f) => f.on) ?? false;
  return (
    ob.blur > 0 || ob.shBlur > 0 || ob.shDist > 0 || ob.glow > 0 || ob.tintAmt > 0 || ob.bright !== 0 || stack ||
    (ob.kind === "symbol" && ob.alpha < 0.999) ||
    (ob.blend !== undefined && ob.blend !== "normal")
  );
}

export function filterString(ob: Obj, sc: number): string {
  const f: string[] = [];
  if (ob.bright !== 0) f.push(`brightness(${Math.max(0, 1 + ob.bright / 100)})`);
  if (ob.blur > 0) f.push(`blur(${(ob.blur * sc).toFixed(2)}px)`);
  if (ob.shBlur > 0 || ob.shDist > 0) {
    const a = (ob.shAngle * Math.PI) / 180;
    f.push(
      `drop-shadow(${(Math.cos(a) * ob.shDist * sc).toFixed(2)}px ${(Math.sin(a) * ob.shDist * sc).toFixed(2)}px ${(ob.shBlur * sc).toFixed(2)}px ${rgbaCss(ob.shColor)})`,
    );
  }
  if (ob.glow > 0) f.push(`drop-shadow(0px 0px ${(ob.glow * sc).toFixed(2)}px ${rgbaCss(ob.glowColor)})`);
  // Filter stack (v2): contrast/saturate/hue/sepia/grayscale/brightness/blur map
  // directly to canvas filter functions. Inner glow/shadow are approximated
  // with drop-shadow (canvas has no true inner-shadow primitive).
  for (const fl of ob.filters ?? []) {
    if (!fl.on) continue;
    switch (fl.kind) {
      case "blur": f.push(`blur(${(fl.amount * sc).toFixed(2)}px)`); break;
      case "contrast": f.push(`contrast(${Math.max(0, 1 + fl.amount / 100)})`); break;
      case "saturate": f.push(`saturate(${Math.max(0, 1 + fl.amount / 100)})`); break;
      case "hue": f.push(`hue-rotate(${fl.amount}deg)`); break;
      case "sepia": f.push(`sepia(${Math.max(0, Math.min(1, fl.amount / 100))})`); break;
      case "grayscale": f.push(`grayscale(${Math.max(0, Math.min(1, fl.amount / 100))})`); break;
      case "brightness": f.push(`brightness(${Math.max(0, 1 + fl.amount / 100)})`); break;
      case "inner-glow": f.push(`drop-shadow(0px 0px ${(fl.amount * sc).toFixed(2)}px ${rgbaCss(fl.color)})`); break;
      case "inner-shadow": f.push(`drop-shadow(0px 0px ${(fl.amount * sc).toFixed(2)}px ${rgbaCss(fl.color)})`); break;
    }
  }
  return f.length ? f.join(" ") : "none";
}

function drawObject(ctx: CanvasRenderingContext2D, ob: Obj, info: DrawInfo, o: RenderOpts) {
  if (ob.alpha <= 0) return;
  if (!info.outline && hasFx(ob)) {
    const m = ctx.getTransform();
    const T = acquire(ctx.canvas.width, ctx.canvas.height);
    T.x.setTransform(m);
    drawCore(T.x, ob, info, o, 1);
    if (ob.tintAmt > 0) {
      T.x.save();
      T.x.setTransform(1, 0, 0, 1, 0, 0);
      T.x.globalCompositeOperation = "source-atop";
      T.x.globalAlpha = ob.tintAmt;
      T.x.fillStyle = ob.tint;
      T.x.fillRect(0, 0, T.c.width, T.c.height);
      T.x.restore();
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= ob.alpha;
    const sc = Math.hypot(m.a, m.b);
    ctx.filter = filterString(ob, sc);
    if (ob.blend && ob.blend !== "normal") ctx.globalCompositeOperation = BLEND_MAP[ob.blend];
    ctx.drawImage(T.c, 0, 0);
    ctx.restore();
    release();
    return;
  }
  drawCore(ctx, ob, info, o, ob.alpha);
}

export type Paint = string | CanvasGradient | CanvasPattern;

/* ---------------------------------------------------------------- patterns */
const tileCache = new Map<string, HTMLCanvasElement>();

function patternTile(f: PatternFill, img: HTMLImageElement | null): HTMLCanvasElement | null {
  const size = Math.max(4, Math.min(256, Math.round(16 * Math.max(0.2, f.scale || 1))));
  const key = [f.pattern, f.color, f.bg, size, f.assetId ?? "", img ? (img.naturalWidth || 1) : 0].join("|");
  const hit = tileCache.get(key);
  if (hit) return hit;
  if (f.pattern === "bitmap" && !img) return null;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  if (!g) return null;
  if (f.bg && f.bg !== "transparent" && f.bg !== "#00000000") {
    g.fillStyle = f.bg;
    g.fillRect(0, 0, size, size);
  }
  g.fillStyle = f.color;
  g.strokeStyle = f.color;
  const q = size / 4;
  switch (f.pattern) {
    case "bitmap":
      if (img) g.drawImage(img, 0, 0, size, size);
      break;
    case "checker":
      g.fillRect(0, 0, q * 2, q * 2);
      g.fillRect(q * 2, q * 2, q * 2, q * 2);
      break;
    case "stripes":
      g.lineWidth = q;
      for (let d = -size; d < size * 2; d += q * 2) {
        g.beginPath();
        g.moveTo(d, 0);
        g.lineTo(d + size, size);
        g.stroke();
      }
      break;
    case "dots":
      g.beginPath();
      g.arc(q, q, q * 0.8, 0, Math.PI * 2);
      g.arc(q * 3, q * 3, q * 0.8, 0, Math.PI * 2);
      g.fill();
      break;
    case "grid":
      g.lineWidth = Math.max(1, q / 3);
      g.strokeRect(0.5, 0.5, size - 1, size - 1);
      break;
    case "zigzag":
      g.lineWidth = Math.max(1, q / 2);
      g.beginPath();
      for (let i = 0; i <= 4; i++) {
        const x = (i * size) / 4;
        const y = i % 2 ? size : size / 2;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      break;
    default:
      break;
  }
  tileCache.set(key, c);
  return c;
}

/** Build a pattern that repeats (or mirrors) a gradient ramp along the gradient axis. */
function rampPattern(ctx: CanvasRenderingContext2D, f: Gradient, b: Rect, len: number, angle: number): CanvasPattern | null {
  const reflect = f.spread === "reflect";
  const W = 256;
  const tile = document.createElement("canvas");
  tile.width = reflect ? W * 2 : W;
  tile.height = 8;
  const g = tile.getContext("2d");
  if (!g) return null;
  const stops = [...f.stops].sort((p, q) => p.o - q.o);
  const ramp = g.createLinearGradient(0, 0, W, 0);
  for (const st of stops) ramp.addColorStop(Math.max(0, Math.min(1, st.o)), st.c);
  g.fillStyle = ramp;
  g.fillRect(0, 0, W, 8);
  if (reflect) {
    g.save();
    g.translate(W * 2, 0);
    g.scale(-1, 1);
    g.fillStyle = ramp;
    g.fillRect(0, 0, W, 8);
    g.restore();
  }
  const pat = ctx.createPattern(tile, "repeat");
  if (!pat) return null;
  const periods = reflect ? 2 : 1; // how many ramps fit in one tile
  const scale = (periods * len) / tile.width;
  const a = (angle * Math.PI) / 180;
  const m = new DOMMatrix();
  m.translateSelf(b.x + b.w / 2, b.y + b.h / 2);
  m.rotateSelf((a * 180) / Math.PI);
  m.scaleSelf(scale, 1);
  m.translateSelf(-len / 2, -4);
  pat.setTransform(m);
  return pat;
}

export function paintFor(ctx: CanvasRenderingContext2D, f: Fill, b: Rect): Paint {
  if (!f) return "transparent";
  if (typeof f === "string") return f;
  if (isPatternFill(f)) {
    const tile = patternTile(f, f.assetId ? getImage(f.assetId) : null);
    if (!tile) return f.color;
    const pat = ctx.createPattern(tile, "repeat");
    if (!pat) return f.color;
    if (f.angle) {
      const m = new DOMMatrix();
      m.rotateSelf(f.angle);
      pat.setTransform(m);
    }
    return pat;
  }
  const cx = b.x + b.w / 2 + (f.gx ?? 0) * b.w;
  const cy = b.y + b.h / 2 + (f.gy ?? 0) * b.h;
  const k = f.gr ?? 1;
  const angle = f.angle;
  if (f.type === "linear") {
    const a = (angle * Math.PI) / 180;
    const half = ((Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2 || 1) * k;
    if (f.spread && f.spread !== "pad") {
      const pat = rampPattern(ctx, f, b, half * 2, angle);
      if (pat) return pat;
    }
    const g = ctx.createLinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
    const stops = [...f.stops].sort((p, q) => p.o - q.o);
    for (const s of stops) g.addColorStop(Math.max(0, Math.min(1, s.o)), s.c);
    return g;
  }
  const r = (Math.max(b.w, b.h) / 2 || 1) * k;
  const fx = Math.max(-0.95, Math.min(0.95, f.fx ?? 0));
  const fy = Math.max(-0.95, Math.min(0.95, f.fy ?? 0));
  const g = ctx.createRadialGradient(cx + fx * r, cy + fy * r, 0, cx, cy, r);
  const stops = [...f.stops].sort((p, q) => p.o - q.o);
  for (const s of stops) g.addColorStop(Math.max(0, Math.min(1, s.o)), s.c);
  return g;
}

/** Back-compat alias: gradients + patterns + solid colours all resolve through `paintFor`. */
export const fillStyleFor = paintFor;

/**
 * Draw a bitmap through its warp mesh: every grid cell is clipped to its
 * deformed quad and the matching source slice is drawn with an affine map, so
 * images bend with the mesh instead of being sheared as a whole.
 */
function drawWarpedBitmap(ctx: CanvasRenderingContext2D, ob: BitmapObj, m: WarpMesh, img: CanvasImageSource) {
  const b = localBounds(ob, null);
  const sw = b.w || 1;
  const sh = b.h || 1;
  const cellW = sw / m.cols;
  const cellH = sh / m.rows;
  const natW = (img as HTMLImageElement).naturalWidth || sw;
  const natH = (img as HTMLImageElement).naturalHeight || sh;
  for (let j = 0; j < m.rows; j++) {
    for (let i = 0; i < m.cols; i++) {
      const p00 = m.pts[nodeIndex(m, i, j)];
      const p10 = m.pts[nodeIndex(m, i + 1, j)];
      const p01 = m.pts[nodeIndex(m, i, j + 1)];
      const p11 = m.pts[nodeIndex(m, i + 1, j + 1)];
      if (!p00 || !p10 || !p01 || !p11) continue;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10.x, p10.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.lineTo(p01.x, p01.y);
      ctx.closePath();
      ctx.clip();
      const ax = (p10.x - p00.x) / cellW;
      const ay = (p10.y - p00.y) / cellW;
      const bx = (p01.x - p00.x) / cellH;
      const by = (p01.y - p00.y) / cellH;
      ctx.transform(ax, ay, bx, by, p00.x, p00.y);
      ctx.drawImage(
        img,
        (natW * i) / m.cols, (natH * j) / m.rows, natW / m.cols, natH / m.rows,
        0, 0, cellW, cellH,
      );
      ctx.restore();
    }
  }
}

/**
 * Draw a text object along a path: glyphs advance by their own width and rotate
 * to the local tangent. Off-curve glyphs simply stop at the path end.
 */
function drawTextOnPath(ctx: CanvasRenderingContext2D, ob: TextObj) {
  if (ob.tintAmt) {
    /* tint is applied by the caller through the transform/alpha stack */
  }
  ctx.font = fontString(ob);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = ob.color;
  const sampler = makeSampler(ob.pathNodes!);
  const text = ob.text.replace(/\n/g, " ");
  const widths = [...text].map((ch) => ctx.measureText(ch).width + ob.ls);
  const total = widths.reduce((a, b) => a + b, 0);
  const flip = ob.pathSided === "right" ? -1 : 1;
  const start = (ob.pathOffset ?? 0) * Math.max(0, sampler.length - total);
  let d = start;
  [...text].forEach((ch, i) => {
    const mid = d + widths[i] / 2;
    d += widths[i];
    if (ch === " ") return;
    const p = sampler.at(sampler.length ? mid / sampler.length : 0);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate((p.angle * Math.PI) / 180);
    if (flip < 0) ctx.rotate(Math.PI);
    ctx.translate(0, flip < 0 ? ob.size * 0.35 : -ob.size * 0.35);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
}

function drawCore(ctx: CanvasRenderingContext2D, ob: Obj, info: DrawInfo, o: RenderOpts, alpha: number) {
  ctx.save();
  ctx.transform(...objMatrix(ob));
  ctx.globalAlpha *= alpha;
  const m = ctx.getTransform();
  const hair = (window.devicePixelRatio || 1) / (Math.hypot(m.a, m.b) || 1);
  switch (ob.kind) {
    case "symbol":
      drawSymbol(ctx, ob, info, o);
      break;
    case "text": {
      const mt = measureText(ob);
      if (info.outline) {
        ctx.lineWidth = hair;
        ctx.strokeStyle = info.color;
        ctx.strokeRect(-mt.w / 2, -mt.h / 2, mt.w, mt.h);
        break;
      }
      // text on a path: each glyph is placed along the outline with its tangent
      if (ob.pathNodes && ob.pathNodes.length > 1) {
        drawTextOnPath(ctx, ob);
        break;
      }
      ctx.font = fontString(ob);
      ctx.textBaseline = "top";
      ctx.textAlign = ob.align;
      ctx.fillStyle = ob.color;
      (ctx as unknown as { letterSpacing: string }).letterSpacing = ob.ls + "px";
      const L = textLayout(ob);
      (ctx as { direction?: string }).direction = ob.dir === "rtl" ? "rtl" : "ltr";
      // "auto" turns on per-line direction detection (the browser applies UBA
      // reordering inside each run, so mixed scripts read correctly).
      const auto = ob.dir === "auto";
      L.lines.forEach((ln, i) => {
        if (auto) (ctx as { direction?: string }).direction = lineDir(ob, ln);
        const lx = L.xs[i];
        const yy = L.ys[i];
        const runs = L.runs[i];
        if (runs && runs.length) {
          // Tabbed line: every run is placed on its stop, so alignment is done here.
          const wLine = L.lineW[i];
          const start = ob.align === "left" ? lx : ob.align === "center" ? lx - wLine / 2 : lx - wLine;
          ctx.textAlign = "left";
          for (const r of runs) ctx.fillText(r.text, start + r.x, yy);
          if (ob.underline || ob.strike) {
            ctx.fillRect(start, yy + (ob.strike ? ob.size * 0.45 : ob.size * 0.95), wLine, Math.max(1, ob.size * 0.06));
          }
          ctx.textAlign = ob.align;
          return;
        }
        ctx.fillText(ln, lx, yy);
        if (ob.underline || ob.strike) {
          const wLine = ctx.measureText(ln).width;
          const base = ob.align === "left" ? lx : ob.align === "center" ? lx - wLine / 2 : lx - wLine;
          ctx.fillRect(base, yy + (ob.strike ? ob.size * 0.45 : ob.size * 0.95), wLine, Math.max(1, ob.size * 0.06));
        }
      });
      (ctx as unknown as { letterSpacing: string }).letterSpacing = "0px";
      (ctx as { direction?: string }).direction = "ltr";
      break;
    }
    case "bitmap": {
      const img = getImage(ob.assetId);
      if (img && ob.warp) {
        drawWarpedBitmap(ctx, ob, ob.warp, img);
        break;
      }
      if (info.outline) {
        ctx.lineWidth = hair;
        ctx.strokeStyle = info.color;
        ctx.strokeRect(-ob.w / 2, -ob.h / 2, ob.w, ob.h);
      } else if (img) ctx.drawImage(img, -ob.w / 2, -ob.h / 2, ob.w, ob.h);
      else {
        ctx.fillStyle = "#555";
        ctx.fillRect(-ob.w / 2, -ob.h / 2, ob.w, ob.h);
      }
      break;
    }
    default: {
      const path = ob.warp ? buildWarpedPath(ob) : buildPath(ob);
      if (!path) break;
      if (info.outline) {
        ctx.lineWidth = hair;
        ctx.strokeStyle = info.color;
        ctx.stroke(path);
        break;
      }
      if (ob.fill) {
        ctx.fillStyle = fillStyleFor(ctx, ob.fill, localBounds(ob, o.doc));
        // Path objects with hole sub-paths always fill even-odd.
        ctx.fill(path, ob.kind === "path" && ob.holes?.length ? "evenodd" : "nonzero");
      }
      if (ob.stroke && ob.sw > 0) {
        ctx.strokeStyle = ob.stroke;
        const ss = ob.strokeStyle;
        ctx.lineJoin = ss?.join ?? "round";
        ctx.lineCap = ss?.cap ?? "round";
        if (ss?.miter) ctx.miterLimit = ss.miter;
        const taper = ss?.taper ?? "none";
        if (taper !== "none" && (ob.kind === "path" || ob.kind === "rect" || ob.kind === "oval" || ob.kind === "star")) {
          // Variable width: build the outline polygon and fill it, so the taper is
          // real geometry (the exporters emit the same polygon).
          const { nodes, closed } = shapeToNodes(ob);
          const poly = taperOutline(nodes, closed, ob.sw, taper, ss?.minWidth ?? 0.15);
          if (poly.length > 2) {
            const p = new Path2D();
            p.moveTo(poly[0][0], poly[0][1]);
            for (let i = 1; i < poly.length; i++) p.lineTo(poly[i][0], poly[i][1]);
            p.closePath();
            ctx.fillStyle = ob.stroke;
            ctx.fill(p);
            ctx.setLineDash([]);
            break;
          }
        }
        const align = ss?.align ?? "center";
        if (align !== "center") {
          // Inside/outside alignment: half the stroke is clipped away, so draw double width.
          const b = localBounds(ob, o.doc);
          const big = new Path2D();
          big.rect(b.x - 10000, b.y - 10000, b.w + 20000, b.h + 20000);
          ctx.save();
          if (align === "inside") {
            ctx.clip(path);
          } else {
            big.addPath(path);
            ctx.clip(big, "evenodd");
          }
          ctx.lineWidth = ob.sw * 2;
          if (ss?.dash?.length) ctx.setLineDash(ss.dash);
          ctx.stroke(path);
          ctx.restore();
          ctx.setLineDash([]);
          break;
        }
        ctx.lineWidth = ob.sw;
        if (ss?.dash?.length) ctx.setLineDash(ss.dash);
        ctx.stroke(path);
        ctx.setLineDash([]);
      }
    }
  }
  ctx.restore();
}

export function symbolFrame(ob: SymObj, kind: string, len: number, kfStart: number, frame: number, o: RenderOpts): number {
  if (kind === "graphic") {
    const off = frame - kfStart;
    if (ob.loop === "loop") return (((ob.first + off) % len) + len) % len;
    if (ob.loop === "once") return Math.max(0, Math.min(len - 1, ob.first + off));
    return Math.max(0, Math.min(len - 1, ob.first));
  }
  if (kind === "movieclip") return o.live ? Math.floor(o.clock + ob.first) % len : 0;
  return Math.min(len - 1, o.btn?.[ob.id] ?? 0);
}

function drawSymbol(ctx: CanvasRenderingContext2D, ob: SymObj, info: DrawInfo, o: RenderOpts) {
  const sym = o.doc.symbols[ob.symbolId];
  if (!sym) return;
  const len = timelineLength(sym.layers);
  const lf = symbolFrame(ob, sym.type, len, info.kfStart, info.frame, o);
  renderLayers(ctx, sym.layers, lf, {
    ...o,
    depth: (o.depth ?? 0) + 1,
    forceOutline: info.outline ? info.color : null,
  });
}

// ---------------------------------------------------------- onion skin
export function renderOnion(
  ctx: CanvasRenderingContext2D, layers: Layer[], frame: number,
  on: { before: number; after: number; outline: boolean; colorBefore?: string; colorAfter?: string; opacity?: number }, o: RenderOpts,
) {
  const len = timelineLength(layers);
  for (const dir of [-1, 1]) {
    const n = dir < 0 ? on.before : on.after;
    for (let i = n; i >= 1; i--) {
      const f = frame + dir * i;
      if (f < 0 || f >= len) continue;
      const base = Math.max(0.05, Math.min(1, on.opacity ?? 0.6));
      const alpha = base * (1 - (i - 1) / (n + 0.5));
      const color = dir < 0 ? on.colorBefore ?? "#3b82f6" : on.colorAfter ?? "#22c55e";
      if (on.outline) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha + 0.25);
        renderLayers(ctx, layers, f, { ...o, editor: false, forceOutline: color });
        ctx.restore();
      } else {
        const m = ctx.getTransform();
        const T = acquire(ctx.canvas.width, ctx.canvas.height);
        T.x.setTransform(m);
        renderLayers(T.x, layers, f, { ...o, editor: false, forceOutline: null });
        T.x.save();
        T.x.setTransform(1, 0, 0, 1, 0, 0);
        T.x.globalCompositeOperation = "source-atop";
        T.x.globalAlpha = 0.6;
        T.x.fillStyle = color;
        T.x.fillRect(0, 0, T.c.width, T.c.height);
        T.x.restore();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.drawImage(T.c, 0, 0);
        ctx.restore();
        release();
      }
    }
  }
}

// ---------------------------------------------------------- headless frame rendering (export / thumbnails)
export function renderFrameToCanvas(
  doc: Doc, frame: number, scale = 1, opts: { transparent?: boolean; clock?: number; canvas?: HTMLCanvasElement; camera?: CameraState | null } = {},
): HTMLCanvasElement {
  const c = opts.canvas ?? document.createElement("canvas");
  // Pixel/display aspect ratio stretches the rendered frame (square = no-op).
  const [, ay] = aspectScale(doc);
  c.width = Math.max(1, Math.round(doc.w * scale));
  c.height = Math.max(1, Math.round(doc.h * scale * ay));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  if (!opts.transparent) {
    ctx.fillStyle = doc.bg;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.setTransform(scale, 0, 0, scale * ay, 0, 0);
  const cam = opts.camera ?? null;
  if (cam) ctx.transform(...cameraMatrix(cam, doc.w, doc.h));
  renderLayers(ctx, doc.layers, frame, { doc, live: true, clock: opts.clock ?? frame, editor: false, camera: cam });
  return c;
}
