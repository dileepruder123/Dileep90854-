import type { Doc, Fill, Layer, Obj, OvalObj, PathNode, StrokeStyle } from "../model/types";
import { renderFrameToCanvas, buildItems, symbolFrame, filterString, BLEND_MAP } from "../engine/render";
import { resolveLayer, timelineLength } from "../engine/timeline";
import { aspectScale } from "../model/aspect";
import { detectDir, localBounds, objMatrix, shapeToNodes, mul, IDENT, fontString, taperOutline, textLayout, type Mat, type Rect } from "../engine/geometry";
import { isPatternFill } from "../model/types";
import type { PatternFill } from "../model/types";
import { RUNTIME_JS } from "./runtime";
import { cameraAt, cameraAnimated } from "../engine/camera";
import { cameraMatrix as cameraMatrixFor } from "../engine/render";
import { parseColor } from "../engine/color";
import { getImageData, getSound, audioCtx } from "../engine/assets";
import { makeZip } from "./zip";
import { encodeGif } from "./gif";
import { downloadBlob, safeName } from "./project";
import { warpShapeRings } from "../engine/warp";

export interface Token {
  cancelled: boolean;
}
export type Progress = (p: number, msg?: string) => void;

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const canvasBlob = (c: HTMLCanvasElement, type = "image/png", q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Canvas export failed"))), type, q));

export function docLength(doc: Doc) {
  return timelineLength(doc.layers);
}

export async function exportPNG(doc: Doc, frame: number, scale: number, transparent: boolean, jpg = false, quality = 0.92) {
  const c = renderFrameToCanvas(doc, frame, scale, {
    transparent: transparent && !jpg,
    camera: cameraAnimated(doc) ? cameraAt(doc, frame) : null,
  });
  const blob = await canvasBlob(c, jpg ? "image/jpeg" : "image/png", quality);
  if (blob.size < 50) throw new Error("Rendered image is empty");
  downloadBlob(blob, `${safeName(doc.name)}_${String(frame + 1).padStart(4, "0")}.${jpg ? "jpg" : "png"}`);
  return blob.size;
}

export async function exportSequence(
  doc: Doc, from: number, to: number, scale: number, transparent: boolean, fmt: "png" | "jpg" | "svg",
  onP: Progress, tok: Token,
) {
  const files: { name: string; data: Uint8Array }[] = [];
  const n = to - from + 1;
  for (let f = from; f <= to; f++) {
    if (tok.cancelled) throw new Error("Cancelled");
    const name = `${safeName(doc.name)}_${String(f + 1).padStart(4, "0")}.${fmt}`;
    if (fmt === "svg") files.push({ name, data: new TextEncoder().encode(frameToSVG(doc, f)) });
    else {
      const c = renderFrameToCanvas(doc, f, scale, {
      transparent: transparent && fmt === "png",
      camera: cameraAnimated(doc) ? cameraAt(doc, f) : null,
    });
      const b = await canvasBlob(c, fmt === "png" ? "image/png" : "image/jpeg", 0.92);
      files.push({ name, data: new Uint8Array(await b.arrayBuffer()) });
    }
    onP((f - from + 1) / n, `Frame ${f - from + 1} / ${n}`);
    await tick();
  }
  const blob = makeZip(files);
  downloadBlob(blob, `${safeName(doc.name)}_${fmt}_sequence.zip`);
  return { size: blob.size, count: files.length };
}

export async function exportGIF(doc: Doc, from: number, to: number, scale: number, onP: Progress, tok: Token) {
  const frames: Uint8ClampedArray[] = [];
  const n = to - from + 1;
  let w = 0;
  let h = 0;
  for (let f = from; f <= to; f++) {
    if (tok.cancelled) throw new Error("Cancelled");
    const c = renderFrameToCanvas(doc, f, scale, { camera: cameraAnimated(doc) ? cameraAt(doc, f) : null });
    w = c.width;
    h = c.height;
    frames.push(c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, w, h).data);
    onP(((f - from + 1) / n) * 0.6, `Rendering ${f - from + 1} / ${n}`);
    await tick();
  }
  onP(0.7, "Quantising colours & encoding…");
  await tick();
  const blob = encodeGif(frames, w, h, 100 / doc.fps, 0);
  const head = new TextDecoder().decode(new Uint8Array(await blob.slice(0, 6).arrayBuffer()));
  if (head !== "GIF89a") throw new Error("GIF encoding failed");
  onP(1, "Done");
  downloadBlob(blob, `${safeName(doc.name)}.gif`);
  return { size: blob.size, count: frames.length };
}

export function videoSupport(): { ok: boolean; mime: string } {
  if (typeof MediaRecorder === "undefined") return { ok: false, mime: "" };
  for (const m of ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) {
    if (MediaRecorder.isTypeSupported(m)) return { ok: true, mime: m };
  }
  return { ok: false, mime: "" };
}

export async function exportWebM(doc: Doc, from: number, to: number, scale: number, withAudio: boolean, onP: Progress, tok: Token) {
  const sup = videoSupport();
  if (!sup.ok) throw new Error("This browser cannot record WebM video (MediaRecorder unavailable).");
  const canvas = document.createElement("canvas");
  renderFrameToCanvas(doc, from, scale, { canvas });
  const stream = canvas.captureStream(doc.fps);
  let stopAudio: (() => void) | null = null;
  if (withAudio) {
    try {
      const ctx = audioCtx();
      const dest = ctx.createMediaStreamDestination();
      const nodes: AudioBufferSourceNode[] = [];
      const t0 = ctx.currentTime + 0.1;
      for (const l of doc.layers) {
        if (l.type !== "audio" || !l.visible) continue;
        for (const c of l.clips) {
          const snd = getSound(c.soundId);
          if (!snd?.buffer) continue;
          const startSec = (c.start - from) / doc.fps;
          const src = ctx.createBufferSource();
          src.buffer = snd.buffer;
          src.loop = c.loop;
          const g = ctx.createGain();
          g.gain.value = c.volume;
          src.connect(g).connect(dest);
          if (startSec >= 0) src.start(t0 + startSec);
          else if (-startSec < snd.buffer.duration) src.start(t0, -startSec);
          nodes.push(src);
        }
      }
      if (nodes.length) {
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
        stopAudio = () => nodes.forEach((n) => { try { n.stop(); } catch { /* ended */ } });
      }
    } catch {
      /* audio is optional */
    }
  }
  const chunks: Blob[] = [];
  const rec = new MediaRecorder(stream, { mimeType: sup.mime, videoBitsPerSecond: 8_000_000 });
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
  rec.start(250);
  const n = to - from + 1;
  const t0 = performance.now();
  try {
    for (let f = from; f <= to; f++) {
      if (tok.cancelled) throw new Error("Cancelled");
      renderFrameToCanvas(doc, f, scale, { canvas, camera: cameraAnimated(doc) ? cameraAt(doc, f) : null });
      const wait = t0 + ((f - from + 1) * 1000) / doc.fps - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      onP((f - from + 1) / n, `Recording ${f - from + 1} / ${n} (real-time)`);
    }
  } finally {
    rec.stop();
    stopAudio?.();
    stream.getTracks().forEach((t) => t.stop());
  }
  await stopped;
  const blob = new Blob(chunks, { type: "video/webm" });
  if (blob.size < 100) throw new Error("Recorded video is empty");
  downloadBlob(blob, `${safeName(doc.name)}.webm`);
  return { size: blob.size, count: n };
}

// ------------------------------------------------------------------ HTML5 (baked frames player)
export async function exportHTML5(doc: Doc, from: number, to: number, scale: number, quality: number, loop: boolean, onP: Progress, tok: Token) {
  const frames: string[] = [];
  const n = to - from + 1;
  for (let f = from; f <= to; f++) {
    if (tok.cancelled) throw new Error("Cancelled");
    const c = renderFrameToCanvas(doc, f, scale, { camera: cameraAnimated(doc) ? cameraAt(doc, f) : null });
    frames.push(c.toDataURL("image/jpeg", quality));
    onP((f - from + 1) / n, `Baking frame ${f - from + 1} / ${n}`);
    await tick();
  }
  const data = JSON.stringify({ w: doc.w, h: doc.h, fps: doc.fps, loop, bg: doc.bg, frames });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${doc.name.replace(/</g, "")}</title>
<style>html,body{margin:0;height:100%;background:#0d0d10;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif}
canvas{max-width:100vw;max-height:100vh;box-shadow:0 10px 50px #000a;cursor:pointer}</style></head><body><canvas id="c"></canvas>
<script>
const D=${data};const c=document.getElementById('c');c.width=D.w*${scale};c.height=D.h*${scale};const x=c.getContext('2d');
const imgs=D.frames.map(s=>{const i=new Image();i.src=s;return i});let i=0,play=true,last=performance.now(),acc=0;
c.onclick=()=>{play=!play};
function loop(t){if(play){acc+=t-last;const st=1000/D.fps;while(acc>=st){acc-=st;i++;if(i>=imgs.length){if(D.loop)i=0;else{i=imgs.length-1;play=false}}}}last=t;
const im=imgs[i];if(im&&im.complete)x.drawImage(im,0,0);requestAnimationFrame(loop)}
requestAnimationFrame(loop);
</script></body></html>`;
  const blob = new Blob([html], { type: "text/html" });
  downloadBlob(blob, `${safeName(doc.name)}.html`);
  return { size: blob.size, count: n };
}

// ------------------------------------------------------------------ SVG
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n: number) => (Math.round(n * 1000) / 1000).toString();

function nodesD(nodes: PathNode[], closed: boolean): string {
  if (!nodes.length) return "";
  let d = `M${num(nodes[0].x)} ${num(nodes[0].y)}`;
  const seg = (a: PathNode, b: PathNode) =>
    ` C${num(a.x + a.ox)} ${num(a.y + a.oy)} ${num(b.x + b.ix)} ${num(b.y + b.iy)} ${num(b.x)} ${num(b.y)}`;
  for (let i = 1; i < nodes.length; i++) d += seg(nodes[i - 1], nodes[i]);
  if (closed) d += seg(nodes[nodes.length - 1], nodes[0]) + "Z";
  return d;
}

function shapeD(o: Exclude<Obj, { kind: "text" | "symbol" | "bitmap" }>): { d: string; evenodd: boolean } {
  if (o.warp) {
    // Asset Warp: emit the deformed outline so SVG and the published player
    // match the stage exactly (vector, not a raster fallback).
    const s = shapeToNodes(o);
    const w = warpShapeRings({ nodes: s.nodes, holes: o.kind === "path" ? o.holes : undefined }, o.warp);
    const holes = w.holes ?? [];
    return {
      d: nodesD(w.nodes, s.closed) + holes.map((h) => nodesD(h, true)).join(""),
      evenodd: true,
    };
  }
  if (o.kind === "oval") {
    const full = Math.abs(o.a1 - o.a0) >= 359.99;
    const ik = Math.max(0, Math.min(99, o.inner)) / 100;
    if (full) {
      let d = (() => {
        const s = shapeToNodes(o);
        return nodesD(s.nodes, s.closed);
      })();
      if (ik > 0) {
        const inner: OvalObj = { ...o, w: o.w * ik, h: o.h * ik };
        const s = shapeToNodes(inner);
        d += nodesD(s.nodes, s.closed);
      }
      return { d, evenodd: true };
    }
    const pts: string[] = [];
    const steps = 48;
    const A0 = (o.a0 * Math.PI) / 180;
    const A1 = (o.a1 * Math.PI) / 180;
    for (let i = 0; i <= steps; i++) {
      const a = A0 + ((A1 - A0) * i) / steps;
      pts.push(`${num((Math.cos(a) * o.w) / 2)} ${num((Math.sin(a) * o.h) / 2)}`);
    }
    if (ik > 0) {
      for (let i = steps; i >= 0; i--) {
        const a = A0 + ((A1 - A0) * i) / steps;
        pts.push(`${num((Math.cos(a) * o.w * ik) / 2)} ${num((Math.sin(a) * o.h * ik) / 2)}`);
      }
    } else pts.push("0 0");
    return { d: "M" + pts.join(" L") + "Z", evenodd: false };
  }
  const s = shapeToNodes(o);
  const holes = o.kind === "path" ? o.holes ?? [] : [];
  const holeD = holes.map((h) => nodesD(h, true)).join("");
  if (o.kind === "star" || (o.kind === "rect" && o.r <= 0.01)) {
    return { d: "M" + s.nodes.map((n) => `${num(n.x)} ${num(n.y)}`).join(" L") + "Z" + holeD, evenodd: holes.length > 0 };
  }
  return { d: nodesD(s.nodes, s.closed) + holeD, evenodd: holes.length > 0 };
}

export function frameToSVG(doc: Doc, frame: number): string {
  const defs: string[] = [];
  let n = 0;
  const nid = (p: string) => `${p}${++n}`;

  const patternDef = (f: PatternFill, attr: "fill" | "stroke"): string => {
    const id = nid("p");
    const size = Math.max(4, Math.round(16 * Math.max(0.2, f.scale || 1)));
    const [cr, cg, cb] = parseColor(f.color);
    const [br, bgc, bb, ba] = parseColor(f.bg);
    let motif = "";
    const q = size / 4;
    switch (f.pattern) {
      case "bitmap": {
        const data = f.assetId ? getImageData(f.assetId) : null;
        if (data) motif = `<image href="${data}" x="0" y="0" width="${size}" height="${size}" preserveAspectRatio="none"/>`;
        break;
      }
      case "checker":
        motif = `<rect x="0" y="0" width="${num(q * 2)}" height="${num(q * 2)}" fill="rgb(${cr},${cg},${cb})"/><rect x="${num(q * 2)}" y="${num(q * 2)}" width="${num(q * 2)}" height="${num(q * 2)}" fill="rgb(${cr},${cg},${cb})"/>`;
        break;
      case "stripes":
        motif = `<g stroke="rgb(${cr},${cg},${cb})" stroke-width="${num(q)}"><path d="M${num(-q)} 0L${num(size - q)} ${num(size)}M${num(q)} 0L${num(size + q)} ${num(size)}"/></g>`;
        break;
      case "dots":
        motif = `<g fill="rgb(${cr},${cg},${cb})"><circle cx="${num(q)}" cy="${num(q)}" r="${num(q * 0.8)}"/><circle cx="${num(q * 3)}" cy="${num(q * 3)}" r="${num(q * 0.8)}"/></g>`;
        break;
      case "grid":
        motif = `<rect x="0.5" y="0.5" width="${num(size - 1)}" height="${num(size - 1)}" fill="none" stroke="rgb(${cr},${cg},${cb})" stroke-width="${num(Math.max(1, q / 3))}"/>`;
        break;
      case "zigzag":
        motif = `<path d="M0 ${num(size / 2)}L${num(size / 4)} ${num(size)}L${num(size / 2)} ${num(size / 2)}L${num((size * 3) / 4)} ${num(size)}L${num(size)} ${num(size / 2)}" fill="none" stroke="rgb(${cr},${cg},${cb})" stroke-width="${num(Math.max(1, q / 2))}"/>`;
        break;
      default:
        break;
    }
    const bgRect = ba > 0 ? `<rect x="0" y="0" width="${size}" height="${size}" fill="rgb(${br},${bgc},${bb})" fill-opacity="${num(ba)}"/>` : "";
    defs.push(
      `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${size}" height="${size}"` +
        (f.angle ? ` patternTransform="rotate(${num(f.angle)})"` : "") +
        `>${bgRect}${motif}</pattern>`,
    );
    return `${attr}="url(#${id})"`;
  };

  const paint = (f: Fill, b: Rect, attr: "fill" | "stroke"): string => {
    if (!f) return `${attr}="none"`;
    if (typeof f === "string") {
      const [r, g, bl, a] = parseColor(f);
      return `${attr}="rgb(${r},${g},${bl})"${a < 1 ? ` ${attr}-opacity="${num(a)}"` : ""}`;
    }
    if (isPatternFill(f)) return patternDef(f, attr);
    const id = nid("g");
    const stops = [...f.stops]
      .sort((p, q) => p.o - q.o)
      .map((s) => {
        const [r, g, bl, a] = parseColor(s.c);
        return `<stop offset="${num(s.o)}" stop-color="rgb(${r},${g},${bl})" stop-opacity="${num(a)}"/>`;
      })
      .join("");
    const cx = b.x + b.w / 2 + (f.gx ?? 0) * b.w;
    const cy = b.y + b.h / 2 + (f.gy ?? 0) * b.h;
    const gk = f.gr ?? 1;
    if (f.type === "linear") {
      const a = (f.angle * Math.PI) / 180;
      const half = ((Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2 || 1) * gk;
      const spread = f.spread && f.spread !== "pad" ? ` spreadMethod="${f.spread}"` : "";
      defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse"${spread} x1="${num(cx - Math.cos(a) * half)}" y1="${num(cy - Math.sin(a) * half)}" x2="${num(cx + Math.cos(a) * half)}" y2="${num(cy + Math.sin(a) * half)}">${stops}</linearGradient>`);
    } else {
      const r = (Math.max(b.w, b.h) / 2 || 1) * gk;
      const fx = cx + Math.max(-0.95, Math.min(0.95, f.fx ?? 0)) * r;
      const fy = cy + Math.max(-0.95, Math.min(0.95, f.fy ?? 0)) * r;
      const spread = f.spread && f.spread !== "pad" ? ` spreadMethod="${f.spread}"` : "";
      defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse"${spread} cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fx="${num(fx)}" fy="${num(fy)}">${stops}</radialGradient>`);
    }
    return `${attr}="url(#${id})"`;
  };

  const objSVG = (o: Obj, kfStart: number, f: number, depth: number): string => {
    if (o.alpha <= 0 || depth > 8) return "";
    let inner = "";
    if (o.kind === "symbol") {
      const sym = doc.symbols[o.symbolId];
      if (!sym) return "";
      const len = timelineLength(sym.layers);
      const lf = symbolFrame(o, sym.type, len, kfStart, f, { doc, live: true, clock: frame, editor: false });
      inner = layersSVG(sym.layers, lf, depth + 1);
    } else if (o.kind === "text") {
      const L = textLayout(o);
      const anchor = o.align === "left" ? "start" : o.align === "center" ? "middle" : "end";
      // Tab runs are written as separate tspans at their stop positions.
      const tspans = L.lines
        .map((ln, i) => {
          const runs = L.runs[i];
          if (runs && runs.length) {
            const wLine = L.lineW[i] ?? 0;
            const start = o.align === "left" ? (L.xs[i] ?? 0) : o.align === "center" ? (L.xs[i] ?? 0) - wLine / 2 : (L.xs[i] ?? 0) - wLine;
            return runs.map((r) => `<tspan x="${num(start + r.x)}" y="${num(L.ys[i] ?? 0)}">${esc(r.text)}</tspan>`).join("");
          }
          return `<tspan x="${num(L.xs[i] ?? 0)}" y="${num(L.ys[i] ?? 0)}">${esc(ln)}</tspan>`;
        })
        .join("");
      const anchorAttr = L.runs.some((r) => r.length) ? "start" : anchor;
      const [r, g, b, a] = parseColor(o.color);
      inner = `<text font-family="${esc(o.font)}" font-size="${o.size}" ${o.bold ? 'font-weight="bold"' : ""} ${o.italic ? 'font-style="italic"' : ""} letter-spacing="${o.ls}" text-anchor="${anchorAttr}" dominant-baseline="hanging" direction="${o.dir === "rtl" ? "rtl" : o.dir === "auto" ? (detectDir(o.text) === "rtl" ? "rtl" : "ltr") : "ltr"}" unicode-bidi="plaintext" fill="rgb(${r},${g},${b})" fill-opacity="${num(a)}">${tspans}</text>`;
    } else if (o.kind === "bitmap") {
      const data = getImageData(o.assetId);
      inner = data ? `<image href="${data}" x="${num(-o.w / 2)}" y="${num(-o.h / 2)}" width="${num(o.w)}" height="${num(o.h)}"/>` : "";
    } else {
      const { d, evenodd } = shapeD(o);
      const b = localBounds(o, doc);
      const st = o.strokeStyle;
      // Tapered strokes become real geometry (the same outline polygon the canvas uses).
      const taper = st?.taper ?? "none";
      let taperD = "";
      if (o.stroke && o.sw > 0 && taper !== "none") {
        const { nodes, closed } = shapeToNodes(o);
        const poly = taperOutline(nodes, closed, o.sw, taper, st?.minWidth ?? 0.15);
        if (poly.length > 2) taperD = polyToD(poly);
      }
      const strokeAttrs = o.stroke && o.sw > 0 && !taperD
        ? `${paint(o.stroke, b, "stroke")} stroke-width="${num(o.sw)}"` +
          ` stroke-linejoin="${st?.join ?? "round"}" stroke-linecap="${st?.cap ?? "round"}"` +
          (st?.join === "miter" && typeof st.miter === "number" ? ` stroke-miterlimit="${num(st.miter)}"` : "") +
          (st?.dash && st.dash.length ? ` stroke-dasharray="${st.dash.map(num).join(" ")}"` : "")
        : "";
      const taperPart = taperD ? `<path d="${taperD}" ${paint(o.stroke, b, "fill")}/>` : "";
      const align = st?.align ?? "center";
      const body = `<path d="${d}" ${paint(o.fill, b, "fill")} ${evenodd ? 'fill-rule="evenodd"' : ""} ${strokeAttrs}/>${taperPart}`;
      if (align !== "center" && !taperD && o.stroke && o.sw > 0) {
        // Inside/outside alignment: clip the doubled stroke at the object outline.
        const cid = nid("c");
        const b2 = localBounds(o, doc);
        if (align === "inside") {
          defs.push(`<clipPath id="${cid}"><path d="${d}" ${evenodd ? 'fill-rule="evenodd"' : ""}/></clipPath>`);
        } else {
          const r = `M${num(b2.x - 10000)} ${num(b2.y - 10000)}H${num(b2.x + b2.w + 10000)}V${num(b2.y + b2.h + 10000)}H${num(b2.x - 10000)}Z`;
          defs.push(`<clipPath id="${cid}"><path clip-rule="evenodd" d="${r}${d}"/></clipPath>`);
        }
        inner = `<g clip-path="url(#${cid})"><path d="${d}" ${paint(o.stroke, b, "stroke")} stroke-width="${num(o.sw * 2)}" stroke-linejoin="${st?.join ?? "round"}" stroke-linecap="${st?.cap ?? "round"}"/></g>${body}`;
      } else {
        inner = body;
      }
    }
    const m = objMatrix(o);
    let attrs = `transform="matrix(${m.map(num).join(" ")})"`;
    if (o.alpha < 1) attrs += ` opacity="${num(o.alpha)}"`;
    if (o.blur > 0 || o.shBlur > 0 || o.shDist > 0 || o.glow > 0) {
      const id = nid("f");
      let prim = "";
      if (o.blur > 0) prim += `<feGaussianBlur stdDeviation="${num(o.blur)}"/>`;
      if (o.shBlur > 0 || o.shDist > 0) {
        const a = (o.shAngle * Math.PI) / 180;
        const [r, g, b, al] = parseColor(o.shColor);
        prim += `<feDropShadow dx="${num(Math.cos(a) * o.shDist)}" dy="${num(Math.sin(a) * o.shDist)}" stdDeviation="${num(o.shBlur / 2)}" flood-color="rgb(${r},${g},${b})" flood-opacity="${num(al)}"/>`;
      }
      if (o.glow > 0) {
        const [r, g, b, al] = parseColor(o.glowColor);
        prim += `<feDropShadow dx="0" dy="0" stdDeviation="${num(o.glow / 2)}" flood-color="rgb(${r},${g},${b})" flood-opacity="${num(al)}"/>`;
      }
      defs.push(`<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%">${prim}</filter>`);
      attrs += ` filter="url(#${id})"`;
    }
    return `<g ${attrs}>${inner}</g>`;
  };

  const layerSVG = (l: Layer, f: number, depth: number): string => {
    if (!l.visible || l.type === "audio" || l.type === "guide") return "";
    const r = resolveLayer(l, f);
    if (!r) return "";
    return r.objs.map((o) => objSVG(o, r.kf.start, f, depth)).join("");
  };

  const layersSVG = (layers: Layer[], f: number, depth: number): string => {
    const items = buildItems(layers);
    let out = "";
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.layer) out += layerSVG(it.layer, f, depth);
      else if (it.mask) {
        const r = it.mask.visible ? resolveLayer(it.mask, f) : null;
        const masked = [...(it.masked ?? [])].reverse().map((l) => layerSVG(l, f, depth)).join("");
        if (!r) {
          out += masked;
          continue;
        }
        const id = nid("c");
        const shapes = r.objs
          .map((o) => {
            const m = objMatrix(o);
            if (o.kind === "text" || o.kind === "symbol" || o.kind === "bitmap") {
              const b = localBounds(o, doc);
              return `<rect transform="matrix(${m.map(num).join(" ")})" x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}"/>`;
            }
            return `<path transform="matrix(${m.map(num).join(" ")})" d="${shapeD(o).d}"/>`;
          })
          .join("");
        defs.push(`<clipPath id="${id}">${shapes}</clipPath>`);
        out += `<g clip-path="url(#${id})">${masked}</g>`;
      }
    }
    return out;
  };

  const bodyRaw = layersSVG(doc.layers, frame, 0);
  // Camera pass: keep the SVG in sync with the canvas renderer when the document
  // animates a camera layer.
  const cam = cameraAnimated(doc) ? cameraAt(doc, frame) : null;
  const camM = cam ? cameraMatrixFor(cam, doc.w, doc.h) : null;
  const body = camM
    ? `<g transform="matrix(${camM.map(num).join(" ")})">${bodyRaw}</g>`
    : bodyRaw;
  const [r, g, b] = parseColor(doc.bg);
  // Pixel aspect: stretch the drawing vertically inside a taller viewBox.
  const [, ay] = aspectScale(doc);
  const outH = doc.h * ay;
  const inner = ay === 1 ? body : `<g transform="scale(1 ${num(ay)})">${body}</g>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${doc.w}" height="${num(outH)}" viewBox="0 0 ${doc.w} ${num(outH)}"><defs>${defs.join("")}</defs><rect width="${doc.w}" height="${num(outH)}" fill="rgb(${r},${g},${b})"/>${inner}</svg>`;
}

export function exportSVG(doc: Doc, frame: number) {
  const svg = frameToSVG(doc, frame);
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (parsed.querySelector("parsererror")) throw new Error("Generated SVG is not well-formed");
  const blob = new Blob([svg], { type: "image/svg+xml" });
  downloadBlob(blob, `${safeName(doc.name)}_${String(frame + 1).padStart(4, "0")}.svg`);
  return blob.size;
}

// ------------------------------------------------------------- sprite sheet
export interface SpriteSheetOptions {
  padding?: number; // gutter in px (default 2)
  powerOfTwo?: boolean; // pad the atlas to the next power-of-two size
}

/**
 * Pack frames into a single texture atlas + JSON metadata (ZIP).
 * The atlas is a real PNG; `sheet.json` follows the widely used
 * frame/sourceSize/duration layout so engines can consume it directly.
 */
export async function exportSpriteSheet(
  doc: Doc, from: number, to: number, scale: number, opts: SpriteSheetOptions,
  onP: Progress, tok: Token,
) {
  const frames: HTMLCanvasElement[] = [];
  const n = to - from + 1;
  for (let f = from; f <= to; f++) {
    if (tok.cancelled) throw new Error("Cancelled");
    frames.push(renderFrameToCanvas(doc, f, scale, { camera: cameraAnimated(doc) ? cameraAt(doc, f) : null }));
    onP(((f - from + 1) / n) * 0.75, `Rendering cell ${f - from + 1} / ${n}`);
    await tick();
  }
  const pad = Math.max(0, opts.padding ?? 2);
  const cellW = frames[0].width;
  const cellH = frames[0].height;
  const cols = Math.min(n, Math.max(1, Math.ceil(Math.sqrt(n))));
  const rows = Math.ceil(n / cols);
  let sheetW = cols * cellW + pad * (cols + 1);
  let sheetH = rows * cellH + pad * (rows + 1);
  if (opts.powerOfTwo) {
    const pot = (v: number) => 2 ** Math.ceil(Math.log2(Math.max(1, v)));
    sheetW = pot(sheetW);
    sheetH = pot(sheetH);
  }
  if (sheetW * sheetH > 16384 * 16384) throw new Error("Sprite sheet would exceed the maximum canvas size — export fewer frames or a smaller scale.");
  const atlas = document.createElement("canvas");
  atlas.width = sheetW;
  atlas.height = sheetH;
  const actx = atlas.getContext("2d");
  if (!actx) throw new Error("Canvas 2D context unavailable");
  const metaFrames = frames.map((c, i) => {
    const cx = pad + (i % cols) * (cellW + pad);
    const cy = pad + Math.floor(i / cols) * (cellH + pad);
    actx.drawImage(c, cx, cy);
    const label = `${safeName(doc.name)}_${String(from + i + 1).padStart(4, "0")}`;
    return {
      filename: `${label}.png`,
      frame: { x: cx, y: cy, w: cellW, h: cellH },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: cellW, h: cellH },
      sourceSize: { w: cellW, h: cellH },
      duration: Math.round(1000 / doc.fps),
    };
  });
  const blob = await canvasBlob(atlas, "image/png");
  const meta = {
    frames: Object.fromEntries(metaFrames.map((m) => [m.filename, m])),
    meta: {
      app: "Animation Studio",
      version: "2",
      image: `${safeName(doc.name)}_sheet.png`,
      format: "RGBA8888",
      size: { w: sheetW, h: sheetH },
      scale: scale.toFixed(4),
      frameRate: doc.fps,
      columns: cols,
      rows,
      padding: pad,
      frameCount: n,
    },
  };
  const manifest = {
    name: safeName(doc.name),
    fps: doc.fps,
    from,
    to,
    scale,
    cell: { w: cellW, h: cellH },
    grid: { columns: cols, rows, padding: pad },
    frames: metaFrames,
  };
  const readme = `Animation Studio sprite sheet\n\nsheet.png      ${sheetW} x ${sheetH} px atlas (${cols} x ${rows} cells of ${cellW} x ${cellH})\n` +
    `sheet.json     TexturePacker-style frames/meta\nmanifest.json  Simple grid layout for custom runtimes\n\n` +
    `Frames: ${from + 1}..${to + 1} at ${doc.fps} fps, scale ${scale}.\n`;
  const zip = makeZip([
    { name: "sheet.png", data: new Uint8Array(await blob.arrayBuffer()) },
    { name: "sheet.json", data: new TextEncoder().encode(JSON.stringify(meta, null, 2)) },
    { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) },
    { name: "README.txt", data: new TextEncoder().encode(readme) },
  ]);
  onP(1, "Done");
  downloadBlob(zip, `${safeName(doc.name)}_spritesheet.zip`);
  return { size: zip.size, count: n, width: sheetW, height: sheetH };
}

// ------------------------------------------------- vector (editable) display list
export interface VecPaint {
  c?: string;
  g?: {
    type: "linear" | "radial"; x: number; y: number; r: number; angle: number; stops: { o: number; c: string }[];
    spread?: "pad" | "repeat" | "reflect"; fx?: number; fy?: number;
  };
  /** Tiling motif; `src` (a data URL) is only stored for bitmap patterns. */
  p?: {
    kind: "checker" | "stripes" | "dots" | "grid" | "zigzag" | "bitmap";
    color: string; bg: string; size: number; angle: number; src?: string;
  };
}
export interface VecPrim {
  k: "path" | "text" | "img" | "group";
  m: Mat;
  a?: number;
  b?: GlobalCompositeOperation;
  f?: string;
  name?: string;
  box?: [number, number, number, number];
  d?: string;
  fill?: VecPaint | null;
  stroke?: VecPaint | null;
  sw?: number;
  ss?: StrokeStyle;
  ev?: boolean;
  t?: {
    lines: string[]; x: number; y: number; font: string; color: string;
    size: number; lh: number; ls: number; align: CanvasTextAlign; ul?: boolean; st?: boolean;
    xs?: number[]; ys?: number[]; // per-line placement (indent, paragraph spacing, margins)
    dir?: "rtl" | "auto"; // paragraph direction for this run of text
    lw?: number[]; // measured width of each tabbed line
    runs?: { x: number; text: string }[][]; // tab runs per line (undefined when no tabs)
  };
  src?: string;
  w?: number;
  h?: number;
  clip?: { d: string; m: Mat; ev?: boolean }[];
  items?: VecPrim[];
}
export interface VecInteraction {
  name: string;
  action: string;
  script?: string;
}
export interface VecFrameData {
  prims: VecPrim[];
  actions: VecInteraction[];
  frameAction?: { action: string; script?: string; label?: string };
}

/** Polygon to SVG path data (used for tapered strokes and other generated outlines). */
function polyToD(poly: [number, number][]): string {
  if (!poly.length) return "";
  return `M${num(poly[0][0])} ${num(poly[0][1])}` + poly.slice(1).map((p) => `L${num(p[0])} ${num(p[1])}`).join("") + "Z";
}

function vecPaint(f: Fill, b: Rect): VecPaint | null {
  if (!f) return null;
  if (typeof f === "string") return { c: f };
  if (isPatternFill(f)) {
    return {
      p: {
        kind: f.pattern,
        color: f.color,
        bg: f.bg,
        size: Math.max(4, Math.round(16 * Math.max(0.2, f.scale || 1))),
        angle: f.angle || 0,
        src: f.pattern === "bitmap" && f.assetId ? getImageData(f.assetId) ?? undefined : undefined,
      },
    };
  }
  const cx = b.x + b.w / 2 + (f.gx ?? 0) * b.w;
  const cy = b.y + b.h / 2 + (f.gy ?? 0) * b.h;
  const k = f.gr ?? 1;
  const stops = [...f.stops].sort((p, q) => p.o - q.o).map((s) => ({ o: s.o, c: s.c }));
  if (f.type === "linear") {
    const a = (f.angle * Math.PI) / 180;
    const half = ((Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2 || 1) * k;
    return { g: { type: "linear", x: cx, y: cy, r: half, angle: f.angle, stops, spread: f.spread, fx: f.fx, fy: f.fy } };
  }
  return { g: { type: "radial", x: cx, y: cy, r: (Math.max(b.w, b.h) / 2 || 1) * k, angle: 0, stops, spread: f.spread, fx: f.fx, fy: f.fy } };
}

/**
 * Flatten one frame into a resolution-independent display list: every shape is
 * a vector path with its absolute matrix, every bitmap references an exported
 * asset file, symbols are expanded to their current frame. Used by the Vector
 * HTML5 exporter so published output re-renders vectors instead of baked pixels.
 */
export function flattenFrame(
  doc: Doc, frame: number,
  assetName: (assetId: string) => string | null,
): VecFrameData {
  const actions: VecInteraction[] = [];
  let frameAction: VecFrameData["frameAction"];

  const clipPath = (o: Obj): string | null => {
    if (o.kind === "text" || o.kind === "symbol" || o.kind === "bitmap") {
      const b = localBounds(o, doc);
      return `M${b.x} ${b.y} h${b.w} v${b.h} h${-b.w} Z`;
    }
    return shapeD(o).d || null;
  };

  const objPrims = (o: Obj, m: Mat, kfStart: number, depth: number): VecPrim[] => {
    if (o.alpha <= 0 || depth > 8) return [];
    const M = mul(m, objMatrix(o));
    const name = o.instanceName || undefined;
    if (o.kind === "symbol") {
      const sym = doc.symbols[o.symbolId];
      if (!sym) return [];
      if (name && o.onClick) actions.push({ name, action: o.onClick });
      const len = timelineLength(sym.layers);
      const lf = symbolFrame(o, sym.type, len, kfStart, frame, { doc, live: true, clock: frame, editor: false });
      const items = layerPrims(sym.layers, lf, depth + 1, M);
      if (!items.length) return [];
      const prim: VecPrim = { k: "group", m: IDENT, items };
      if (o.alpha < 0.999) prim.a = o.alpha;
      if (o.blend && o.blend !== "normal") prim.b = BLEND_MAP[o.blend];
      if (name) {
        const b = localBounds(o, doc);
        prim.name = name;
        prim.box = [b.x, b.y, b.w, b.h];
      }
      const f = hasFilter(o);
      if (f) prim.f = f;
      return [prim];
    }
    if (o.kind === "text") {
      const L = textLayout(o);
      const align: CanvasTextAlign = o.align;
      const prim: VecPrim = {
        k: "text",
        m: M,
        t: {
          lines: L.lines, x: L.xs[0] ?? 0, y: L.ys[0] ?? 0, font: fontString(o), color: o.color,
          size: o.size, lh: o.lh, ls: o.ls, align, ul: o.underline, st: o.strike,
          dir: o.dir === "auto" ? "auto" : o.dir === "rtl" ? "rtl" : undefined,
          xs: L.xs, ys: L.ys, lw: L.lineW,
          runs: L.runs.some((r) => r.length) ? L.runs : undefined,
        },
      };
      decorate(prim, o);
      return [prim];
    }
    if (o.kind === "bitmap") {
      const src = assetName(o.assetId);
      if (!src) return [];
      const prim: VecPrim = { k: "img", m: M, src, w: o.w, h: o.h };
      decorate(prim, o);
      return [prim];
    }
    const { d, evenodd } = shapeD(o);
    const b = localBounds(o, doc);
    const prim: VecPrim = { k: "path", m: M, d, ev: evenodd };
    const fill = vecPaint(o.fill, b);
    if (fill) prim.fill = fill;
    const ss = o.strokeStyle;
    const taper = ss?.taper ?? "none";
    const out: VecPrim[] = [];
    if (o.stroke && o.sw > 0 && taper !== "none") {
      // Real variable-width geometry, exactly as the canvas renderer draws it.
      const { nodes, closed } = shapeToNodes(o);
      const poly = taperOutline(nodes, closed, o.sw, taper, ss?.minWidth ?? 0.15);
      if (poly.length > 2) {
        const tp: VecPrim = { k: "path", m: M, d: polyToD(poly), fill: { c: o.stroke } };
        out.push(tp);
      } else if (o.stroke && o.sw > 0) {
        prim.stroke = { c: o.stroke };
        prim.sw = o.sw;
        if (ss) prim.ss = ss;
      }
    } else if (o.stroke && o.sw > 0) {
      prim.stroke = { c: o.stroke };
      prim.sw = o.sw;
      if (ss) prim.ss = ss;
    }
    decorate(prim, o);
    if ((ss?.align ?? "center") !== "center" && prim.stroke && taper === "none") {
      // Clip the doubled stroke at the outline: group prim with a clip shape.
      const big = `M${num(b.x - 10000)} ${num(b.y - 10000)}H${num(b.x + b.w + 10000)}V${num(b.y + b.h + 10000)}H${num(b.x - 10000)}Z`;
      const clip = ss?.align === "inside" ? [{ d, m: IDENT, ev: evenodd }] : [{ d: big + d, m: IDENT, ev: true }];
      const wide: VecPrim = { ...prim, sw: (prim.sw ?? 0) * 2 };
      const group: VecPrim = { k: "group", m: IDENT, clip, items: [wide] };
      return [...out, group];
    }
    return [...out, prim];
  };

  const decorate = (prim: VecPrim, o: Obj) => {
    if (o.alpha < 0.999) prim.a = o.alpha;
    if (o.blend && o.blend !== "normal") prim.b = BLEND_MAP[o.blend];
    if (o.instanceName) {
      const b = localBounds(o, doc);
      prim.name = o.instanceName;
      prim.box = [b.x, b.y, b.w, b.h];
    }
    const f = hasFilter(o);
    if (f) prim.f = f;
  };

  const hasFilter = (o: Obj): string | null => {
    const need = o.blur > 0 || o.shBlur > 0 || o.shDist > 0 || o.glow > 0 ||
      o.bright !== 0 || (o.filters?.some((f) => f.on) ?? false);
    if (!need) return null;
    const f = filterString(o, 1);
    return f === "none" ? null : f;
  };

  const layerPrims = (layers: Layer[], f: number, depth: number, m: Mat): VecPrim[] => {
    const out: VecPrim[] = [];
    const items = buildItems(layers);
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.layer) out.push(...oneLayer(it.layer, f, depth, m));
      else if (it.mask) {
        const masked = [...(it.masked ?? [])].reverse().flatMap((l) => oneLayer(l, f, depth, m));
        const mr = it.mask.visible ? resolveLayer(it.mask, f) : null;
        const clips = (mr?.objs ?? [])
          .map((o) => {
            const d = clipPath(o);
            return d ? { d, m: mul(m, objMatrix(o)), ev: o.kind === "oval" } : null;
          })
          .filter((c): c is { d: string; m: Mat; ev: boolean } => !!c);
        if (!clips.length) out.push(...masked);
        else out.push({ k: "group", m: IDENT, clip: clips, items: masked });
      }
    }
    return out;
  };

  const oneLayer = (l: Layer, f: number, depth: number, m: Mat): VecPrim[] => {
    if (!l.visible || l.type === "audio" || l.type === "guide" || l.type === "camera" || l.type === "script" || l.type === "pose" || l.type === "folder") return [];
    const r = resolveLayer(l, f);
    if (!r) return [];
    if (depth === 0) {
      const kf = l.keys.find((k) => k.start === f);
      if (kf) {
        if (kf.label && !frameAction?.label) frameAction = { ...(frameAction ?? { action: "" }), label: kf.label };
        if (kf.action || kf.script) frameAction = { action: kf.action, script: kf.script, label: kf.label || frameAction?.label };
      }
    }
    const prims = r.objs.flatMap((o) => objPrims(o, m, r.kf.start, depth));
    if (!prims.length) return [];
    const opacity = l.opacity ?? 1;
    const blend = l.blend ?? "normal";
    if (opacity >= 1 && blend === "normal") return prims;
    const g: VecPrim = { k: "group", m: IDENT, items: prims };
    if (opacity < 1) g.a = opacity;
    if (blend !== "normal") g.b = BLEND_MAP[blend];
    return [g];
  };

  const prims = layerPrims(doc.layers, frame, 0, IDENT);
  return { prims, actions, frameAction };
}

const HTML_PAGE = (title: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  html,body{margin:0;height:100%;background:#111114;color:#e7e7ea;font:14px system-ui,sans-serif}
  #wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;box-sizing:border-box}
  #holder{flex:1;width:100%;display:flex;align-items:center;justify-content:center;min-height:0}
  canvas{display:block;box-shadow:0 12px 48px #0009;background:#0000}
  #bar{display:flex;gap:8px;align-items:center;opacity:.85;font-size:12px}
  button{background:#26262c;color:#e7e7ea;border:1px solid #3a3a44;border-radius:6px;padding:5px 12px;cursor:pointer}
  button:hover{background:#32323a}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
</style>
</head>
<body>
<div id="wrap">
  <div id="holder">
    <canvas id="stage" role="img" aria-label="${title}" tabindex="0"></canvas>
    <div id="a11y-alt" class="sr-only" aria-live="polite"></div>
  </div>
  <div id="bar"><button id="toggle">Pause</button><span id="pos">0 / 0</span><span>Vector HTML5 output · Animation Studio</span></div>
</div>
<script src="animation.js"></script>
<script src="runtime.js"></script>
<script>
  (function(){
    var btn=document.getElementById('toggle'),pos=document.getElementById('pos');
    var playing=true;
    btn.addEventListener('click',function(){
      playing=!playing;
      if(playing) window.ANISTUDIO.play(); else window.ANISTUDIO.stop();
      btn.textContent=playing?'Pause':'Play';
    });
    var alt=document.getElementById('a11y-alt');
    if(alt&&window.ANISTUDIO_DATA.a11y&&window.ANISTUDIO_DATA.a11y.length){
      var list=document.createElement('ul');
      window.ANISTUDIO_DATA.a11y.forEach(function(item){
        var li=document.createElement('li');
        li.textContent=item.description?(item.name+': '+item.description):item.name;
        list.appendChild(li);
      });
      alt.appendChild(list);
    }
    window.ANISTUDIO_DATA.onFrame=function(f){
      pos.textContent=(f+1)+' / '+window.ANISTUDIO_DATA.total;
    };
  })();
</script>
</body>
</html>`;

/**
 * Vector HTML5 export: genuine, editable-on-stage vector output.
 *
 * Emits a self-contained bundle (`index.html`, `animation.js`, `runtime.js`,
 * `assets/`, `README.txt`) that redraws paths/gradients/text/images every frame
 * from a display list — no baked bitmaps — and supports frame actions, button
 * clicks and audio playback.
 *
 * Scope note (documented in the generated README): the document model itself is
 * not shipped, so the result is *not* a timeline-editable CreateJS project;
 * it is a vector, script-capable animation player.
 */
export async function exportVectorHTML5(
  doc: Doc, from: number, to: number, scale: number, opts: { loop?: boolean; transparent?: boolean; autoplay?: boolean },
  onP: Progress, tok: Token,
) {
  const files: { name: string; data: Uint8Array }[] = [];
  const imageAssets: Record<string, string> = {};
  const audioFiles: Record<string, string> = {};

  const dataUrl = (src: string): { bytes: Uint8Array; ext: string } | null => {
    const m = /^data:([^;,]+);base64,(.*)$/.exec(src);
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const ext = m[1].includes("png") ? "png"
      : m[1].includes("jpeg") ? "jpg"
        : m[1].includes("gif") ? "gif"
          : m[1].includes("webp") ? "webp"
            : m[1].includes("svg") ? "svg"
              : m[1].includes("wav") ? "wav"
                : m[1].includes("mpeg") ? "mp3"
                  : m[1].includes("ogg") ? "ogg"
                    : "bin";
    return { bytes, ext };
  };

  const assetName = (assetId: string): string | null => {
    if (imageAssets[assetId]) return imageAssets[assetId];
    const data = getImageData(assetId);
    if (!data) return null;
    const parsed = dataUrl(data);
    if (!parsed) return null;
    const name = `assets/image-${Object.keys(imageAssets).length + 1}.${parsed.ext}`;
    files.push({ name, data: parsed.bytes });
    imageAssets[assetId] = name;
    return name;
  };

  const lists: VecFrameData[] = [];
  const frameRefs: number[] = [];
  const n = to - from + 1;
  for (let f = from; f <= to; f++) {
    if (tok.cancelled) throw new Error("Cancelled");
    const list = flattenFrame(doc, f, assetName);
    const json = JSON.stringify(list);
    const existing = lists.findIndex((l) => JSON.stringify(l) === json);
    if (existing >= 0) frameRefs.push(existing);
    else {
      lists.push(list);
      frameRefs.push(lists.length - 1);
    }
    onP(((f - from + 1) / n) * 0.7, `Compiling frame ${f - from + 1} / ${n}`);
    await tick();
  }

  // Audio clips live on audio layers; publish the referenced sound files.
  const audio: Record<string, unknown>[] = [];
  for (const l of doc.layers) {
    if (l.type !== "audio" || !l.visible) continue;
    for (const c of l.clips) {
      const snd = getSound(c.soundId);
      if (!snd) continue;
      let rel = audioFiles[c.soundId];
      if (!rel) {
        const parsed = dataUrl(snd.data);
        if (!parsed) continue;
        rel = `assets/sound-${Object.keys(audioFiles).length + 1}.${parsed.ext}`;
        files.push({ name: rel, data: parsed.bytes });
        audioFiles[c.soundId] = rel;
      }
      audio.push({
        name: snd.name,
        src: rel,
        start: c.start - from,
        inPoint: c.inPoint ?? 0,
        outPoint: c.outPoint ?? snd.duration,
        volume: c.volume,
        pan: c.pan ?? 0,
        loop: c.loop,
        muted: !!c.muted,
        fadeIn: c.fadeIn ?? 0,
        fadeOut: c.fadeOut ?? 0,
      });
    }
  }
  // Accessibility: every described object becomes a text alternative entry.
  const a11y: { name: string; description: string }[] = [];
  const seenA11y = new Set<string>();
  for (const layer of doc.layers) {
    for (const kf of layer.keys) {
      for (const o of kf.objs) {
        const meta = o.a11y;
        if (!meta || meta.hidden) continue;
        const label = (meta.label || o.instanceName || o.name || "").trim();
        const desc = (meta.description || "").trim();
        if (!label && !desc) continue;
        const key = `${label}|${desc}`;
        if (seenA11y.has(key)) continue;
        seenA11y.add(key);
        a11y.push({ name: label || "graphic", description: desc });
      }
    }
  }

  onP(0.8, "Writing runtime…");
  await tick();

  const data = {
    app: "Animation Studio",
    name: doc.name,
    w: Math.round(doc.w * scale),
    h: Math.round(doc.h * scale),
    fps: doc.fps,
    bg: doc.bg,
    transparent: !!opts.transparent,
    loop: opts.loop !== false,
    autoplay: opts.autoplay !== false,
    total: n,
    from,
    lists,
    frames: frameRefs,
    actions: lists.map((l) => l.actions),
    audio,
    a11y,
    assets: { images: imageAssets },
  };
  // Scale display lists so exported width/height honour the export scale.
  if (scale !== 1) {
    const S = [scale, 0, 0, scale, 0, 0] as Mat;
    const scalePrim = (p: VecPrim) => {
      p.m = mul(S, p.m);
      if (p.clip) p.clip.forEach((c) => (c.m = mul(S, c.m)));
      if (p.items) p.items.forEach(scalePrim);
    };
    for (const l of lists) {
      l.prims.forEach(scalePrim);
      l.actions.forEach(() => undefined);
    }
  }

  files.push({
    name: "animation.js",
    data: new TextEncoder().encode(
      `/* Generated by Animation Studio — vector display lists + timeline metadata */\nwindow.ANISTUDIO_DATA = ${JSON.stringify(data)};\n`,
    ),
  });
  files.push({ name: "runtime.js", data: new TextEncoder().encode(RUNTIME_JS) });
  files.push({ name: "index.html", data: new TextEncoder().encode(HTML_PAGE(doc.name.replace(/</g, ""))) });
  files.push({
    name: "README.txt",
    data: new TextEncoder().encode(
      [
        `${doc.name} — Vector HTML5 export`,
        "",
        "Files:",
        "  index.html    player page (open directly in a browser, no server needed)",
        "  animation.js  generated display lists, frame actions and audio metadata",
        "  runtime.js    standalone Canvas 2D runtime (paths, gradients, text, images, audio)",
        "  assets/       bitmaps and audio referenced by animation.js",
        "",
        `Frames ${from + 1}..${to + 1} at ${doc.fps} fps, scale ${scale}, loop ${opts.loop !== false ? "on" : "off"}.`,
        "",
        "This output draws real vector paths each frame (no baked bitmaps).",
        "It is NOT a timeline-editable CreateJS/FLA project: to keep editing,",
        "open the original .anistudio file in Animation Studio.",
        "",
        "Embedding: include animation.js + runtime.js after a <canvas id=\"stage\">",
        "inside a sized container; the runtime scales the stage responsively.",
        "Public API: window.ANISTUDIO.play() / stop() / gotoFrame(n) / frame / vars.",
      ].join("\n"),
    ),
  });

  const zip = makeZip(files);
  onP(1, "Done");
  downloadBlob(zip, `${safeName(doc.name)}_html5.zip`);
  return { size: zip.size, count: n, lists: lists.length };
}
