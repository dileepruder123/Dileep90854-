import type {
  BaseObj, BitmapObj, Bone, CameraState, Doc, DocMeta, Keyframe, Layer, LayerType, Obj, OvalObj, PathNode, PathObj, RectObj, StarObj,
  SymbolType, SymObj, Sym, TextObj, Tween, TweenKind, PatternFill } from "./types";

let counter = 0;
export function uid(prefix = "o"): string {
  counter++;
  return prefix + Math.random().toString(36).slice(2, 8) + counter.toString(36);
}

export const LAYER_COLORS = ["#4f80ff", "#ff5f56", "#3ddc97", "#ffbd2e", "#c471ed", "#2fd4e8", "#ff8a4c", "#e86ad0"];

export function baseObj(p: Partial<BaseObj> = {}): BaseObj {
  return {
    id: uid(), x: 0, y: 0, sx: 1, sy: 1, rot: 0, skx: 0, alpha: 1,
    tint: "#ff0000", tintAmt: 0, bright: 0,
    blur: 0, shBlur: 0, shDist: 0, shAngle: 45, shColor: "#000000aa", glow: 0, glowColor: "#ffd34d",
    ...p,
  };
}

export function mkRect(x: number, y: number, w: number, h: number, o: Partial<RectObj> = {}): RectObj {
  return { ...baseObj({ x, y }), kind: "rect", w, h, r: 0, fill: "#4f80ff", stroke: null, sw: 2, ...o } as RectObj;
}
export function mkOval(x: number, y: number, w: number, h: number, o: Partial<OvalObj> = {}): OvalObj {
  return { ...baseObj({ x, y }), kind: "oval", w, h, a0: 0, a1: 360, inner: 0, fill: "#ff5f56", stroke: null, sw: 2, ...o } as OvalObj;
}
export function mkStar(x: number, y: number, w: number, h: number, o: Partial<StarObj> = {}): StarObj {
  return { ...baseObj({ x, y }), kind: "star", w, h, sides: 5, star: true, depth: 50, fill: "#ffbd2e", stroke: null, sw: 2, ...o } as StarObj;
}
export function mkPath(x: number, y: number, nodes: PathNode[], closed: boolean, o: Partial<PathObj> = {}): PathObj {
  return { ...baseObj({ x, y }), kind: "path", nodes, closed, fill: null, stroke: "#ffffff", sw: 2, ...o } as PathObj;
}
export function mkText(x: number, y: number, text: string, o: Partial<TextObj> = {}): TextObj {
  return {
    ...baseObj({ x, y }), kind: "text", text, font: "Inter, system-ui, sans-serif", size: 36, bold: false, italic: false,
    color: "#ffffff", align: "left", ls: 0, lh: 1.2, ttype: "static", ...o,
  } as TextObj;
}
export function mkSymbolInstance(x: number, y: number, symbolId: string, o: Partial<SymObj> = {}): SymObj {
  return { ...baseObj({ x, y }), kind: "symbol", symbolId, loop: "loop", first: 0, onClick: "", ...o } as SymObj;
}
export function mkBitmap(x: number, y: number, assetId: string, w: number, h: number): BitmapObj {
  return { ...baseObj({ x, y }), kind: "bitmap", assetId, w, h } as BitmapObj;
}
export function node(x: number, y: number, ix = 0, iy = 0, ox = 0, oy = 0): PathNode {
  return { x, y, ix, iy, ox, oy };
}

export function mkTween(kind: TweenKind, o: Partial<Tween> = {}): Tween {
  return { kind, ease: 0, bez: null, rotate: "none", turns: 1, path: null, orient: false, ...o };
}

export function mkCamera(w: number, h: number): CameraState {
  return { x: w / 2, y: h / 2, zoom: 1, rot: 0 };
}

export function mkBone(o: Partial<Bone> = {}): Bone {
  return {
    id: uid("b"), name: "Bone", parentId: null, x: 0, y: 0, length: 80, angle: 0,
    minAngle: -170, maxAngle: 170, weight: 1, ...o,
  };
}

export function mkMeta(w: number, h: number): DocMeta {
  const now = new Date().toISOString();
  return {
    units: "px", resolution: 72, transparent: false, orientation: w >= h ? "landscape" : "portrait",
    loop: true, defaultLayerType: "normal", defaultSymbolType: "movieclip",
    exportScale: 1, colorProfile: "sRGB", createdAt: now, modifiedAt: now, author: "",
  };
}

export function mkKeyframe(start: number, len: number, objs: Obj[] = []): Keyframe {
  return { id: uid("k"), start, len, objs, tween: null, label: "", action: "" };
}

export function mkLayer(name: string, type: LayerType, len: number, colorIdx = 0): Layer {
  return {
    id: uid("l"), name, type, visible: true, locked: false, outline: false,
    color: LAYER_COLORS[colorIdx % LAYER_COLORS.length],
    keys: type === "audio" ? [] : [mkKeyframe(0, Math.max(1, len))],
    clips: [],
  };
}

export function mkSymbol(name: string, type: SymbolType, layers?: Layer[]): Sym {
  return { id: uid("s"), name, type, layers: layers ?? [mkLayer("Layer 1", "normal", 1)] };
}

export interface Preset {
  id: string;
  name: string;
  w: number;
  h: number;
  fps: number;
  cat: string;
  desc: string;
}
export const PRESETS: Preset[] = [
  { id: "hd", name: "HD 720p", w: 1280, h: 720, fps: 24, cat: "Web", desc: "Standard web animation" },
  { id: "fhd", name: "Full HD 1080p", w: 1920, h: 1080, fps: 30, cat: "TV", desc: "Broadcast & YouTube" },
  { id: "uhd", name: "4K UHD", w: 3840, h: 2160, fps: 30, cat: "TV", desc: "High resolution film" },
  { id: "sq", name: "Square Social", w: 1080, h: 1080, fps: 30, cat: "Social", desc: "Instagram feed" },
  { id: "vert", name: "Vertical Video", w: 1080, h: 1920, fps: 30, cat: "Social", desc: "Stories & reels" },
  { id: "char", name: "Character Animation", w: 1280, h: 720, fps: 24, cat: "Character", desc: "Frame-by-frame cartoon" },
  { id: "game", name: "Game Sprite", w: 512, h: 512, fps: 60, cat: "Game", desc: "Sprite sheet source" },
  { id: "banner", name: "Web Banner 728×90", w: 728, h: 90, fps: 30, cat: "Web", desc: "Leaderboard ad" },
  { id: "mpu", name: "Ad 300×250", w: 300, h: 250, fps: 30, cat: "Web", desc: "Medium rectangle ad" },
  { id: "ad", name: "Animated Advertisement", w: 1280, h: 720, fps: 30, cat: "Ads", desc: "Product ad template" },
  { id: "edu", name: "Educational Animation", w: 1280, h: 720, fps: 24, cat: "Education", desc: "Lesson / explainer" },
  { id: "pres", name: "Presentation Animation", w: 1920, h: 1080, fps: 30, cat: "Education", desc: "Slides & titles" },
  { id: "port", name: "Social Portrait", w: 1080, h: 1350, fps: 30, cat: "Social", desc: "Portrait feed post" },
  { id: "story", name: "Social Story", w: 1080, h: 1920, fps: 30, cat: "Social", desc: "Full-screen story" },
  { id: "sprite", name: "Sprite Animation", w: 256, h: 256, fps: 12, cat: "Game", desc: "Small loop sprite" },
  { id: "wide", name: "Cinematic Wide", w: 2560, h: 1080, fps: 24, cat: "TV", desc: "Ultrawide film" },
  { id: "custom", name: "Custom", w: 800, h: 600, fps: 24, cat: "Web", desc: "Custom dimensions" },
];

export function makeDoc(o: { name?: string; w?: number; h?: number; fps?: number; bg?: string } = {}): Doc {
  const layer = mkLayer("Layer 1", "normal", 24);
  const w = o.w ?? 1280;
  const h = o.h ?? 720;
  return {
    v: 2, id: uid("d"), name: o.name ?? "Untitled-1", w, h, fps: o.fps ?? 24,
    bg: o.bg ?? "#ffffff", target: "html5", layers: [layer], symbols: {}, media: {}, guides: [],
    grid: { size: 40, color: "#888888" },
    swatches: ["#000000", "#ffffff", "#ff5f56", "#ffbd2e", "#3ddc97", "#4f80ff", "#c471ed", "#e86ad0", "#2fd4e8", "#8b5a2b"],
    meta: mkMeta(w, h),
    camera: mkCamera(w, h),
    rig: { bones: [], poses: [], ikTargetBoneId: null, ikTarget: { x: 0, y: 0 } },
    scripts: {}, presets: [], exportProfiles: [], workArea: null,
  };
}

export const DEFAULT_SWATCHES = makeDoc().swatches;

/** A small showcase project: bouncing ball (motion tweens + squash via scale), spinning graphic symbol, text with filters. */
export function demoDoc(): Doc {
  const doc = makeDoc({ name: "Bounce-Demo", w: 960, h: 540, fps: 24, bg: "#16213e" });
  const total = 49;

  // Spinner symbol (graphic, 24 frames loop)
  const spin = mkSymbol("Spinner", "graphic", [mkLayer("Star", "normal", 1)]);
  const sl = spin.layers[0];
  const star0 = mkStar(0, 0, 90, 90, { fill: { type: "radial", angle: 0, stops: [{ o: 0, c: "#fff3b0" }, { o: 1, c: "#ff9f1c" }] }, stroke: "#ffffff", sw: 3, sides: 6, depth: 45 });
  const star1 = { ...structuredClone(star0), rot: 345 };
  sl.keys = [mkKeyframe(0, 23, [star0]), mkKeyframe(23, 1, [star1])];
  sl.keys[0].tween = mkTween("motion");
  doc.symbols[spin.id] = spin;

  // Background
  const bg = mkLayer("Background", "normal", total, 0);
  bg.locked = true;
  bg.keys[0].objs = [
    mkRect(480, 270, 960, 540, { fill: { type: "linear", angle: 90, stops: [{ o: 0, c: "#0f3460" }, { o: 1, c: "#1a1a2e" }] } }),
    mkRect(480, 520, 960, 40, { fill: "#2b2d42" }),
  ];

  // Shadow layer (one oval tweened along the ground)
  const sh = mkLayer("Shadow", "normal", total, 1);
  const shId = uid();
  const xs = [120, 260, 400, 540, 680];
  const shadowAt = (x: number, ground: boolean) =>
    mkOval(x, 505, 90, 14, { id: shId, fill: "#000000", alpha: ground ? 0.55 : 0.12, sx: ground ? 1.15 : 0.45, sy: 1 });
  sh.keys = xs.map((x, i) => {
    const k = mkKeyframe(i * 12, i === xs.length - 1 ? 1 : 12, [shadowAt(x, i % 2 === 1)]);
    if (i < xs.length - 1) k.tween = mkTween("motion", { ease: i % 2 === 0 ? -70 : 70 });
    return k;
  });

  // Ball
  const ball = mkLayer("Ball", "normal", total, 2);
  const ballId = uid();
  const b = (x: number, y: number, sx = 1, sy = 1) =>
    mkOval(x, y, 90, 90, {
      id: ballId, sx, sy,
      fill: { type: "radial", angle: 0, stops: [{ o: 0, c: "#ff9aa2" }, { o: 1, c: "#e63946" }] },
      stroke: "#ffffff", sw: 3, shBlur: 14, shDist: 6, shAngle: 70, shColor: "#00000088",
    });
  const pts: [number, number, number, number][] = [
    [120, 130, 1, 1], [260, 440, 1.25, 0.75], [400, 130, 1, 1], [540, 440, 1.25, 0.75], [680, 130, 1, 1],
  ];
  const keys = pts.map((p, i) => mkKeyframe(i * 12, i === pts.length - 1 ? 1 : 12, [b(p[0], p[1], p[2], p[3])]));
  // fix: use pts with squash on ground, shadow x aligns (shadow row uses distinct x list)
  keys.forEach((k, i) => {
    if (i < pts.length - 1) k.tween = mkTween("motion", { ease: i % 2 === 0 ? -70 : 70, rotate: "cw", turns: 0 });
  });
  keys[1].objs[0].rot = 0;
  ball.keys = keys;

  // Title
  const tl = mkLayer("Title", "normal", total, 3);
  tl.keys[0].objs = [
    mkText(480, 70, "ANIMATION STUDIO", { size: 44, bold: true, align: "center", color: "#ffffff", ls: 5, shBlur: 12, shDist: 4, shColor: "#00000099", glow: 8, glowColor: "#4f80ff" }),
    mkText(480, 118, "Draw · Tween · Symbols · Export", { size: 20, align: "center", color: "#9db4ff", ls: 3 }),
  ];

  // Spinner instance
  const sp = mkLayer("Spinner", "normal", total, 4);
  sp.keys[0].objs = [mkSymbolInstance(880, 80, spin.id, { loop: "loop" })];

  doc.layers = [tl, sp, ball, sh, bg];
  return doc;
}

/** Tiling fill factory (used by the colour panel and the library "use as pattern" action). */
export function mkPatternFill(o: Partial<PatternFill> = {}): PatternFill {
  return {
    type: "pattern",
    pattern: "stripes",
    color: "#1b1d29",
    bg: "#ffffff",
    scale: 1,
    angle: 0,
    ...o,
  };
}
