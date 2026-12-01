# Implementation Roadmap (phased, per prompt §61)

## Dependency map
```
types (v2, all optional fields) ──► migrate/validate ──► factory defaults
        │                              │
        ├─► geometry (skewY/pivot) ──► render (blend/filters/camera/stroke-style)
        ├─► timeline (classic/propkeys) ──► actions ──► Properties/Timeline UI
        ├─► rig (FK/IK) ──► Rig panel + Stage overlay
        ├─► trace (marching squares) ──► Trace panel ──► actions (add path)
        └─► script (isolated runner) ──► TestMovie + HTML5 runtime
project IO (v2, history, backup, scene IO) ──► commands/menu/modals
exporters (spritesheet, editable HTML5) ──► Export modal
```

## Phase 1 — Architecture & project foundation ✅ (this build)
- `src/model/types.ts`: v2 optional fields (DocMeta, Camera, Rig, scripts, presets,
  blend/filters/skewY/pivot/stroke-style/a11y on objects, classic tween, propkeys,
  frame comment/marker/script, audio trim/fade/pan, layer opacity/blend/folder types).
- `src/model/migrate.ts` (new): `migrateDoc`, `validateDoc`, `missingAssets`.
- `src/io/project.ts`: v2 serialize, v1+v2 parse via migrator, Save As/Copy,
  scene export/import, version history, backup/restore helpers.
- `src/model/factory.ts`: v2 defaults, 8 new presets, `mkCamera/mkBone` helpers.
- Doc settings expanded (units, resolution, transparent, orientation, playback,
  defaults, export scale, color profile metadata). Scene bg/fps/camera.
- Tests: migration, validation, missing-assets, scene IO round-trip.

## Phase 2 — Vector drawing & stage (complete)
- Stroke styles (dash/cap/join) end-to-end (model → render → SVG export → UI).
- Skew Y + pivot in `objMatrix` (defaults preserve old behaviour).
- Path simplify/smooth/straighten actions wired to existing geometry helpers.
- `src/engine/boolean.ts`: dependency-free polygon booleans (union / subtract /
  intersect / exclude), N-way `unionRings`, `expandStroke`, `expandFill`, ring ↔
  node conversion; side-probe boundary classification + spur pruning.
- Combine commands (menu + stage context menu), Convert Lines to Fills, Expand /
  Contract Fill, Merge Drawing mode (`doc.meta.mergeDrawing`).
- Advanced selection: by type, invert, active layer, lasso touch/contain.
- Brush pressure + arc-length end taper + width smoothing controls.
- Gradient transform: on-stage centre/axis handles plus numeric gx/gy/gr fields.
- Remaining: group/ungroup (Phase 3/9 UI polish), select-similar, paste attributes.

## Phase 3 — Timeline & animation (complete)
- Classic Tween kind (same interpolation as Motion, distinct UI + export label).
- Property keyframes: `Keyframe.propKeys` overlay resolved in `resolveLayer`.
- Motion presets: save/apply/rename/delete (localStorage + JSON import/export).
- Frame Picker panel (graphic symbol frames → set instance `first`).
- Graph editor: per-property curves with draggable keys (re-time / re-value),
  draggable in/out tangent handles (`PropKey.inTan/outTan`, cubic Hermite),
  per-segment bezier easing presets (`PropKey.bez`), linear/smooth actions and
  click-to-scrub — `src/ui/ProPanels.tsx` + `src/advanced.ts`.
- Shape hints: `Tween.hints` pairs start/end outline nodes, nearest-distance
  auto-generation, and arc-length resampling so outlines with different node
  counts still morph (`alignShapeNodes` in `src/engine/timeline.ts`).
- Timeline polish: property-keyframe diamonds on layer rows, "Convert Tween to
  Frame-by-Frame", "Reverse Frames" (mirrors spans, tweens and property keys).
- Remaining: frame markers/comments UI, shape-hint on-canvas node picking.

## Phase 4 — Character animation — COMPLETE
- `src/engine/rig.ts`: FK, two-bone IK, CCD IK, angle constraints, pose keyframes.
- Rig panel: create/delete bones, parent, length/angle, IK target solve, pose save.
- `src/engine/warp.ts`: Asset Warp mesh (3×3 default, up to 12×12), piecewise-bilinear
  deformation of anchors and Bézier handles. Mesh overlay + point dragging on stage
  (`warpEdit`), Warp panel (add/reset/remove/regrid), and the deformed outline is what
  SVG, sprite sheets, video and published HTML5 output draw — vectors stay vectors.
- `src/engine/lipsync.ts`: audio → viseme track. Per frame RMS energy + zero-crossing
  rate, hold/min-run quantisation, 10 visemes (AI/E/O/U/MBP/FV/L/WQ/ETC/REST).
  `createMouthSymbols` builds editable mouth artwork, `lipSyncGenerate` writes a
  keyframed "Lip Sync" symbol-instance layer above the audio clip.
- `src/engine/skin.ts`: soft skinning. Distance envelope weights per path node
  (4 bones max, normalised), smoothing, and a stage weight painter (`weightPaint`,
  colour-coded node dots). Deformation is a pure function of the pose, so it undoes.
- Honest boundary: lip-sync is amplitude/tilt classification, not phoneme recognition;
  warp is a single mesh per object (no pins/depth layers).

## Phase 5 — Scenes, stage, vector tools, colour & text (in progress)
### Part A — Multiple scenes — COMPLETE
- `src/engine/scenes.ts`: per-scene `sceneLength` (explicit `frames` or longest
  layer), `sceneFps`, `sceneBackground`, `sceneCamera`, `sequencePlan` (each scene
  laid onto the document frame grid using its own fps), `sequenceLength`,
  `sceneAtSequenceFrame`, `transitionAlpha`.
- `src/io/sceneFile.ts`: self-contained `anistudio-scene` v1 files — scene layers,
  transitively referenced symbols, media metadata and optional asset data URLs;
  `parseSceneFile` validates, `remapSceneFile` gives every id a fresh value and
  repoints symbol/media references (media is reused when name+kind already exist).
- `store.ts`: `copyScene`, `pasteScene`, `importSceneFromJSON`, `downloadSceneFile`,
  `sceneFileFor`, `nextScene`/`prevScene`, `playSequence`, `showSceneForPlayback`,
  per-scene editing context (`sceneCtx`) restored on every switch, `curLength`
  honours a scene's pinned frame range.
- Playback clock (App) runs sequences scene-by-scene with per-scene fps and audio
  restart; `Stage` draws the "fade" transition dip.
- UI: `ScenePanel` rebuilt — live thumbnails, copy/paste/import/export, drag-to-
  reorder, prev/next, sequence preview button, per-scene length/fps readout;
  `SceneSettings` gained `len` + `fade` fields; Timeline toolbar gained a scene
  chip with prev/next; File/Scenes menus + `scene.*` commands.
- Honest boundaries: "fade" is a dip-from-black (no cross-fade of two live
  scenes); exports use the document frame rate when a scene overrides fps.

### Part B — Professional stage / viewport — COMPLETE
- `store.ViewOpts` (persisted): pasteboard colour, snap tolerance in screen px,
  view quality (`full` / `outline`), global guide lock, ruler units, guides on/off.
- `Stage`: pasteboard colour, unit-aware ruler labels (px / in / cm / mm), snap
  tolerance driven by preferences, outline (wireframe) view via `forceOutline`,
  selection-fit (`fitSelectionView`) and `centerStage`, locked guides drawn dashed
  and click-to-unlock, per-guide `locked` flag honoured by move/remove/clear.
- New **View** panel (Panel2 → View): zoom %, fit stage / fit selection / centre,
  pasteboard + stage background, grid size/colour, snap px, units, quality,
  overlay toggles (rulers, grid, guides, snapping, camera frame, safe areas,
  skeleton), guide lock. Commands: `view.fitSelection` (Ctrl+2), `view.center`,
  `view.outlineView`, `view.guideLock`; View ▸ Stage settings… menu entry.
- Already present and unchanged: infinite scroll area around the stage, zoom
  (wheel/Ctrl), pan (space/hand/wheel), rulers, draggable guides, grid, snapping
  to grid/guides/objects, smart-guide lines, selection boxes + transform handles,
  rotation/pivot handles, camera frame, safe areas, HiDPI rendering.

### Part C — Drawing & vector tools — largely complete
- **Group / Ungroup** (`mod.group` Ctrl+G, `mod.ungroup` Ctrl+Shift+G): grouping
  wraps the selection in a graphic symbol instance (the document's real container),
  ungroup breaks it back into loose objects with world transforms applied.
- **Select similar** (`edit.selectSimilar`): matches kind + fill + stroke across
  visible unlocked objects.
- **Paste attributes** (`mod.pasteAttributes` Ctrl+Shift+V): copies fill, stroke,
  width, alpha, blend and the effect stack onto the selection.
- **`src/engine/paths.ts`**: `joinPaths` (nearest-endpoint join with flat seam),
  `splitPathAt`, `simplifyPath` (RDP + re-smoothing), `smoothHandles`,
  `straightenPath`, `optimizePath`, `spiralNodes`; wired to `mod.joinPaths`,
  `mod.splitPath`, `mod.simplifyPath`, `mod.smoothPath`, `mod.straightenPath`,
  `mod.optimizePath`, `mod.closePath` and `mod.spiral` (Insert menu).
- Oval tool gained arc/donut controls: `A0`/`A1` start-end angles plus quick
  Ellipse / Arc / Donut presets (inner radius already existed).
- Brush panel reports real input capability: with no pressure-capable device it
  states that strokes stay constant-width instead of faking pressure.
- Remaining: polygon-lasso tool button, dedicated pivot tool, bitmap selection
  tool, per-corner rectangle radii.

### Part D — Colour / fill / stroke — largely complete
- Colour picker now exposes **HSV** (H/S/V fields), **RGB**, **alpha**, a typed
  **HEX** field and the existing saturation/value pad + hue/alpha sliders.
- **Recent colours** (12, persisted) appear under the picker and are fed by
  `applyFill` / `applyStroke`.
- **Palette import/export**: `importSwatches` (validated hex list, merge or replace)
  and JSON export in the Swatches panel.
- Gradients stay fully editable on stage (centre/size handles, stops, angle);
  dash/cap/join/miter, fill and stroke independence already existed.
- Remaining: bitmap/pattern fills, gradient repeat modes, variable-width strokes,
  named colour sets.

### Part E — Text & typography — COMPLETE
- **Area text**: `TextObj.boxW` wraps words to a pixel width (`wrapText` in
  `engine/geometry.ts`, word-aware, breaks over-long words, keeps explicit
  newlines); Properties gained a Wrap field and `mod.textBox` command.
- **Text on path**: `TextObj.pathNodes / pathOffset / pathSided`. `mod.textOnPath`
  copies the selected path into the text's local space and removes the path object;
  `drawTextOnPath` places each glyph on the tangent (left or right side, start
  offset), and `mod.detachText` undoes it.
- Text break-apart, tracking, leading, alignment, underline/strike already existed.

## Phase 5b — Camera & visual systems (slices in this build)
- Camera state in doc + `RenderOpts.camera` transform + Camera panel + keyframeable
  via propkeys. Blend modes (12 canvas-supported) + filter stack (contrast,
  saturate, hue, sepia, grayscale, inner glow/shadow approximations).
- Remaining: genuine WebGL renderer, 3D, VR (External).

## Build 8 — the missing drawing tools + a real paint bucket
- Polygon Lasso (`Shift+L`), Pivot (`Shift+Y`) and Bitmap Selection (`Shift+B`) tools with
  overlay drawing, Enter/Esc handling and a bitmap-only marquee.
- `src/engine/fill.ts`: scanline flood fill with tolerance, dilation/erosion/morphological
  closing, marching-squares tracing → the bucket now bridges gaps and inserts a real filled
  path (undoable, exportable) instead of recolouring a whole object.
- Bucket options (tolerance / gap / grow) in Properties.
- Fixed two real shortcut collisions (Paste Attributes, Pivot) + a uniqueness test.
- Tests 61 → 65. Report: `docs/PHASE8.md`.

## Build 7 — tiling fills, gradient spread/focal, tapered and aligned strokes
- `PatternFill` (stripes/checker/dots/grid/zigzag/bitmap) across canvas, SVG (`<pattern>`) and
  the vector HTML5 runtime; Pattern editor in the Colour panel.
- `Gradient.spread` (repeat/reflect) via real ramp tiling on canvas + native `spreadMethod` in
  SVG; radial `fx/fy` focal point.
- `StrokeStyle.taper/minWidth` → `taperOutline()` real geometry in every renderer;
  `StrokeStyle.align` (inside/outside) via clipping.
- New Stroke Style section in Properties (cap/join/miter/dash/align/taper) — this UI was
  genuinely missing before.
- Tests 58 → 61. Report: `docs/PHASE7.md`.

## Audit — concept-by-concept status (`docs/CONCEPT_STATUS.md`)
- 88 verifiable items across the brief's 15 areas: **61 complete (69%)**, 11 partial,
  12 missing, 4 external (MP4, XFL/FLA/SWF, PSD/AI/EPS, 3D/360 VR).
- Removed the fake “WebGL 2D” document target; `Doc.target` is `html5 | video` and legacy
  `webgl` documents migrate to `html5` with a warning (test coverage included).

## Build 6 — rectangles, paragraphs, frame metadata, work area, onion skin
- Per-corner rect radii (`RectObj.rc`, `rectRadii()`, per-corner `rrect()`/`shapeToNodes`),
  TL/TR/BR/BL fields + Uniform reset in Properties.
- Paragraph engine: `TextObj.paraSpacing/indent/marginL/marginR/marginT/kern/dir`,
  paragraph-aware `measureText()` (`paraOf`), shared `textLayout()` used by the canvas
  renderer **and** the SVG / vector-HTML5 exporters (per-line `xs`/`ys`).
- Frame labels/comments/colour markers with timeline footer editors, menu + context-menu
  commands and undo; marker stripes and comment badges in the timeline.
- Real work area: draggable ruler strip, set-from-selection/clear, `playRange()` bounds
  playback and audio.
- Onion skin per-direction colours and opacity.
- Tests 51 → 57. Report: `docs/PHASE6.md`.

## Phase 6 — Symbols & media (slices in this build)
- `src/engine/trace.ts`: threshold + marching-squares Image Trace → path objects.
- Audio clip trim/fade/pan fields (playback honours fade/pan; split/merge UI next).
- Remaining: video import, PSD/AI, image sequences, library folders.

## Phase 7 — Scripting (this build)
- `src/engine/script.ts`: isolated `Function`-scope runner with frozen timeline API
  (play/stop/goto/setVar), frame scripts + object scripts, Test Movie execution.
  Honest boundary: sync JS cannot be hard-killed; documented in-app.

## Phase 8 — Publishing (slices in this build)
- Sprite-sheet export (atlas PNG + JSON metadata).
- Editable HTML5 export (doc JSON + vector runtime, re-runnable — distinct from
  the baked-JPEG player, both labelled honestly).
- Remaining: MP4 (WebCodecs/FFmpeg External), batch export, publish profiles.

## Phase 9 — Workspace (slices in this build)
- Preferences panel (autosave delay, snap tolerance, onion defaults, grid defaults).
- Accessibility panel (per-object name/label/description/hide-from-AT, tab order;
  included in editable HTML5 output).
- New workspaces: Character Rigging, Motion Graphics, Audio.

## Phase 10 — Testing
- `npm test` (node:test via tsx): migration, validation, IK/FK, easing, timeline
  (classic/propkeys/shape), geometry, trace, script sandbox, scene IO.
- `npm run build` + `tsc --noEmit` must stay green (1 pre-existing warning fixed).

## File-by-file change plan (this build)
| File | Change |
|---|---|
| `src/model/types.ts` | v2 types (additive, optional) |
| `src/model/migrate.ts` | NEW migrator/validator |
| `src/model/factory.ts` | v2 defaults, presets, helpers |
| `src/model/scenes.ts` | carry scene bg/fps/camera through sync |
| `src/engine/geometry.ts` | skewY/pivot in objMatrix |
| `src/engine/timeline.ts` | classic kind + propkey resolution |
| `src/engine/render.ts` | blend, filter stack, camera, stroke style |
| `src/engine/rig.ts` | NEW FK/IK/constraints/poses |
| `src/engine/trace.ts` | NEW image trace |
| `src/engine/script.ts` | NEW isolated script runner |
| `src/engine/audio.ts` | fade/pan on playback |
| `src/io/project.ts` | v2 IO, history, backup, scene IO |
| `src/io/exporters.ts` | spritesheet, editable HTML5, stroke-style SVG |
| `src/store.ts` | prefs, workspaces, camera/rig helpers |
| `src/actions.ts` | new ops (tween/preset/camera/rig/filter/blend/stroke/scene/trace/script/a11y/audio) |
| `src/commands.ts` | new commands + menu wiring |
| `src/ui/Panels2.tsx` | NEW Rig/Camera/Motion/FramePicker/Filters/Script/Prefs/A11y/Trace/PropKeys panels |
| `src/ui/Modals.tsx` | doc settings, export formats, validate/history modals |
| `src/ui/Properties.tsx` | classic tween, blend, filters, stroke, skewY/pivot, a11y, script |
| `src/ui/Timeline.tsx` | layer types, frame comment/marker |
| `src/ui/MenuBar.tsx` + `App.tsx` | tabs for new panels |
| `tests/*.test.ts` | NEW test suite |
| `package.json` | `test` script + `tsx` devDep |

---

## Implementation progress (build 2 — Phase 1 + slices of 3/5/6/7/9)

### Completed in this build
- **Document model v2** (`model/types.ts`, `model/migrate.ts`, `model/factory.ts`):
  versioned model, migration + validation + missing-asset scan, 17 presets, doc meta,
  camera, rig, motion presets, export profiles, work area.
- **Project system** (`io/project.ts`, `ui/Modals.tsx`, `commands.ts`):
  Save As, Save a copy, version history (browser-local, 20 snapshots), backup download,
  Validate Project modal (errors/warnings + missing assets), scene import/export.
- **Scenes**: per-scene background, fps, camera and transition, edited from the Scenes panel.
- **Stage**: camera frame overlay, safe-area guides, live skeleton overlay, high-DPI
  drawing unchanged, plus camera-aware Test Movie and exports.
- **Timeline / animation**: Classic Tween, tween options (rotate/turns/orient/ease),
  property keyframes (per-object, per-property tracks), Motion Editor with value graph,
  motion presets (apply / save / delete / import / export).
- **Rigging**: bone creation (root + child), FK, CCD IK with joint limits, object binding
  in bone space (non-destructive), pose capture/apply with interpolation.
- **Camera**: camera layer, keyed camX/camY/camZoom/camRot, sampled per frame and honoured
  by preview + PNG/GIF/WebM/sprite-sheet/HTML5 exports.
- **Filters & blend**: filter stack (blur, contrast, saturation, hue, sepia, grayscale,
  brightness, glow/shadow approximations) with reorder/disable/remove, 17 blend modes.
- **Scripts**: frame scripts, object scripts, named document scripts, syntax check,
  isolated runner with frozen API, "run current frame" from the panel.
- **Accessibility**: per-object label/description/decorative/tab-index, emitted as a
  screen-reader text alternative in the vector HTML5 output.
- **Image Trace**: binarize → marching squares (rewritten to produce single closed loops)
  → Douglas–Peucker simplify, preview + apply as real paths.
- **Publishing**: sprite-sheet ZIP (PNG atlas + TexturePacker-style JSON + grid manifest)
  and Vector HTML5 ZIP (index.html + animation.js display lists + runtime.js + assets/).
- **Preferences** (persisted, each setting wired), **workspaces** for rigging/motion/audio.
- **Tests**: `npm test` — 19 Node tests covering rig/IK, geometry, timeline, easing, trace,
  script runner, migration, validation, scenes, camera sampling, presets, publish runtime.

### Still open (next phases)
- Phase 2: **done** (booleans, merge drawing, stroke→fill, selection filters,
  brush taper/pressure, gradient handles, lasso touch/contain).
- Phase 3: full Graph Editor tangents, per-property easing curves, shape-hint editing.
- Phase 4: *done in build 4* (Asset Warp, lip-sync, weight painting).
- Phase 5: parts B–E above (stage parameters, group/ungroup & select-similar,
  palette import/export, bitmap/pattern fills, area text + text-on-path, genuine
  WebGL renderer, 3D transforms, bevel/gradient filters).
- Phase 6: video import, layered PSD import, audio clip split/join UI, library folders UI.
- Phase 7: runtime event system (mouse/keyboard/touch) in published output, components.
- Phase 8: MP4 via WebCodecs where available, batch export, publish profiles UI.
- Phase 9: docking/undocking panels, shortcut import/export UI polish.

---

## Final integration pass (no phase number — the last build)

The user asked for the remaining backlog to be integrated in one pass rather than in
further numbered phases. Full report: `docs/COMPLETION.md`. Result, measured against
`docs/CONCEPT_STATUS.md`: **82 Complete · 2 Partial · 0 Missing · 5 External of 89 (92%)**.

Shipped in this pass:

- **Colour** — named colour sets stored in the document (`Doc.colorSets`), chips in the
  Swatches panel, saved inside `.anistudio`.
- **Brush** — brush presets in preferences (size, taper, smoothing, spacing, mode) with
  save/apply/delete; brush spacing is now a real stroke option.
- **Library** — slash-path folders on symbols and media, folder filter chips, move/rename,
  a missing-asset banner, relink (image + audio), asset export, usage counts.
- **Audio** — clip editor in Properties: in/out points, fade in/out, pan, mute, trim-in,
  trim-out and split at the playhead (`splitClip` / `trimClip` are pure and tested).
- **Document** — pixel/display aspect ratio, applied by `renderFrameToCanvas` and the SVG
  exporter, with fields in Document Settings.
- **Text** — tab stops (`tabRuns`) honoured by the canvas renderer, SVG and the HTML5
  runtime, fixed box height (`boxH`) for vertical alignment, and `dir: "auto"` paragraph
  detection (browser UBA does the run ordering).
- **Import** — animated GIF frames via WebCodecs `ImageDecoder`, image sequences with
  numeric sort, and video sampled to frames inside a movie clip (no live video layer, and
  the UI says so).
- **Export** — saved export profiles, load/save/remove in the Export dialog and batch
  export with per-profile error capture.
- **Automation** — `runAutomation()` hosting the documented `ani` API over the command
  table, with a runner and a sample in the Script panel. JSFL-style, not `.jsfl`.
- **Workspace** — the secondary panel stack docks left or right of the stage, and named
  workspaces are saved to preferences with save/apply/delete.
- **Shortcuts** — live conflict scan plus JSON export/import of the binding table.
- **Nodes** — Alt+click inserts a real anchor (de Casteljau split); double-click converts
  smooth/corner.
- **Tests** — 83 `node:test` cases (18 new for aspect, anchors, tab stops, direction,
  clip split/trim and library folders).
