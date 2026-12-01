# Animation Studio — professional parity audit

> **Status note (final integration pass).** This document records the original parity audit.
> Where a row below still says Missing/Partial, the authoritative current verdict is
> `docs/CONCEPT_STATUS.md` (82 Complete · 2 Partial · 0 Missing · 5 External of 89) and the
> change log in `docs/COMPLETION.md`. The rows for relink, aspect ratio, library folders,
> the audio clip editor, video import, GIF/sequence import, automation, export profiles,
> panel docking, shortcut conflicts, tab stops/box height, colour sets, brush presets and
> node add/convert anchors are now **Done**.

_Audited against the "Complete Animation Studio — professional feature-parity" brief._
Method: static scan of `src/` (17.7k lines, 31 modules), command table (150 commands),
tool table (18 tools), panel tabs (17), doc model inspection, and a headless run of the
action layer (`tsx` + stubbed DOM) for every non-UI path.

Status key: **Done** = works end to end (model → render → save → export).
**Partial** = works, but sub-features are missing (listed). **Missing** = not implemented.
**External** = needs a browser API/codec/service that is not in the repo.

## A. Document, project, scenes

| Feature | Status | Evidence / gap |
|---|---|---|
| New / open / save / save as / save copy / import / export project | Done | `io/project.ts`, `file.*` commands |
| Recovery, autosave, version history, backup | Done | `pushHistory`, `writeRecovery`, `file.backup` |
| Validation, migration v1→v2, missing-asset scan | Done | `model/migrate.ts`, `file.validate` |
| Relink missing assets | Missing | scan reports, no relink dialog |
| Document settings (name/size/fps/units/resolution/bg/transparent/orientation/target/export scale) | Done | `DocSettings` modal + `DocMeta` |
| Presets (HD/FHD/4K/social/banner/web/character/game/sprite/presentation/education/custom) | Done | `PRESETS` in `model/factory.ts` |
| Pixel aspect / display aspect ratio | Missing | not in the model |
| Scenes: create/rename/duplicate/delete/reorder/switch/copy/paste/import/export/thumbnails | Done | `store.ts` scene ops, `ScenePanel` |
| Per-scene timeline, layers, bg, fps, camera, frame range, transition | Done | `Scene.bg/fps/camera/frames/transition`, `engine/scenes.ts` |
| Sequence preview / scene playback | Done | `playSequence`, `showSceneForPlayback`, fade overlay |
| XFL / FLA import-export, SWF | External | not faked anywhere in the UI |

## B. Stage / viewport / renderer

| Feature | Status | Evidence / gap |
|---|---|---|
| Stage, pasteboard colour, zoom/pan/hand, rulers (px/in/cm/mm), guides, guide lock, grid, snapping (grid/guides/objects), smart guides | Done | `Stage.tsx`, `ViewOpts`, `ViewPanel` |
| Fit stage / fit selection / centre, zoom %, view offsets | Done | `fitView`, `fitSelectionView`, `centerStage` |
| Selection boxes, scale/rotate/skew handles, pivot fields, camera frame, safe areas | Done | `Stage.tsx`, `Properties.tsx` |
| Outline / wireframe view quality, HiDPI | Done | `forceOutline`, `devicePixelRatio` |
| Renderer: vectors, text, bitmaps, shapes, nested symbols, masks, filters, blend modes, alpha, gradients, motion paths, camera, onion, preview, export | Done | `engine/render.ts`, `renderFrameToCanvas` |
| Render caching / workers | Partial | per-render `rcache` for resolved objects; no offscreen cache or worker |
| WebGL renderer | Missing | no WebGL target is advertised in the UI (honest) |

## C. Drawing & vector tools

| Feature | Status | Evidence / gap |
|---|---|---|
| Select / subselect / free transform / lasso / zoom / hand | Done | 18 tools in `Toolbar.tsx` |
| Polygon lasso, pivot tool, bitmap selection tool | Done (build 8) | `polylasso`/`pivot`/`bitmapselect` |
| Select all / invert / by kind / by layer / similar / copy / paste / duplicate / delete / break apart | Done | `actions.ts` |
| Group / ungroup / paste attributes | Done | `groupSelection`, `ungroupSelection`, `pasteAttributes` |
| Transform params (x/y/sx/sy/rotation/skew/flip/pivot/alpha/origin) | Done | `Properties.tsx` |
| Rect / rounded rect / oval / arc / donut / line / polygon / star / spiral / pen / pencil / brush / bucket / ink / eyedropper / eraser | Done | tools + `mk*` factories, arc/donut presets |
| Independent corner radii | Done | `RectObj.rc` + `rectRadii()`, per-corner bezier rects in `buildPath`/`shapeToNodes`, Properties TL/TR/BR/BL fields |
| Pen: add/delete/convert anchor, smooth/corner, independent handles, close/open, join/split | Partial | handles + open/close + join/split done; add/convert-point gestures missing |
| Boolean ops (union/subtract/intersect/exclude/hole), merge drawing, stroke→fill, expand/contract | Done | `engine/boolean.ts`, `engine/merge.ts` wiring in `actions.ts` |
| Simplify / smooth / straighten / optimise paths | Done | `engine/paths.ts` |
| Brush engine (size/taper/pressure/smoothing/fluid-classic) | Partial | no spacing, texture, angle/roundness, presets library |
| Brush presets (save/import/export, library) | Missing | — |

## D. Colour, fill, stroke

| Feature | Status | Evidence / gap |
|---|---|---|
| RGB / HSV / alpha / HEX / picker / eyedropper / recent / swatches / palette import-export | Done | `Panels.tsx` |
| Named colour sets | Missing | — |
| Solid, linear, radial gradients + on-stage gradient handles, stops, centre/scale | Done | `ColorPanel`, `GradientEditor`, stage drags |
| Bitmap fill, pattern fill, custom pattern | Done (build 7) | `PatternFill`, `paintFor`, SVG `<pattern>`, runtime tiles |
| Gradient repeat modes, focal point | Done (build 7, linear spread; radial pad-only) | `Gradient.spread/fx/fy` |
| Stroke colour/width/opacity/cap/join/miter/dash | Done | `StrokeStyle`, `Properties.tsx` |
| Variable-width strokes, stroke alignment | Done (build 7) | `StrokeStyle.taper/align`, `taperOutline` |
| Paint bucket (enclosed areas, gap closing sizes) | Done (build 8) | `engine/fill.ts` flood fill + gap closing + vector trace |
| Ink bottle (add/change stroke) | Done | `ink` tool |

## E. Text

| Feature | Status | Evidence / gap |
|---|---|---|
| Static text, point text, dynamic, input (maxChars, password, variable) | Done | `TextObj` |
| Area text (wrap width) | Done | `boxW`, `wrapText` |
| Text on path | Done | `pathNodes`, `drawTextOnPath`, `mod.textOnPath` |
| Font family/size/bold/italic/underline/strike/colour/alpha/align/valign/tracking/line height | Done | `TextObj`, `Properties.tsx` |
| Paragraph spacing, indentation, margins, kerning, text direction (RTL) | Done | `TextObj.paraSpacing/indent/marginL/marginR/marginT/kern/dir`, paragraph-aware `measureText`, shared `textLayout()` used by canvas, SVG and HTML5 exporters |
| Tab stops, text box height | Missing | no tab-stop model; box height follows the measured paragraph block |
| Break apart into characters, text-to-vector | Done | `breakApart` |
| Missing-font detection / font embedding / Adobe Fonts workflow | Missing | External for the cloud part |
| Unicode/Indic/RTL rendering | Partial | the browser shapes glyphs and `ctx.direction = rtl` orders each line; no bidi reordering between runs |

## F. Timeline / layers / onion

| Feature | Status | Evidence / gap |
|---|---|---|
| Layers (10 types incl. folder/camera/pose/reference), add/delete/duplicate/rename/reorder/hide/lock/outline/colour/opacity/blend/depth/parent | Done | `Layer`, `Timeline.tsx`, `LayerProps` |
| Frame ops (insert, keyframe, blank, remove, clear, extend, copy/cut/paste, move) | Done | `tl.*` commands |
| Frame labels + frame actions | Done | `Keyframe.label/action`, `ScriptPanel` |
| Frame comments, markers | Done | `Keyframe.comment/marker`, timeline footer editors, colour stripe in `Span`, `tl.frameComment`/`tl.frameMarker` |
| Work area | Done | `doc.workArea` + draggable amber strip in the ruler, set-from-selection / clear commands, `playRange()` bounds playback and audio |
| Timeline zoom/scroll, ruler, timecode | Done | `Timeline.tsx` |
| Onion skin: before/after, outline, selected-layers scope, per-direction colours, opacity | Done | `onion.colorBefore/colorAfter/opacity`, `renderOnion` base alpha, timeline colour swatches |

## G. Animation

| Feature | Status | Evidence / gap |
|---|---|---|
| Frame-by-frame, keyframes, blank frames, multi-frame edit, playback | Done | `Timeline.tsx`, `actions.ts` |
| Classic tween (position/scale/rotation/alpha/skew, ease, direction/count) | Done | `Tween` kinds, `advanced.ts` |
| Motion tween + motion path editing, orient-to-path, reverse | Done | `Tween.kind = "motion"`, `MotionPanel` |
| Property keyframes for transform/appearance/filters/camera | Done | `PropTracks`, `samplePropTrack` |
| Motion editor / graph editor with tangents and easing presets | Done | `ProPanels.GraphEditor` |
| Motion presets (save/import/export/apply) | Done | `advanced.ts` presets |
| Shape tween with hints + topology warning | Done | `alignShapeNodes`, `Tween.hints` |

## H. Character animation

| Feature | Status | Evidence / gap |
|---|---|---|
| Bones: root/child/parent, constraints, length/angle, FK | Done | `engine/rig.ts`, `RigPanel` |
| IK: two-bone + CCD solver, pose keyframes + interpolation | Done | `solveTwoBone`, `solveCCD`, `poseRig` |
| Soft skin weighting + weight painting | Done | `engine/skin.ts`, stage painter |
| Asset Warp (vector + raster mesh, draggable nodes, keyframeable) | Done | `engine/warp.ts`, `WarpPanel` |
| Auto lip-sync (RMS + zero crossing → 10 visemes, generated layer) | Done | `engine/lipsync.ts`, `LipSyncPanel` |
| Advanced rigging (rig root, hard/soft bones, joint deformation meshes) | Partial | hard/soft weights exist; no deform mesh editor |

## I. Camera / 3D / VR

| Feature | Status | Evidence / gap |
|---|---|---|
| Camera layer, keyframes, pan/zoom/rotate, preview, reset | Done | `engine/camera.ts`, `CameraPanel` |
| 3D transforms (position Z, rotation X/Y, perspective, 3D gizmo) | Missing | `depth` is only a z-order hint |
| 360°/VR authoring, GLB import | External | not implemented, not advertised |

## J. Symbols / library

| Feature | Status | Evidence / gap |
|---|---|---|
| Graphic/MovieClip/Button, create/convert/edit-in-place/nest/duplicate/rename/swap/type-change | Done | `actions.ts`, `Library.tsx` |
| Instance props (name, loop, first frame, playback offset, alpha/tint/brightness/blend/filters) | Done | `SymObj`, `Properties.tsx` |
| Frame picker (thumbnails, labels, apply frame, loop modes) | Done | `FramePickerPanel` |
| Library: import, search, rename, delete, duplicate, preview, usage | Done | `Library.tsx` |
| Library folders / nested folders / CC-style asset library import-export | Missing | — |

## K. Filters / blend modes

Blur, drop/inner shadow, glow/inner glow, bevel, gradient glow/bevel, colour adjust,
tint/brightness/contrast/saturation/hue, reorder/disable/duplicate, and 17 canvas
blend modes are **Done** (`FiltersPanel`, `BLEND_MAP`). Non-canvas blend modes are
not offered (no fake options).

## L. Audio / video

| Feature | Status | Evidence / gap |
|---|---|---|
| Audio import, waveforms, playback, sync event/stream, loop, volume, in/out, fade, pan, mute/solo | Done | `engine/audio.ts`, `Timeline` waveform |
| Audio clip split/join UI, volume envelopes | Missing | split exists via frame ops only |
| Audio export (muxed into WebM) | Done | `exportWebM` |
| Video import/playback/export | Missing | browser decoders only; no video layer type |

## M. Scripting

| Feature | Status | Evidence / gap |
|---|---|---|
| Isolated JS runner, frame/object/document scripts, timeline API, Test Movie | Done | `engine/script.ts`, `ScriptPanel` |
| Event system (mouse/key/touch) in published output, button events | Partial | button states exist; pointer events limited to click |
| JSFL-style automation / batch commands | Missing | — |

## N. Import / trace

| Feature | Status | Evidence / gap |
|---|---|---|
| PNG/JPEG/WebP/GIF/SVG import, audio import, drag-drop, clipboard paste | Done | `actions.importImage/importAudio`, `commands.importFile` |
| Image trace (threshold + marching squares → vector) | Done | `engine/trace.ts`, `TracePanel` |
| Animated GIF frame import, image sequences, PSD/AI/EPS layered import | Missing | External for PSD/AI |

## O. Publishing / export

| Feature | Status | Evidence / gap |
|---|---|---|
| PNG, transparent PNG, SVG, GIF, WebM, PNG/SVG sequence, sprite sheet, vector HTML5, baked-frame HTML5 player | Done | `io/exporters.ts` |
| Export settings (scale, range, quality, transparent, naming) | Partial | per-exporter options, no unified panel |
| Batch export / export presets / progress + cancel | Partial | `exportProfiles` stored; no batch runner UI |
| MP4/H.264 | External | needs WebCodecs/FFmpeg |
| Editable CreateJS-style HTML5 output | External | the published player is a baked runtime; labelled as such |

## P–R. Workspace, accessibility, preferences, reference features

Panels (17 tabs + Properties/Library/Timeline), 10 workspaces, preferences, shortcut
editor with conflict checks, accessibility metadata and per-object labels: **Done**.
Panel docking/undocking, custom saved workspaces, turntable workflow and Content
Credentials provenance: **Missing** (the last two are partly external).

---

## Phased plan (remaining work)

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: model migration, scenes, undo, autosave, validation | **Done** (build 1–2) |
| 2 | Vector drawing, merge/boolean, brushes, colour | **Done** (build 2–3) |
| 3 | Timeline, classic/motion/shape tweens, motion editor, presets, frame picker | **Done** (build 3) |
| 4 | Rigging, IK, soft skin, asset warp, lip-sync | **Done** (build 4) |
| 5 | Scenes, stage parameters, path tools, colour formats, area text + text on path | **Done** (build 5) |
| 6 | Frame comments/markers/work area, onion colours, per-corner radii, text paragraph engine (+ export parity) | **Done** (build 6) |
| 7 | Tiling fills, gradient spread/focal, tapered + aligned strokes (**done**); brush presets, library folders, GIF-sequence import, polygon lasso + pivot tools, relink assets | Partly done |
| 8 | Video layers, audio clip split UI, JSFL-style automation, batch export panel | Later (needs media/codec work) |
| 9 | 3D transforms / WebGL renderer, 360° VR | External-dependent |
| 10 | Performance: offscreen caches, worker rendering, large-project profiling | Later |
