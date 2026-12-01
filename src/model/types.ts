// Pure, JSON-serialisable document model. No UI or canvas state lives here.

export interface GradStop {
  o: number; // 0..1
  c: string;
}
export interface Gradient {
  type: "linear" | "radial";
  stops: GradStop[];
  angle: number; // degrees, linear only
}
export type Fill = string | Gradient | null;

export interface PathNode {
  x: number;
  y: number;
  ix: number; // incoming handle (relative)
  iy: number;
  ox: number; // outgoing handle (relative)
  oy: number;
}

export interface BaseObj {
  id: string;
  name?: string;
  x: number;
  y: number;
  sx: number;
  sy: number;
  rot: number; // degrees
  skx: number; // degrees
  alpha: number; // 0..1
  tint: string;
  tintAmt: number; // 0..1
  bright: number; // -100..100
  blur: number;
  shBlur: number;
  shDist: number;
  shAngle: number;
  shColor: string;
  glow: number;
  glowColor: string;
}

export interface RectObj extends BaseObj {
  kind: "rect";
  w: number;
  h: number;
  r: number;
  fill: Fill;
  stroke: string | null;
  sw: number;
}
export interface OvalObj extends BaseObj {
  kind: "oval";
  w: number;
  h: number;
  a0: number;
  a1: number;
  inner: number; // % of radius
  fill: Fill;
  stroke: string | null;
  sw: number;
}
export interface StarObj extends BaseObj {
  kind: "star";
  w: number;
  h: number;
  sides: number;
  star: boolean;
  depth: number; // 0..100
  fill: Fill;
  stroke: string | null;
  sw: number;
}
export interface PathObj extends BaseObj {
  kind: "path";
  nodes: PathNode[];
  closed: boolean;
  fill: Fill;
  stroke: string | null;
  sw: number;
}
export interface TextObj extends BaseObj {
  kind: "text";
  text: string;
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: "left" | "center" | "right";
  ls: number;
  lh: number;
  ttype: "static" | "dynamic" | "input";
}
export interface SymObj extends BaseObj {
  kind: "symbol";
  symbolId: string;
  loop: "loop" | "once" | "single";
  first: number;
  onClick: string; // '', 'play', 'stop', 'goto:N'
}
export interface BitmapObj extends BaseObj {
  kind: "bitmap";
  assetId: string;
  w: number;
  h: number;
}
export type Obj = RectObj | OvalObj | StarObj | PathObj | TextObj | SymObj | BitmapObj;
export type ShapeObj = RectObj | OvalObj | StarObj | PathObj;

export interface Tween {
  kind: "motion" | "shape";
  ease: number; // -100..100
  bez: number[] | null; // custom cubic-bezier [x1,y1,x2,y2]
  rotate: "none" | "cw" | "ccw";
  turns: number;
  path: PathNode[] | null;
  orient: boolean;
}

export interface Keyframe {
  id: string;
  start: number;
  len: number;
  objs: Obj[];
  tween: Tween | null;
  label: string;
  action: string; // '', 'stop', 'play', 'goto:N'
}

export interface AudioClip {
  id: string;
  soundId: string;
  start: number;
  sync: "event" | "stream";
  loop: boolean;
  volume: number;
}

export type LayerType = "normal" | "guide" | "mask" | "masked" | "audio";
export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  visible: boolean;
  locked: boolean;
  outline: boolean;
  color: string;
  keys: Keyframe[];
  clips: AudioClip[];
}

export interface Scene {
  id: string;
  name: string;
  layers: Layer[];
}

export type SymbolType = "graphic" | "movieclip" | "button";
export interface Sym {
  id: string;
  name: string;
  type: SymbolType;
  layers: Layer[];
}

export interface MediaItem {
  id: string;
  name: string;
  type: "image" | "audio";
  w?: number;
  h?: number;
  duration?: number;
}

export interface Guide {
  id: string;
  axis: "h" | "v";
  pos: number;
}

export interface Doc {
  v: 1;
  id: string;
  name: string;
  w: number;
  h: number;
  fps: number;
  bg: string;
  target: "html5" | "webgl" | "video";
  layers: Layer[];
  symbols: Record<string, Sym>;
  media: Record<string, MediaItem>;
  guides: Guide[];
  grid: { size: number; color: string };
  swatches: string[];
  // Optional for backward compatibility with older .anistudio documents.
  scenes?: Scene[];
  activeSceneId?: string;
}
