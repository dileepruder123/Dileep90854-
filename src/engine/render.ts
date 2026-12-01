import type { Doc, Fill, Layer, Obj, SymObj } from "../model/types";
import { buildPath, fontString, localBounds, measureText, objMatrix, type Rect } from "./geometry";
import { resolveLayer, timelineLength } from "./timeline";
import { rgbaCss } from "./color";
import { getImage } from "./assets";

export interface RenderOpts {
  doc: Doc;
  live: boolean; // Test Movie / export: movie clips run, buttons respond
  clock: number; // elapsed frames (fractional) for movie clips
  editor: boolean; // show guide layers, outline layers, ghost masks
  btn?: Record<string, number>;
  forceOutline?: string | null;
  depth?: number;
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
  return true;
}

function drawLayer(ctx: CanvasRenderingContext2D, l: Layer, frame: number, o: RenderOpts) {
  if (!layerShown(l, o)) return;
  const r = resolveLayer(l, frame);
  if (!r) return;
  const outline = !!o.forceOutline || (o.editor && l.outline);
  const color = o.forceOutline ?? l.color;
  for (const ob of r.objs) drawObject(ctx, ob, { outline, color, kfStart: r.kf.start, frame }, o);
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
function hasFx(ob: Obj) {
  return (
    ob.blur > 0 || ob.shBlur > 0 || ob.shDist > 0 || ob.glow > 0 || ob.tintAmt > 0 || ob.bright !== 0 ||
    (ob.kind === "symbol" && ob.alpha < 0.999)
  );
}

function filterString(ob: Obj, sc: number): string {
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
    ctx.drawImage(T.c, 0, 0);
    ctx.restore();
    release();
    return;
  }
  drawCore(ctx, ob, info, o, ob.alpha);
}

export function fillStyleFor(ctx: CanvasRenderingContext2D, f: Fill, b: Rect): string | CanvasGradient {
  if (!f) return "transparent";
  if (typeof f === "string") return f;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  let g: CanvasGradient;
  if (f.type === "linear") {
    const a = (f.angle * Math.PI) / 180;
    const half = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2 || 1;
    g = ctx.createLinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
  } else {
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(b.w, b.h) / 2 || 1);
  }
  const stops = [...f.stops].sort((p, q) => p.o - q.o);
  for (const s of stops) g.addColorStop(Math.max(0, Math.min(1, s.o)), s.c);
  return g;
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
      ctx.font = fontString(ob);
      ctx.textBaseline = "top";
      ctx.textAlign = ob.align;
      ctx.fillStyle = ob.color;
      (ctx as unknown as { letterSpacing: string }).letterSpacing = ob.ls + "px";
      const x = ob.align === "left" ? -mt.w / 2 : ob.align === "center" ? 0 : mt.w / 2;
      mt.lines.forEach((ln, i) => ctx.fillText(ln, x, -mt.h / 2 + i * ob.size * ob.lh));
      (ctx as unknown as { letterSpacing: string }).letterSpacing = "0px";
      break;
    }
    case "bitmap": {
      const img = getImage(ob.assetId);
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
      const path = buildPath(ob);
      if (!path) break;
      if (info.outline) {
        ctx.lineWidth = hair;
        ctx.strokeStyle = info.color;
        ctx.stroke(path);
        break;
      }
      if (ob.fill) {
        ctx.fillStyle = fillStyleFor(ctx, ob.fill, localBounds(ob, o.doc));
        ctx.fill(path, "nonzero");
      }
      if (ob.stroke && ob.sw > 0) {
        ctx.lineWidth = ob.sw;
        ctx.strokeStyle = ob.stroke;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.stroke(path);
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
  on: { before: number; after: number; outline: boolean }, o: RenderOpts,
) {
  const len = timelineLength(layers);
  for (const dir of [-1, 1]) {
    const n = dir < 0 ? on.before : on.after;
    for (let i = n; i >= 1; i--) {
      const f = frame + dir * i;
      if (f < 0 || f >= len) continue;
      const alpha = 0.6 * (1 - (i - 1) / (n + 0.5));
      const color = dir < 0 ? "#3b82f6" : "#22c55e";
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
  doc: Doc, frame: number, scale = 1, opts: { transparent?: boolean; clock?: number; canvas?: HTMLCanvasElement } = {},
): HTMLCanvasElement {
  const c = opts.canvas ?? document.createElement("canvas");
  c.width = Math.max(1, Math.round(doc.w * scale));
  c.height = Math.max(1, Math.round(doc.h * scale));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  if (!opts.transparent) {
    ctx.fillStyle = doc.bg;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  renderLayers(ctx, doc.layers, frame, { doc, live: true, clock: opts.clock ?? frame, editor: false });
  return c;
}
