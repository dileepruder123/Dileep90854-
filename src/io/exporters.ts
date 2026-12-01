import type { Doc, Fill, Layer, Obj, OvalObj, PathNode } from "../model/types";
import { renderFrameToCanvas, buildItems, symbolFrame } from "../engine/render";
import { resolveLayer, timelineLength } from "../engine/timeline";
import { localBounds, measureText, objMatrix, shapeToNodes, type Rect } from "../engine/geometry";
import { parseColor } from "../engine/color";
import { getImageData, getSound, audioCtx } from "../engine/assets";
import { makeZip } from "./zip";
import { encodeGif } from "./gif";
import { downloadBlob, safeName } from "./project";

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
  const c = renderFrameToCanvas(doc, frame, scale, { transparent: transparent && !jpg });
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
      const c = renderFrameToCanvas(doc, f, scale, { transparent: transparent && fmt === "png" });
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
    const c = renderFrameToCanvas(doc, f, scale);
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
      renderFrameToCanvas(doc, f, scale, { canvas });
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
    const c = renderFrameToCanvas(doc, f, scale);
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
  if (o.kind === "star" || (o.kind === "rect" && o.r <= 0.01)) {
    return { d: "M" + s.nodes.map((n) => `${num(n.x)} ${num(n.y)}`).join(" L") + "Z", evenodd: false };
  }
  return { d: nodesD(s.nodes, s.closed), evenodd: false };
}

export function frameToSVG(doc: Doc, frame: number): string {
  const defs: string[] = [];
  let n = 0;
  const nid = (p: string) => `${p}${++n}`;

  const paint = (f: Fill, b: Rect, attr: "fill" | "stroke"): string => {
    if (!f) return `${attr}="none"`;
    if (typeof f === "string") {
      const [r, g, bl, a] = parseColor(f);
      return `${attr}="rgb(${r},${g},${bl})"${a < 1 ? ` ${attr}-opacity="${num(a)}"` : ""}`;
    }
    const id = nid("g");
    const stops = [...f.stops]
      .sort((p, q) => p.o - q.o)
      .map((s) => {
        const [r, g, bl, a] = parseColor(s.c);
        return `<stop offset="${num(s.o)}" stop-color="rgb(${r},${g},${bl})" stop-opacity="${num(a)}"/>`;
      })
      .join("");
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    if (f.type === "linear") {
      const a = (f.angle * Math.PI) / 180;
      const half = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2 || 1;
      defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(cx - Math.cos(a) * half)}" y1="${num(cy - Math.sin(a) * half)}" x2="${num(cx + Math.cos(a) * half)}" y2="${num(cy + Math.sin(a) * half)}">${stops}</linearGradient>`);
    } else {
      defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(cx)}" cy="${num(cy)}" r="${num(Math.max(b.w, b.h) / 2 || 1)}">${stops}</radialGradient>`);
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
      const m = measureText(o);
      const anchor = o.align === "left" ? "start" : o.align === "center" ? "middle" : "end";
      const x = o.align === "left" ? -m.w / 2 : o.align === "center" ? 0 : m.w / 2;
      const tspans = m.lines
        .map((ln, i) => `<tspan x="${num(x)}" y="${num(-m.h / 2 + i * o.size * o.lh)}">${esc(ln)}</tspan>`)
        .join("");
      const [r, g, b, a] = parseColor(o.color);
      inner = `<text font-family="${esc(o.font)}" font-size="${o.size}" ${o.bold ? 'font-weight="bold"' : ""} ${o.italic ? 'font-style="italic"' : ""} letter-spacing="${o.ls}" text-anchor="${anchor}" dominant-baseline="hanging" fill="rgb(${r},${g},${b})" fill-opacity="${num(a)}">${tspans}</text>`;
    } else if (o.kind === "bitmap") {
      const data = getImageData(o.assetId);
      inner = data ? `<image href="${data}" x="${num(-o.w / 2)}" y="${num(-o.h / 2)}" width="${num(o.w)}" height="${num(o.h)}"/>` : "";
    } else {
      const { d, evenodd } = shapeD(o);
      const b = localBounds(o, doc);
      inner = `<path d="${d}" ${paint(o.fill, b, "fill")} ${evenodd ? 'fill-rule="evenodd"' : ""} ${o.stroke && o.sw > 0 ? `${paint(o.stroke, b, "stroke")} stroke-width="${num(o.sw)}" stroke-linejoin="round" stroke-linecap="round"` : ""}/>`;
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

  const body = layersSVG(doc.layers, frame, 0);
  const [r, g, b] = parseColor(doc.bg);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${doc.w}" height="${doc.h}" viewBox="0 0 ${doc.w} ${doc.h}"><defs>${defs.join("")}</defs><rect width="${doc.w}" height="${doc.h}" fill="rgb(${r},${g},${b})"/>${body}</svg>`;
}

export function exportSVG(doc: Doc, frame: number) {
  const svg = frameToSVG(doc, frame);
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (parsed.querySelector("parsererror")) throw new Error("Generated SVG is not well-formed");
  const blob = new Blob([svg], { type: "image/svg+xml" });
  downloadBlob(blob, `${safeName(doc.name)}_${String(frame + 1).padStart(4, "0")}.svg`);
  return blob.size;
}
