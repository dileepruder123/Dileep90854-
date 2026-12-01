# What was implemented and updated (all phases)

This file records every change made on top of the original upload (`d4b525b` — 39 files,
453 KB) and where it lives. **No original file was deleted**: 34 modules were added and
28 existing files were extended in place.

- Base: `d4b525b` "Upload complete Adobe Animate project" (39 files, 453 KB)
- Now: `9358678` + merge `c6a3ccd` (76 files, ~1.3 MB of source, 20,620 lines)
- Result: `tsc` 0 errors · `npm test` 83/83 · `npm run build` 738.88 kB (gzip 228.13 kB)
- Audit: **82 Complete · 2 Partial (performance) · 0 Missing · 5 External of 89**

---

## 1 · Phase map

| # | Commit | Phase | Files | + | − |
|---|---|---|---|---|---|
| 1 | `08fdd5a` | Document v2, project system, rigging, camera, motion editor, filters, publishing | 35 | 4879 | 101 |
| 2 | `b408a36` | Polygon booleans, merge drawing, selection filters, brush taper/pressure, gradient handles | 16 | 1290 | 62 |
| 3 | `094747d` | Graph-editor tangents & segment easing, shape hints, tween baking, frame reversal | 11 | 844 | 50 |
| 4 | `481bd6b` | Asset Warp meshes, auto lip-sync, soft-skin weight painting | 18 | 1412 | 22 |
| 5 | `64ae8f7` | Multi-scene system: scene files, clipboard, thumbnails, context-preserving navigation | 13 | 744 | 54 |
| 6 | `3e3887c` | Stage view parameters, group/ungroup + select similar, palettes, area text, text on path | 15 | 980 | 46 |
| 7 | `5ec907c` | Per-corner rect radii, paragraph engine, frame comments/markers, work area, onion colours | 19 | 824 | 62 |
| 8 | `4e7f6e1` | Concept audit + removal of the fake “WebGL” document target | 8 | 266 | 3 |
| 9 | `020d5e0` | Tiling pattern/bitmap fills, gradient spread + focal point, tapered strokes, stroke alignment | 19 | 833 | 125 |
| 10 | `bd67a70` | Polygon lasso, pivot, bitmap-selection tools, real paint bucket (flood fill + gap closing) | 13 | 607 | 27 |
| 11 | `e0699ac` | Final integration pass (all remaining Partial/Missing concepts) | 27 | 2099 | 151 |
| 12 | `bc26f55` | `docs/CHANGES.md` — commit/file inventory | 1 | 380 | 0 |
| 13 | `bd1198e` | `scripts/render-demo.ts` + `npm run render:demo` (headless PNG/GIF/SVG output) | 4 | 107 | 0 |
| 14 | `9358678` | `README.md` | 1 | 62 | 0 |

---

## 2 · What each phase delivered

### Phase 1 — document v2, project system, character & camera, publishing
- **Model v2** (`model/types.ts`, `model/factory.ts`, `model/migrate.ts`): `Doc.v = 2`, scenes,
  media, guides with lock, scripts, a11y, filters, tween property tracks; v1 files migrate.
- **Project system** (`io/project.ts`): save / save-as / save-a-copy, version history, backup,
  `validateDoc`, recovery snapshots, recent projects, autosave.
- **Rigging** (`engine/rig.ts`, Rig panel): bones, parenting, FK, CCD IK with angle limits,
  object binding in bone space, pose capture/apply with interpolation.
- **Camera** (`engine/camera.ts`, Camera panel): camera layer with keyed x/y/zoom/rotation,
  sampled per frame and honoured by preview and every raster exporter.
- **Motion editor** (`ui/ProPanels.tsx`): property tracks, graph editor, easing presets.
- **Filters & blending** (`engine/render.ts`): 9 filter kinds with reorder/enable/remove, 17 blend modes.
- **Publishing** (`io/exporters.ts`, `io/runtime.ts`): sprite-sheet ZIP (atlas + JSON manifest),
  baked HTML5 player, Vector-HTML5 ZIP with a real display-list runtime.
- **Accessibility** (A11y panel), **scripting** (`engine/script.ts`, Scripts panel),
  **Image Trace** (`engine/trace.ts`), **preferences + 10 workspaces** (`prefs.ts`, `store.ts`).

### Phase 2 — drawing power
- **Real polygon booleans** (`engine/boolean.ts`): union, subtract, intersect, exclude, hole —
  polygon clipping, not visual fakes.
- **Merge drawing** (`engine/merge.ts` in `advanced.ts`): new shapes union with what they touch.
- **Stroke → fill**, expand/contract, break apart to characters/vectors.
- **Selection filters** (select shapes/paths/text/bitmaps/symbols/similar), grouping.
- **Brush taper + honest pressure/tilt** (pen-only, reported when the device supports it).
- **Gradient handles** on stage, lasso touch/contain modes.

### Phase 3 — animation depth
- Graph editor with editable Bézier tangents and **per-segment easing curves**.
- **Shape hints** with automatic hint generation and hint interpolation.
- **Tween baking** to frame-by-frame and **frame reversal**.

### Phase 4 — character animation
- **Asset Warp** meshes (`engine/warp.ts`, Warp panel) — vector, exported to SVG and the runtime.
- **Auto lip-sync** (`engine/lipsync.ts`): waveform → viseme keyframes, per-sound.
- **Soft-skin weight painting** (`engine/skin.ts`): per-node bone weights, normalised on bind.

### Phase 5 — scenes and stage control
- **Multi-scene system** (`model/scenes.ts`, `engine/scenes.ts`, `io/sceneFile.ts`): create,
  rename, duplicate, delete, reorder, copy/paste, import/export a scene as a file, thumbnails,
  per-scene bg/fps/camera/transition, sequence playback with fades, context kept while switching.
- **Stage view parameters**: pasteboard, snap tolerance, units, full/outline quality, guide lock,
  fit stage/selection, centre, smart guides.
- **Path ops** (`engine/paths.ts`): join, split, simplify, smooth, straighten, optimise, close, spiral.
- **Colour**: HSV/RGB/HEX/alpha picker, recent colours, palette import/export, oval arc/donut.
- **Text**: area text, text on a path.

### Phase 6 — precision & timeline polish
- **Per-corner rectangle radii** (`RectObj.rc`), arc/donut parameters.
- **Paragraph engine** with one shared `textLayout` used by canvas, SVG and the runtime:
  paragraph spacing, first-line indent, box margins, direction, vertical alignment.
- **Frame comments + colour markers**, **work area** (ruler strip, set/clear, playback range),
  **onion-skin colours** per direction and opacity.

### Audit build (`4e7f6e1`)
- `docs/CONCEPT_STATUS.md`: concept-by-concept audit with file-level evidence.
- **Removed the fake “WebGL” document target**; legacy docs migrate to `html5` (regression tested).

### Phase 7 — fills and strokes
- **Pattern fills** (`PatternFill`): stripes, checker, dots, grid, zigzag, bitmap tile, scale/angle.
- **Gradient spread** (pad/repeat/reflect where Canvas allows — pad only for radial, stated in UI)
  and **radial focal point**.
- **Tapered strokes as real geometry** (`StrokeStyle.taper/minWidth`, `taperOutline`) shared by
  canvas, SVG and vector HTML5.
- **Stroke alignment** (center/inside/outside) and the missing **Stroke Style panel**.

### Phase 8 — selection tools and paint
- **Polygon lasso**, **pivot tool** (`setPivotAt`), **bitmap-selection tool** (bitmap-only marquee).
- **Real paint bucket** (`engine/fill.ts`): flood fill with tolerance, gap closing, expansion,
  traced back into vector rings → real paths; ink bottle for strokes.
- Fixed two shortcut collisions (`Ctrl+Shift+V`, `Y`) and added unique-binding tests.

### Diagnostics & observability (post-integration, `src/diagnostics.ts`, `ui/Diagnostics.tsx`)
- **Request log** in `vite.config.ts`: one terminal line per request, plus a warning when Vite’s
  SPA fallback answers a missing module with `index.html` + 200.
- **Diagnostics panel** (Window ▸ Diagnostics, `Ctrl+Alt+D`): pointer counters that separate
  “no input reaches the canvas” from “the edit was refused”, capability checks, an event log,
  and two self tests (render the frame; insert a rectangle through the model).
- **Refusals are no longer silent**: locked/hidden/audio-layer edits log and toast.
- **Crash screen** in `main.tsx`: a render error shows the stack and the log instead of a blank page.
- Tests: `tests/diagnostics.test.ts` (7 cases) → suite at 90.

### Final integration pass (`e0699ac`) — no new phase number
- **Colour sets** in the document (`Doc.colorSets`) with Swatches-panel chips.
- **Brush presets** (`Prefs.brushPresets`) + real **stroke spacing** option.
- **Library folders** (slash paths on symbols/media), **relink** of missing assets, **asset export**.
- **Audio clip editor**: in/out points, fades, pan, mute, trim-in/out, split at playhead
  (`splitClip`/`trimClip`, pure and tested).
- **Pixel / display aspect ratio** (`model/aspect.ts`) applied by the renderer and the SVG exporter.
- **Text tab stops**, **fixed box height**, **auto paragraph direction** (browser UBA ordering).
- **Animated GIF frames**, **image sequences**, **video sampled to frames** (movie clip, no live
  video layer), all with real media entries.
- **Export profiles + batch export** with per-profile error capture.
- **JSFL-style `ani` automation** host over the 188-command table.
- **Panel docking** (left/right) and **saved user workspaces**; **shortcut conflict scan** +
  JSON import/export; **Alt+click anchor insertion** (de Casteljau split).

---

## 3 · Files that already existed and were extended (28)

| File | + | − | What changed |
|---|---|---|---|
| `src/actions.ts` | 839 | 8 | scene/tween/warp/lipsync/path/boolean actions, bucket fill, pivot, text box |
| `src/io/exporters.ts` | 748 | 23 | GIF/WebM/HTML5/vector HTML5/sprite sheet, filters, taper, aspect, tabs |
| `src/ui/Stage.tsx` | 558 | 93 | 18 tools, transform/rotate/scale, node editing, warp, gradients, onion, guides |
| `src/engine/render.ts` | 392 | 30 | filters, 17 blends, taper, patterns, gradients, masks, camera, aspect |
| `src/ui/Modals.tsx` | 366 | 11 | doc settings, export dialog + profiles, shortcuts + conflicts, prefs, validate |
| `src/ui/Properties.tsx` | 324 | 29 | text/paragraph/tabs, stroke style, sound clip editor, brush presets, filters |
| `src/engine/geometry.ts` | 298 | 31 | text layout, tab runs, direction, taper outlines, transforms, bounds |
| `src/ui/Panels.tsx` | 283 | 9 | colour picker/gradients/swatches + colour sets, align, transform, history, view |
| `src/model/types.ts` | 275 | 7 | v2 model: scenes, media, filters, a11y, scripts, tween tracks, aspect, tabs |
| `src/store.ts` | 265 | 14 | scenes, workspaces, dock state, tool options, history, brush spacing |
| `src/engine/timeline.ts` | 180 | 15 | property tracks, keyframe ops, work area, color markers, comments |
| `src/ui/Timeline.tsx` | 166 | 3 | comments/markers, work area, audio waveform clips, multi-layer editing |
| `src/commands.ts` | 158 | 2 | command table grown to 188 entries (tools, tweens, booleans, window…) |
| `src/ui/ScenePanel.tsx` | 145 | 19 | scene list, reorder, thumbnails, per-scene settings, transitions |
| `src/App.tsx` | 131 | 25 | layout, panel docking, playback loop, sequence playback, recovery |
| `src/io/project.ts` | 124 | 7 | v2 save/load, history, backup, validation, missing-media detection |
| `src/ui/Library.tsx` | 113 | 18 | folders, relink, asset export, usage counts, preview player |
| `src/model/factory.ts` | 172 | — | mk* factories for every object type, presets, symbols |
| `src/ui/MenuBar.tsx` | — | — | new menus (Insert/Modify/Window), workspace save/apply, import entries |
| `src/ui/common.tsx`, `src/ui/Toolbar.tsx`, `src/ui/TestMovie.tsx`, `src/ui/StartScreen.tsx`, `src/ui/thumbs.tsx`, `src/ui/index.css`, `index.html`, `package.json` | — | — | controls, tool rail, test-movie runtime, start screen, thumbs, styles, deps |

## 4 · New modules (34)

| New file | Purpose |
|---|---|
| `src/advanced.ts` | advanced operations: booleans, merge, break apart, filters, publishing helpers, script/a11y setters |
| `src/completion.ts` | colour sets, library folders/relink, audio clip editing, export profiles + batch, workspaces, brush presets, GIF/sequence/video import, `ani` automation, extra commands |
| `src/prefs.ts` | preferences store (persisted), brush presets, saved workspaces, shortcut warning flag |
| `src/engine/boolean.ts` | polygon clipping: union / subtract / intersect / exclude / hole |
| `src/engine/paths.ts` | join, split, simplify, smooth, straighten, optimise, spiral, anchor insertion |
| `src/engine/rig.ts` | bones, FK, CCD IK, limits, poses |
| `src/engine/skin.ts` | soft-skin weights |
| `src/engine/warp.ts` | asset-warp meshes |
| `src/engine/lipsync.ts` | waveform → visemes |
| `src/engine/camera.ts` | camera layer sampling |
| `src/engine/fill.ts` | flood fill, gap closing, morphology, ring tracing (paint bucket) |
| `src/engine/trace.ts` | bitmap → vector trace |
| `src/engine/scenes.ts` | scene helpers, backgrounds, transitions, sequence fps |
| `src/engine/script.ts` | isolated script runner + syntax check |
| `src/engine/easing.ts` | easing curves (extended) |
| `src/model/migrate.ts` | v1→v2 migration, validation, missing-asset scan |
| `src/model/scenes.ts` | scene normalisation/sync |
| `src/model/aspect.ts` | pixel/display aspect ratio + output frame size |
| `src/model/library.ts` | folder paths, rename rewrite, folder filter |
| `src/io/sceneFile.ts` | scene import/export files |
| `src/io/runtime.ts` | vector HTML5 display-list runtime |
| `src/ui/ProPanels.tsx` | motion editor, rig, camera, frame picker, filters, scripts + automation, warp, lip-sync, trace, a11y, scene settings |
| `src/ui/ScenePanel.tsx` | scenes panel |
| `tests/engine.test.ts` · `tests/model.test.ts` · `tests/integration.test.ts` | 83 `node:test` cases |
| `scripts/render-demo.ts` | headless demo render (PNG/GIF/SVG) |
| `docs/*` (9 files) | audit, roadmaps, phase reports, completion report, change log |

---

## 5 · One-file website

`site/animate-studio.html` (722 KB) is the entire editor — React, styles, all 8 phases and the
final integration pass — inlined into a single HTML document. Open it from disk (`file://`) or
copy it to any static host: no server, no `npm install`, no network calls.

```bash
npm run build:site    # rebuild it (scripts/build-site.mjs)
npm run verify:site   # boot it headlessly: renders 26 buttons, 0 problems
```

## 6 · Verify it

```bash
npm install
npm run typecheck    # tsc --noEmit → 0 errors
npm test             # 83/83
npm run build        # dist/index.html 738.88 kB (gzip 228.13 kB)
npm run dev          # http://localhost:5173
npm run render:demo  # output/*.png + demo.gif + demo-frame.svg from the real renderer
```

## 7 · Deliberately not implemented (labelled External in-app)

- **WebGL renderer** — Canvas 2D only; the misleading “WebGL” target was removed.
- **MP4/H.264** — no scriptable encoder; WebM (MediaRecorder) is the real video export.
- **XFL/FLA/SWF**, **PSD/AI/EPS**, **3D/360° VR** — proprietary formats / a 2D model.
- **Video import** samples frames into a movie clip; there is no live video layer.
- **Automation** is a JSFL-style `ani` API, not `.jsfl` compatibility.
- Brush pressure/tilt works only with a pen; the panel states this for mice.
- Performance: offscreen layer buffers and worker rendering are not implemented (the two
  remaining Partial rows in `docs/CONCEPT_STATUS.md`).

## 8 · Where to read more

`docs/CONCEPT_STATUS.md` (verdict per concept) · `docs/COMPLETION.md` (final pass) ·
`docs/CHANGES.md` (every commit/file) · `docs/PHASE6.md`, `PHASE7.md`, `PHASE8.md` ·
`docs/ROADMAP.md` · `docs/FEATURE_MATRIX.md` · `docs/PARITY_AUDIT.md`.
