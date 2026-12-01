# Concept-by-concept integration status

_Audit of the “Complete Animation Studio — professional feature-parity” brief against the
code that actually ships in this repository (`arena/c327d3f9-dileep90854`)._

**Method**: static scan of all 49 source modules (18,036 lines), the command table
(168 commands), the tool table (18 tools), the model interfaces, the exporters and the
test suite, followed by a headless run of every non-UI path. Nothing below is claimed
without a file reference, and features that need an unavailable browser API or codec are
marked **External** instead of being faked.

## Headline numbers

| Verdict | Items | Share |
|---|---|---|
| **Complete** — works end to end (model → render → save → export) | **61** | 69% |
| **Partial** — works, but specific sub-features are missing | **11** | 12% |
| **Missing** — not implemented | **12** | 14% |
| **External** — needs a browser API/codec/parser that is not in the repo | **4** | 5% |
| **Total audited** | **88** | 100% |

Your brief lists 61 concepts; because several of them bundle sub-features (e.g. “text”
covers five text types, formatting, paragraphs, path text and bidi), the audit expands
them into 88 verifiable items. **61 of 88 (69%) are fully integrated**
into the repo today; 23 (26%) still need work and 4 are
outside what a pure in-browser repo can honestly provide.

## Current build state

- Branch `arena/c327d3f9-dileep90854`, phases 1–6 pushed (`3e3887c` → `5ec907c` → this commit).
- `tsc --noEmit` 0 errors · `npm test` **58/58 passing** · `npm run build` single-file `dist/index.html` ≈ 679 kB (gzip ≈ 210 kB).
- Editors, renderer, exporters and tests all built on the existing architecture — nothing was restarted from scratch.

## Full matrix

### 1 Foundation  ·  Complete 6 · Partial 1 · Missing 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Project system: new, open, save, save as, save a copy, import, export project | **Complete** | `io/project.ts`, `sceneFile.ts`, `file.*` commands |
| Recent projects, autosave, crash recovery | **Complete** | StartScreen recents, `writeRecovery`/`clearRecovery`, autosave interval |
| Version history, backup, document validation | **Complete** | `pushHistory`, `file.history`, `file.backup`, `validateDoc` |
| Migration (v1→v2), versioned `.anistudio`, backward compatibility | **Complete** | `model/migrate.ts`, `normalizeScenes`; legacy documents load |
| Missing-asset scan + relink missing assets | **Partial** | `missingAssets()` reports them; no relink / choose-file dialog |
| Document settings (size/fps/units/resolution/bg/transparency/orientation/target/export scale) | **Complete** | DocSettings modal, `DocMeta`; the fake “WebGL” target was removed this build |
| Pixel / display aspect ratio | **Missing** | not in the model |
| Document preset library (HD/FHD/4K/social/banner/character/game/sprite/education/custom) | **Complete** | `PRESETS` in `model/factory.ts` |

### 2 Scenes & stage  ·  Complete 7 · Missing 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Scenes: create/rename/duplicate/delete/reorder/copy/paste/import/export/thumbnails | **Complete** | scene ops in `store.ts`, `ScenePanel`, thumbnails |
| Per-scene timeline, layers, fps, background, camera, frame range, transition | **Complete** | `Scene`, `engine/scenes.ts` |
| Sequence playback across scenes with transitions | **Complete** | `playSequence`, `showSceneForPlayback`, fade overlay |
| Scene navigation that keeps the editing context | **Complete** | edit stack preserved across scene switches |
| Stage viewport: zoom, pan, rulers, guides + lock, grid, snapping, smart guides, pasteboard | **Complete** | `Stage.tsx`, `ViewOpts`, `ViewPanel` |
| View parameters: snap tolerance, units, render quality, outline view, fit stage/selection, centre | **Complete** | `ViewOpts.snapTol/units/quality/guideLock`, `fitMode` |
| Selection & transform: select, subselect, free transform, marquee, lasso, handles, numeric pivot | **Complete** | 18 tools, stage drag modes, Properties transform fields |
| Polygon lasso, pivot tool, bitmap-selection tool | **Missing** | freehand lasso and numeric pivot exist; no dedicated tools |

### 3 Renderer  ·  Complete 2 · Partial 1 · External 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Canvas 2D renderer (vectors, text, bitmaps, symbols, masks, gradients, filters, 17 blends, camera, onion) | **Complete** | `engine/render.ts` |
| Render caching, offscreen buffers, worker rendering | **Partial** | per-render resolved-object cache only |
| WebGL renderer target | **External** | no WebGL pipeline; the misleading UI option was removed in build 6 |
| Test Movie / preview playback | **Complete** | `TestMovie.tsx`, `ctl.test` |

### 4 Vector & paint  ·  Complete 5 · Partial 3 · Missing 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Shape primitives: rect (incl. per-corner radii), oval, arc, donut, polygon, star, spiral, line | **Complete** | `mk*` factories, `RectObj.rc`, oval A0/A1, `mod.spiral` |
| Pen/pencil drawing + node editing (add/delete/convert anchors) | **Partial** | handles, join/split done; add/convert-point gestures missing |
| Path operations: join, split, simplify, smooth, straighten, optimise, close | **Complete** | `engine/paths.ts` + `mod.*` commands |
| Object drawing vs merge drawing | **Complete** | `meta.mergeDrawing` + `engine/merge.ts` |
| Boolean geometry: union, subtract, intersect, exclude, hole | **Complete** | `engine/boolean.ts` — real polygon clipping |
| Stroke→fill, expand/contract, break apart | **Complete** | `convertStroke`, expand/contract, `breakApart` |
| Brush engine: size, taper, smoothing, fluid/classic, pressure honesty | **Partial** | pressure/tilt only reported for real pen devices |
| Brush presets library | **Missing** | no preset model or UI |
| Paint bucket with gap closing + ink bottle | **Partial** | fills closed areas; no gap-closing sizes |

### 5 Colour & stroke  ·  Complete 3 · Missing 3

| Concept | Status | Evidence / gap |
|---|---|---|
| Colour formats/pickers/eyedropper/recent colours/palette import-export | **Complete** | `ColorPicker` HSV/RGB/A/HEX, `recentColors`, `importSwatches` |
| Named colour sets | **Missing** | only a flat swatch list |
| Gradients (linear/radial) with on-stage handles | **Complete** | `GradientEditor`, stage gradient drags, `gx/gy/gr` |
| Bitmap/pattern fills, gradient repeat modes, focal point | **Missing** | `Fill = string | Gradient | null` |
| Stroke styles: width, opacity, cap, join, miter, dash | **Complete** | `StrokeStyle` + Properties |
| Variable-width strokes, stroke alignment | **Missing** | — |

### 6 Text  ·  Complete 5 · Missing 1 · Partial 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Text types: static, point, area, dynamic, input (maxChars/password/variable) | **Complete** | `TextObj.ttype/boxW/maxChars` |
| Character formatting: family, size, bold, italic, underline, strike, colour, align, valign, tracking, leading, kerning | **Complete** | `TextObj` + Properties |
| Paragraph engine: paragraph spacing, first-line indent, box margins, text direction | **Complete** | build 6 — `measureText`/`textLayout` |
| Tabs, text-box height, bidi run ordering | **Missing** | no tab stops; box height is derived |
| Text on path | **Complete** | `pathNodes/pathOffset/pathSided`, `drawTextOnPath` |
| Unicode/Indic shaping + RTL | **Partial** | browser shaping + `ctx.direction`; no run-level bidi |
| Break apart to characters / text-to-vector | **Complete** | `breakApart` |

### 7 Timeline  ·  Complete 6 · Partial 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Frame operations, frame labels, frame actions | **Complete** | `tl.*` commands, `Keyframe.label/action` |
| Frame comments + colour markers | **Complete** | build 6 — `Keyframe.comment/marker` + editors |
| Work area | **Complete** | build 6 — ruler strip, set/clear, `playRange()` |
| Timeline zoom, scroll, ruler, timecode, multi-layer frame editing | **Complete** | `Timeline.tsx` |
| Onion skinning (before/after, outlines, scope, per-direction colours, opacity) | **Complete** | build 6 |
| Layer types (10), folder hierarchy, parenting, masks, guides | **Complete** | `LayerType`, `parentId`, mask/masked |
| Audio layers, waveforms, clip trim/split/fade/pan/envelope UI | **Partial** | model + playback honour fades/pan; no clip editor UI |

### 8 Animation  ·  Complete 6

| Concept | Status | Evidence / gap |
|---|---|---|
| Frame-by-frame animation | **Complete** | keyframes + playback |
| Classic tween | **Complete** | `addClassicTween` |
| Motion tween + property keyframes | **Complete** | `Tween`, `PropTracks` |
| Motion editor / graph editor / easing curves | **Complete** | `MotionPanel` graph editor, `engine/easing.ts` |
| Shape tween with shape hints | **Complete** | `autoShapeHints` + hint interpolation |
| Motion presets + Frame Picker | **Complete** | `MotionPreset`, `FramePickerPanel` |

### 9 Character & camera  ·  Complete 5 · External 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Bones, FK, CCD IK, angle constraints, poses | **Complete** | `engine/rig.ts` |
| Soft-skin weight painting | **Complete** | `engine/skin.ts` + `RigPanel` |
| Asset Warp mesh | **Complete** | `engine/warp.ts` + `WarpPanel` |
| Auto lip-sync (waveform → visemes) | **Complete** | `engine/lipsync.ts` + `LipSyncPanel` |
| Camera layer + camera keyframes | **Complete** | `engine/camera.ts`, `CameraPanel` |
| 3D transforms / 360° VR | **External** | 2D model only |

### 10 Symbols, library, effects  ·  Complete 2 · Partial 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Symbols (graphic/movieclip/button), instances, nested editing | **Complete** | `Sym`, `mkSymbolInstance`, edit stack |
| Library: folders, dependencies, relink, asset export | **Partial** | assets + symbols listed/searched/dragged; no folders or relink |
| Filters (9 kinds) + 17 blend modes | **Complete** | `FilterDef`, blend map |

### 11 Audio & video  ·  Complete 1 · Missing 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Audio import, playback, event/stream sync, WebM mux | **Complete** | `engine/audio.ts`, `assets.ts` |
| Video import & editing | **Missing** | no `<video>` pipeline |

### 12 Scripting  ·  Complete 1 · Missing 1

| Concept | Status | Evidence / gap |
|---|---|---|
| JS interactivity: isolated runtime, object/frame events, scripts | **Complete** | `engine/script.ts` + `ScriptPanel` |
| JSFL-style automation / editor scripting API | **Missing** | — |

### 13 Import  ·  Complete 2 · Missing 1 · External 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Import pipeline: PNG/JPG/GIF/BMP/WebP/SVG/audio, drag-drop, paste | **Complete** | `importFile`, drop handler, paste |
| Image Trace (bitmap→vector) | **Complete** | `engine/trace.ts` + `TracePanel` |
| Animated GIF frames + image sequences | **Missing** | GIF import takes the first frame only |
| PSD/AI/EPS import | **External** | needs parsers/native APIs |

### 14 Publish  ·  Complete 3 · Partial 2 · External 1

| Concept | Status | Evidence / gap |
|---|---|---|
| PNG/JPG/SVG + PNG/SVG sequences | **Complete** | `exportPNG`, `exportSVG`, `exportSequence` |
| Animated GIF + sprite sheets | **Complete** | `exportGIF`, `exportSpriteSheet` |
| Video: WebM (real, MediaRecorder) / MP4-H.264 | **Partial** | WebM shipped; MP4 is External |
| HTML5: baked player + real vector runtime | **Complete** | `exportHTML5`, `exportVectorHTML5` |
| Export settings panel, export profiles, batch export | **Partial** | per-format settings; profiles exist in the model only, no batch UI |
| XFL/FLA/SWF import/export | **External** | not faked anywhere |

### 15 Workspace & quality  ·  Complete 7 · Missing 2 · Partial 1

| Concept | Status | Evidence / gap |
|---|---|---|
| Panels (17 tabs), workspaces (10), resizable + persisted layout | **Complete** | `WORKSPACES`, resizers, `anistudio:ws` |
| Panel docking / user-defined workspaces | **Missing** | fixed layout presets |
| Accessibility panel + exported a11y metadata | **Complete** | `A11yPanel`, `a11y` fields |
| Shortcuts editor (rebind + persist) | **Complete** | Shortcuts modal |
| Shortcut conflict detection / import-export | **Missing** | — |
| Preferences | **Complete** | `prefs.ts` + Prefs modal |
| Undo/redo with labels | **Complete** | labelled history entries |
| Performance: offscreen caches, workers, large projects | **Partial** | no worker or offscreen caching |
| Documentation | **Complete** | README, ROADMAP, FEATURE_MATRIX, PARITY_AUDIT, PHASE6 |
| Automated tests | **Complete** | 58 `node:test` cases |

## What is still pending (and where it is planned)

| Pending item | Verdict | Planned phase | Size |
|---|---|---|---|
| Bitmap/pattern fills, gradient repeat modes + focal point | Missing | 7 | medium — new `Fill` variants + tiling renderer + exporters |
| Variable-width strokes, stroke alignment | Missing | 7 | medium — width profile per node, needs path offsetting |
| Brush presets library (spacing, texture, angle/roundness) | Missing | 7 | small/medium — preset model + panel |
| Library folders, dependencies, relink + missing-asset dialog | Partial/Missing | 7 | medium |
| Animated GIF frames + image sequence import | Missing | 7 | small — reuse `image/gif` decoder loop |
| Polygon lasso, pivot tool, bitmap-selection tool | Missing | 7 | small each |
| Pen anchor add/convert gestures, bucket gap closing | Partial | 7 | medium |
| Named colour sets | Missing | 7 | small |
| Audio clip editor (trim/split/fades/pan/envelope + waveform handles) | Partial | 8 | medium — model already supports it |
| Video import/editing | Missing | 8 | large — decode + frame sync, may stay External for some codecs |
| JSFL-style automation API | Missing | 8 | medium — script host over the command table |
| Export profiles UI + batch export | Partial | 8 | small/medium |
| Tabs, text-box height, bidi run ordering | Missing | 8 | medium (text layout engine work) |
| Panel docking / user-defined workspaces + shortcut conflict detection | Missing | 9 | medium |
| Pixel/display aspect ratio | Missing | 9 | small |
| Render caching, offscreen canvas, worker rendering | Partial | 10 | large — risk of regressions, needs perf harness |
| WebGL renderer target | External | 9 | large — must be a genuinely separate pipeline, never a label |
| MP4/H.264, XFL/FLA/SWF, PSD/AI/EPS, 3D/360 VR, Adobe Fonts | External | — | out of scope for an in-browser repo; the UI says so |

## Honesty corrections made by this audit

1. **Removed the fake “WebGL” document target.** The document settings offered
   “WebGL 2D” while every frame was rendered by the Canvas 2D pipeline. The option is
   gone; `Doc.target` is now `html5 | video`, and legacy files that stored `webgl` are
   migrated to `html5` with a warning (`migrateDoc`) plus a regression test.
2. **No decorative controls were added** in phases 1–6: every button, menu entry and panel
   field in the lists above is wired to model + renderer + save path.
3. Pressure/tilt support is only reported when a real pen device is present, and MP4,
   XFL/FLA/SWF, PSD/AI and 3D/VR are labelled External in-app.

## Reproducing this audit

```bash
git log --oneline          # phase commits
npx tsc --noEmit           # 0 errors
npm test                   # 58/58
npm run build              # dist/index.html
```
