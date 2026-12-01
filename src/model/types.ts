// Pure, JSON-serialisable document model. No UI or canvas state lives here.
//
// Document format v2 (`.anistudio`): every v2 field is OPTIONAL so v1 files
// load unchanged and are upgraded by `model/migrate.ts`. Never put canvas
// caches or transient editor state in here.

export interface GradStop {
  o: number; // 0..1
  c: string;
}
export interface Gradient {
  type: "linear" | "radial";
  stops: GradStop[];
  angle: number; // degrees, linear only
  // --- v2 gradient transform (fractions of the object's bounding box) ---
  gx?: number; // centre offset X, -0.5..0.5 of bbox width (default 0)
  gy?: number; // centre offset Y, -0.5..0.5 of bbox height (default 0)
  gr?: number; // radius / half-length multiplier (default 1)
  // --- v3 spread + focal point ---
  spread?: "pad" | "repeat" | "reflect"; // how the ramp continues past the ends (default pad)
  fx?: number; // radial focal offset X as a fraction of the radius (-1..1, default 0)
  fy?: number; // radial focal offset Y as a fraction of the radius (-1..1, default 0)
}

/**
 * Procedural or bitmap tiling fills. `type: "pattern"` discriminates this from
 * `Gradient`, so every `Fill` consumer can branch without guessing.
 */
export interface PatternFill {
  type: "pattern";
  pattern: "checker" | "stripes" | "dots" | "grid" | "zigzag" | "bitmap";
  color: string; // ink colour of the motif
  bg: string; // tile background (use #00000000 for transparent)
  scale: number; // tile size in px (1 = 16px)
  angle: number; // degrees, applied to the tile
  assetId?: string; // bitmap motif (registered image asset)
}
export type Fill = string | Gradient | PatternFill | null;
/** Gradients never carry `pattern`, so `type` is a reliable discriminator. */
export function isPatternFill(f: Fill | undefined): f is PatternFill {
  return !!f && typeof f === "object" && (f as PatternFill).type === "pattern";
}
export function isGradientFill(f: Fill | undefined): f is Gradient {
  return !!f && typeof f === "object" && (f as PatternFill).type !== "pattern";
}

export interface PathNode {
  x: number;
  y: number;
  ix: number; // incoming handle (relative)
  iy: number;
  ox: number; // outgoing handle (relative)
  oy: number;
}

// Canvas-supported blend modes only (see engine/render.ts BLEND_MAP).
export type BlendMode =
  | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten"
  | "difference" | "add" | "subtract" | "hard-light" | "soft-light"
  | "color-dodge" | "color-burn" | "hue" | "saturation" | "color" | "luminosity";

export interface FilterDef {
  kind: "blur" | "contrast" | "saturate" | "hue" | "sepia" | "grayscale" | "brightness" | "inner-glow" | "inner-shadow";
  amount: number; // meaning depends on kind (px for blur/glow, % or deg otherwise)
  color: string; // for inner-glow / inner-shadow
  on: boolean;
}

export interface A11yMeta {
  label: string; // accessible name
  description: string; // alt text / description
  hidden: boolean; // hide from assistive technology
  tabIndex: number; // keyboard tab order (-1 = not focusable)
}

/**
 * Asset Warp mesh: a regular grid laid over the object's local bounds. `pts`
 * holds the displaced node positions (row-major, (cols+1)*(rows+1) entries);
 * the rest grid is the rect x/y/w/h, so the mesh is fully described and
 * survives saving/undo without extra state.
 */
export interface WarpMesh {
  cols: number;
  rows: number;
  x: number;
  y: number;
  w: number;
  h: number;
  pts: { x: number; y: number }[];
}

/** Linear-blend skin binding: per-node weights for one bone plus its rest pose. */
export interface SkinBind {
  boneId: string;
  weights: number[];
  rest: { x: number; y: number; angle: number };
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
  // --- v2 (all optional; defaults preserve v1 behaviour) ---
  sky?: number; // skew Y, degrees (default 0)
  pivotX?: number; // pivot offset in local coords (default 0,0 = legacy centre)
  pivotY?: number;
  blend?: BlendMode; // default "normal"
  filters?: FilterDef[]; // extra filter stack (applied after legacy fx)
  boneId?: string; // v2: bound to a rig bone (transform is authored in bone space)
  instanceName?: string; // script-accessible instance name
  script?: string; // object-level script (runs in Test Movie / published output)
  a11y?: A11yMeta;
  // --- v3 (all optional) ---
  warp?: WarpMesh; // Asset Warp deform mesh
  skin?: SkinBind[]; // soft (per-node weighted) bone binding on path objects
}

export interface StrokeStyle {
  dash?: number[]; // e.g. [8,4]; empty/undefined = solid
  cap?: "butt" | "round" | "square";
  join?: "miter" | "round" | "bevel";
  miter?: number;
  // --- v3 ---
  align?: "center" | "inside" | "outside"; // closed shapes only (default center)
  taper?: "none" | "both" | "start" | "end"; // variable width along paths (default none)
  minWidth?: number; // width at the tapered ends, as a fraction of sw (0..1, default 0.15)
}

export interface RectObj extends BaseObj {
  kind: "rect";
  /** Per-corner radii (top-left, top-right, bottom-right, bottom-left).
   *  When present these override the uniform `r`. */
  w: number;
  h: number;
  r: number;
  rc?: [number, number, number, number];
  fill: Fill;
  stroke: string | null;
  sw: number;
  strokeStyle?: StrokeStyle;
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
  strokeStyle?: StrokeStyle;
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
  strokeStyle?: StrokeStyle;
}
export interface PathObj extends BaseObj {
  kind: "path";
  nodes: PathNode[];
  closed: boolean;
  fill: Fill;
  stroke: string | null;
  sw: number;
  strokeStyle?: StrokeStyle;
  /** v2: additional sub-paths rendered with the even-odd rule (holes from boolean ops). */
  holes?: PathNode[][];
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
  // --- v2 ---
  underline?: boolean;
  strike?: boolean;
  valign?: "top" | "middle" | "bottom";
  maxChars?: number; // input text (0 = unlimited)
  password?: boolean; // input text
  variable?: string; // dynamic/input variable name
  boxW?: number; // area text: wrap width (0/undefined = auto width)
  pathNodes?: PathNode[]; // text-on-path: glyphs follow this outline
  pathOffset?: number; // 0..1 start offset along the path
  pathSided?: "left" | "right"; // which side of the path the text sits on
  // --- paragraph engine (v2) ---
  paraSpacing?: number; // extra px between paragraphs
  indent?: number; // first-line indent in px
  marginL?: number; // left inset inside the box
  marginR?: number; // right inset
  marginT?: number; // top inset
  kern?: number;
  tabs?: number[]; // tab stop positions in px from the line start
  boxH?: number; // explicit area-text box height (0/undefined = measured)
  dir?: "ltr" | "rtl" | "auto"; // paragraph direction ("auto" = first strong character)
}
export interface SymObj extends BaseObj {
  kind: "symbol";
  symbolId: string;
  loop: "loop" | "once" | "single";
  first: number;
  onClick: string; // '', 'play', 'stop', 'goto:N', or 'script:<code>'
}
export interface BitmapObj extends BaseObj {
  kind: "bitmap";
  assetId: string;
  w: number;
  h: number;
}
export type Obj = RectObj | OvalObj | StarObj | PathObj | TextObj | SymObj | BitmapObj;
export type ShapeObj = RectObj | OvalObj | StarObj | PathObj;

export type TweenKind = "motion" | "shape" | "classic";
export interface Tween {
  kind: TweenKind;
  ease: number; // -100..100
  bez: number[] | null; // custom cubic-bezier [x1,y1,x2,y2]
  rotate: "none" | "cw" | "ccw";
  turns: number;
  path: PathNode[] | null;
  orient: boolean;
  // --- v3 shape-tween topology: [fromNodeIndex, toNodeIndex] hint pairs ---
  hints?: [number, number][];
}

/** One property keyframe inside a keyframe span (property-level animation). */
export interface PropKey {
  frame: number; // absolute frame within the layer timeline
  value: number | string;
  // --- v3 graph editor: slope of the curve leaving / entering this key,
  //     in value units per frame. Undefined = linear towards the neighbour.
  outTan?: number;
  inTan?: number;
  // --- v3 per-segment easing override: cubic-bezier on normalised time
  bez?: [number, number, number, number];
}
export type PropMap = Partial<Record<string, PropKey[]>>;
/** Per-object property tracks inside one keyframe: { objId: { prop: PropKey[] } } */
export type PropTracks = Record<string, PropMap>;

export interface Keyframe {
  id: string;
  start: number;
  len: number;
  objs: Obj[];
  tween: Tween | null;
  label: string;
  action: string; // '', 'stop', 'play', 'goto:N', or 'script:<code>'
  // --- v2 ---
  comment?: string;
  marker?: string; // colour tag, e.g. "#ff5f56"
  script?: string; // frame script (runs when playhead enters this frame)
  propKeys?: PropTracks; // per-object-id property tracks: { objId: { prop: PropKey[] } }
}

export interface AudioClip {
  id: string;
  soundId: string;
  start: number;
  sync: "event" | "stream";
  loop: boolean;
  volume: number;
  // --- v2 ---
  inPoint?: number; // seconds into source (default 0)
  outPoint?: number; // seconds into source (default = duration)
  fadeIn?: number; // seconds (default 0)
  fadeOut?: number; // seconds (default 0)
  pan?: number; // -1..1 (default 0)
  muted?: boolean;
  solo?: boolean;
}

export type LayerType =
  | "normal" | "guide" | "mask" | "masked" | "audio"
  | "folder" | "camera" | "script" | "pose" | "reference";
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
  // --- v2 ---
  opacity?: number; // 0..1 (default 1)
  blend?: BlendMode; // default "normal"
  parentId?: string | null; // folder parenting (folder layers group children)
  depth?: number; // 3D ordering hint (default 0)
  script?: string; // script-layer code (runs once on Test Movie start)
}

export interface CameraState {
  x: number; // focal centre in stage coords
  y: number;
  zoom: number; // 1 = full stage
  rot: number; // degrees
}

export interface Scene {
  id: string;
  name: string;
  layers: Layer[];
  // --- v2 ---
  bg?: string; // scene background (falls back to doc.bg)
  fps?: number; // scene frame rate override (falls back to doc.fps)
  camera?: CameraState; // scene camera (falls back to doc.camera)
  transition?: "none" | "fade" | "cut"; // transition into this scene
  transitionDur?: number; // fade length in frames (default 12)
  frames?: number; // scene length in its own frame rate (default: longest layer)
}

export type SymbolType = "graphic" | "movieclip" | "button";
export interface Sym {
  id: string;
  name: string;
  type: SymbolType;
  layers: Layer[];
  folder?: string; // library folder path (build 9)
}

export interface MediaItem {
  id: string;
  name: string;
  type: "image" | "audio";
  w?: number;
  h?: number;
  duration?: number;
  folder?: string; // library folder path (v2)
  missing?: boolean; // bytes are gone (relink with the Relink dialog)
}

export interface Guide {
  id: string;
  axis: "h" | "v";
  pos: number;
  locked?: boolean; // v2: locked guides cannot be dragged
}

export interface DocMeta {
  units: "px" | "in" | "cm" | "mm";
  resolution: number; // ppi (metadata; affects print/export scale hints)
  transparent: boolean; // transparent stage background
  orientation: "landscape" | "portrait";
  loop: boolean; // default playback loop
  defaultLayerType: LayerType;
  defaultSymbolType: SymbolType;
  exportScale: number; // default export scale
  colorProfile: "sRGB" | "Display P3" | "Adobe RGB"; // metadata only (canvas is sRGB)
  mergeDrawing?: boolean; // v2 drawing mode: new shapes union with what they touch
  pixelAspect?: number; // width/height of a pixel (default 1 = square)
  displayAspect?: number; // display width/height override (default w/h)
  createdAt: string;
  modifiedAt: string;
  author: string;
}

export interface Bone {
  id: string;
  name: string;
  parentId: string | null;
  x: number; // joint position in rig space
  y: number;
  length: number;
  angle: number; // degrees, relative to parent (FK)
  minAngle: number; // constraint (degrees, relative)
  maxAngle: number;
  weight: number; // influence 0..1
}

export interface RigPose {
  id: string;
  name: string;
  frame: number;
  angles: Record<string, number>; // boneId -> angle
}

export interface Rig {
  bones: Bone[];
  poses: RigPose[];
  ikTargetBoneId: string | null;
  ikTarget: { x: number; y: number };
}

export interface MotionPreset {
  id: string;
  name: string;
  category: string;
  tween: Tween;
  // Optional property-keyframe template applied to the selected object.
  propKeys?: PropMap;
}

export interface ExportProfile {
  id: string;
  name: string;
  format: string;
  scale: number;
  from: number;
  to: number;
  transparent: boolean;
  quality: number;
}

export interface Doc {
  v: number; // 1 (legacy) or 2 (current)
  id: string;
  name: string;
  w: number;
  h: number;
  fps: number;
  bg: string;
  target: "html5" | "video"; // legacy "webgl" documents are migrated to html5 (no WebGL renderer exists)
  layers: Layer[];
  symbols: Record<string, Sym>;
  media: Record<string, MediaItem>;
  guides: Guide[];
  grid: { size: number; color: string };
  swatches: string[];
  // Optional for backward compatibility with older .anistudio documents.
  scenes?: Scene[];
  activeSceneId?: string;
  // --- v2 ---
  meta?: DocMeta;
  camera?: CameraState;
  rig?: Rig;
  scripts?: Record<string, string>; // named document scripts
  presets?: MotionPreset[]; // document motion presets
  exportProfiles?: ExportProfile[];
  workArea?: { start: number; end: number } | null;
  colorSets?: ColorSet[]; // named swatch groups (build 9)
}

/** A named, reusable group of swatches shown in the Colour panel. */
export interface ColorSet {
  id: string;
  name: string;
  colors: string[];
}
