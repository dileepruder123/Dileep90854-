# Animation Studio — Feature Parity Matrix

> **Status update (build 2).** Rows marked “→ Phase N” below describe the *audited
> baseline*. Since that audit the following moved to **Complete** and are covered by
> `npm test`: document model v2 + migration/validation/missing-asset scan, Save As /
> Save a copy / version history / backup, scene bg-fps-camera-transition, Classic Tween,
> property keyframes + Motion Editor, motion presets, bone/FK/CCD-IK rigging with poses,
> camera layer + camera keyframes, filter stack + 17 blend modes, frame/object/document
> scripts (isolated runner), accessibility metadata, Image Trace, sprite-sheet export,
> Vector HTML5 publishing, preferences, rigging/motion/audio workspaces.
> See `docs/ROADMAP.md` → “Implementation progress (build 2)” for the full list and the
> remaining gaps (WebGL/3D, video import, PSD/AI import, MP4, panel docking).
>
> **Build 4:** Asset Warp meshes (vector, exported to SVG/published output), auto
> lip-sync (waveform → viseme keyframes), soft-skin weight painting.
>
> **Build 5:** scene list + sequence playback, stage view parameters (pasteboard,
> snap tolerance, units, quality, guide lock), fit-selection, outline view, grouping,
> path join/split/simplify/smooth/straighten/optimise/spiral, HSV/RGB/HEX colour
> picker with recent colours and palette import, oval arc/donut parameters,
> area text and text on a path.
>
> **Build 8:** polygon lasso, pivot and bitmap-selection tools; a real paint bucket
> (flood fill + gap closing traced back to vector paths); two shortcut collisions fixed.
> Report: `docs/PHASE8.md`.
>
> **Final integration pass (this one, no new phase number):** every Partial/Missing row in
> `docs/CONCEPT_STATUS.md` was closed except the two performance rows. Named colour sets,
> brush presets, library folders + relink + asset export, audio clip editor (in/out, fades,
> pan, trim/split), pixel/display aspect ratio, text tab stops + fixed box height + auto
> paragraph direction, animated-GIF and image-sequence import, video sampling to frames,
> export profiles with batch export, JSFL-style `ani` automation, panel docking with saved
> workspaces and shortcut conflict detection + import/export. Report: `docs/COMPLETION.md`.
>
> **Build 7:** pattern + bitmap tiling fills, gradient repeat/reflect spread and
> radial focal points, variable-width (tapered) strokes as real geometry, inside/outside stroke
> alignment, and the missing Stroke Style panel. Full report: `docs/PHASE7.md`.
>
> **Build 6:** per-corner rectangle radii (model → geometry → renders →
> Properties), a paragraph engine for text (paragraph spacing, first-line indent,
> box margins, kerning, RTL direction) shared by the canvas renderer **and** the SVG
> and vector-HTML5 exporters via `textLayout()`, frame comments/labels/colour markers
> with timeline editors, and a real work area (draggable ruler strip, set-from-selection,
> playback + audio bounded by `playRange()`), plus configurable onion-skin colours and
> opacity. Verified by `npm test` (57 tests). Full report: `docs/PHASE6.md`.

_Original audit follows._

Source audit of `src/` (9,034 LOC, React 19 + TS + Vite, Canvas 2D).
Status key: **Complete** = works end-to-end (saved, rendered, exported).
**Partial** = works but missing advertised sub-features. **UI-only** = control exists, no engine.
**Missing** = not present. **External** = needs a library/codec/service not in the repo.

## A. Document / project / scenes
| Feature | Status | Evidence |
|---|---|---|
| New / Open / Save (.anistudio JSON) | Complete | `io/project.ts`, `commands.ts` |
| Save As / Save a copy | Missing → **Phase 1** | only `saveProjectFile` exists |
| Import / Export project | Complete | `.anistudio` project + `.scene.json` scene files (self-contained: symbols + media metadata + asset bytes) |
| Recent projects | Complete | `getRecents()` + StartScreen |
| Autosave + recovery | Complete | `writeRecovery()` debounced in `App.tsx` |
| Version history / backup / restore | Missing → **Phase 1** | — |
| Project validation / migration | Missing → **Phase 1** | `parseProject` checks shape only |
| Missing-asset detection / relink | Missing → **Phase 1** | — |
| Native format v1 + migration path | Partial | `Doc.v: 1`, no migrator |
| .fla / XFL / SWF / ActionScript | External (correctly absent) | never faked; see About modal |
| Document settings (name/W/H/fps/bg) | Partial | `Modals.tsx DocSettings` — no units/resolution/transparent/orientation/playback/defaults |
| Presets (9) | Partial | `factory.ts PRESETS` — add ad/edu/presentation/social templates |
| Scenes: create/rename/duplicate/delete/reorder/switch | Complete | `store.ts` scene ops + `ScenePanel.tsx` |
| Scenes: copy/paste/import/export/preview | Complete | `store.copyScene/pasteScene/importSceneFromJSON/downloadSceneFile`, `io/sceneFile.ts`, thumbnails in `ScenePanel` |
| Scene-specific bg / fps / camera / length / transition | Complete | `Scene.bg/fps/camera/frames/transition/transitionDur`, `engine/scenes.ts` |
| Scene navigation that keeps editing context | Complete | `store.sceneCtx` (frame/layer/selection restored per scene), `activateScene` |
| Scene playback / sequence preview (fade transitions) | Complete | `store.playSequence`, `showSceneForPlayback`, App playback clock, fade overlay in `Stage` |

## B. Stage / rendering
| Feature | Status | Evidence |
|---|---|---|
| Zoom / pan / hand / fit / 100% | Complete | `Stage.tsx`, `actions.fitView/setZoom` |
| Rulers / guides (drag) / grid / snap (grid+guides+objects) / smart snap lines | Complete | `Stage.tsx` snap engine |
| Selection bbox + scale/rotate handles, node editing, motion-path editing | Complete | `Stage.tsx` drag modes |
| Fit selection / center stage / guide lock / snap-to-pixels toggle | Missing → **Phase 2** | — |
| Safe areas / camera viewport / outline & wireframe view | Missing → **Phase 5** | outline exists per-layer only |
| Vector/raster/text/bitmap/symbol/nested/mask/gradient/motion-path/onion render | Complete | `engine/render.ts` |
| Filters (blur, drop-shadow, glow, tint, brightness) | Partial | `filterString()` — no contrast/saturate/hue stack, no inner/bevel |
| Blend modes | Missing → **Phase 5** | no `globalCompositeOperation` use |
| WebGL target | UI-only (label) | `Doc.target: "webgl"` reuses Canvas — **must not be advertised as WebGL** |
| Offscreen pool / caching | Partial | canvas pool in `render.ts`; no layer cache / workers |

## C. Drawing / tools
| Feature | Status | Evidence |
|---|---|---|
| Select / subselect / transform / lasso / pen / pencil / brush / line / rect / oval / star / text / bucket / ink / eyedropper / eraser / hand / zoom | Complete | `Toolbar.tsx`, `Stage.tsx` |
| Polygon lasso (touch or Alt=contain) / gradient transform handles / object selection | Complete | `Stage.tsx` lasso + grad drag, `Panels.tsx` gradient transform fields |
| Invert / by-type / select-in-layer selection | Complete | `actions.invertSelection/selectByKind/selectAllOnActiveLayer/selectInPoly` |
| Select-similar / group / ungroup / paste-attributes | Complete | `actions.selectSimilar/groupSelection/ungroupSelection/pasteAttributes` |
| Rounded-rect corner radius, oval arc/inner, star sides/depth | Complete | `RectObj.r`, `OvalObj.a0/a1/inner`, `StarObj` |
| Polyline / polygon / spiral / arc / donut as tools | Partial | only via star/oval params; no dedicated tools |
| Object Drawing vs Merge Drawing | Complete | `doc.meta.mergeDrawing` toggle (Modify ▸ Merge Drawing Mode); drawn/brush shapes union with what they touch via `engine/boolean.ts` |
| Boolean ops: union / subtract / intersect / exclude (pen tool shapes, context menu, Modify menu) | Complete | `engine/boolean.ts` (polygon booleans, no dependency), `actions.combineShapes` |
| Convert lines to fills / expand / contract fill | Complete | `actions.strokeToFill`, `actions.expandFillSelection` |
| Brush: size / classic-fluid / taper / pressure / width smoothing | Complete | `ToolOpts.brushSize/brushMode/brushTaper/brushPressure/brushSmoothing`, `Stage.brushOutline` |
| Brush angle / texture / brush presets | Missing → later phase | single round brush only |
| Path simplify / smooth | Partial | `geometry.simplify/smoothNodes` exist but no UI action |
| Color: HSV pad + RGBA + hex + alpha + swatches + gradient editor | Complete | `Panels.tsx` |
| Bitmap/pattern fill, stroke dash/cap/join/miter/variable-width | Missing → **Phase 2** | stroke is color+width only |
| Bucket gap-closing / ink-bottle style | Partial | bucket/ink exist, no gap modes |

## D. Text
| Feature | Status | Evidence |
|---|---|---|
| Static/dynamic/input text, font/size/bold/italic/color/align/letter-spacing/line-height | Complete | `TextObj`, `Properties.tsx` |
| Underline/strikethrough, vertical align, kerning, paragraph spacing/indent/margins, area text, text-on-path | Complete (build 6) | `TextObj` paragraph fields, `textLayout()` |
| Dynamic/input advanced (instance name, max chars, password, border) | Partial | `ttype` only |
| Font management / embedding / text-to-vector | Missing | `breakApart` covers symbol instances, not text |

## E. Timeline / layers / animation
| Feature | Status | Evidence |
|---|---|---|
| Layers, keyframes, insert/clear/copy/cut/paste frames, labels, frame actions (stop/play/goto) | Complete | `engine/timeline.ts`, `Timeline.tsx` |
| Frame comments / markers / work-area | Missing → later phase | — |
| Reverse frames / convert tween to frame-by-frame | Complete | `actions.reverseFrames`, `actions.convertTweenToFrames` (Timeline menu + right-click) |
| Onion skin (before/after/outline) | Complete | `renderOnion` |
| Layer types: normal/guide/mask/masked/audio | Complete | `LayerType` |
| Layer types: folder/camera/script/pose/reference, opacity, blend, parent-child | Missing → **Phase 5** | — |
| Motion Tween (pos/scale/rot/skew/alpha/color/fx, ease, bezier editor, rotate cw/ccw×turns, motion path + orient) | Complete | `lerpObj`, `BezierEditor` |
| Classic Tween as distinct kind | Missing → **Phase 3** | motion tween covers the math; add explicit kind |
| Shape Tween with hints | Complete | `alignShapeNodes` (hint pairs, arc-length resampling for differing counts), `Tween.hints` + Shape hints panel |
| Property keyframes (per-property) with tangents + per-segment bezier | Complete | `PropKey.outTan/inTan/bez`, `samplePropTrack`, `advanced.setPropKey/movePropKey/setPropTangent/setPropSegmentEase` |
| Motion Editor / graph editor (per-property curves, draggable keys & tangents, scrub, linear/smooth, segment easing presets) | Complete | `ProPanels.GraphEditor`, `MotionPanel` track rows |
| Motion presets | Complete | `advanced.save/apply/import/exportMotionPresets` |
| Frame Picker | Complete | `ProPanels.FramePickerPanel` |

## F. Rigging / camera / 3D
| Feature | Status | Evidence |
|---|---|---|
| Bone tool, FK/IK, constraints, poses | Complete | `engine/rig.ts` (`solveFK`/`solveCCD`/`solveTwoBone`), `RigPanel` |
| Asset Warp / Puppet Warp | Complete | `engine/warp.ts`, stage mesh editing (`Stage` warp drags), `WarpPanel`, `mod.addWarp` |
| Auto lip-sync | Complete | `engine/lipsync.ts` (RMS + zero-crossing → 10 visemes), `LipSyncPanel`, `mod.lipAnalyse`/`mod.lipGenerate` |
| Soft skin / weight painting | Complete | `engine/skin.ts` (envelope weights, smoothing, painter), `RigPanel` soft-skin section |
| Camera tool / layer / keyframes | Missing → **Phase 5** | — |
| 3D transforms / 360° VR | External | needs WebGL framework; not faked |

## G. Symbols / library / effects
| Feature | Status | Evidence |
|---|---|---|
| Graphic/MovieClip/Button, convert/edit-in-place/nested/duplicate/rename/swap/type-change, instance loop/first/onClick | Complete | `actions.ts` symbol ops, `render.ts symbolFrame` |
| Library search/preview/usage-count/rename/delete | Complete | `Library.tsx` |
| Library folders / dependencies / relink / asset-library export | Missing → **Phase 6** | — |
| Filter stack (reorder/disable/duplicate) | Missing → **Phase 5** | single implicit filter set per object |
| Blend modes | Missing → **Phase 5** | — |

## H. Audio / video / scripting / import / export
| Feature | Status | Evidence |
|---|---|---|
| Audio import (browser-decodable), waveform, clips (start/sync/loop/volume), playback, WebM mux | Complete | `assets.ts`, `audio.ts`, `Timeline Waveform` |
| Audio trim/split/fade/pan/mute/solo/envelope | Missing → **Phase 6** | — |
| Video import/editing | Missing | no `<video>` pipeline |
| JS scripting (editor/events/isolated runtime) | Missing → **Phase 7** | only predefined `onClick` + frame actions |
| ActionScript / JSFL / SWF | External (correctly absent) | — |
| Import PNG/JPG/GIF/BMP/WebP/SVG + audio, drag-drop, paste | Complete | `commands.importFile`, `App.tsx` drop handler |
| PSD/AI/EPS, image sequences, animated-GIF frames | Missing → **Phase 6** | GIF import takes first frame only |
| Image Trace (bitmap→vector) | Missing → **Phase 6** | — |
| Export PNG/JPG/SVG/GIF/WebM/PNG+SVG sequences/baked HTML5 player | Complete | `io/exporters.ts` (HTML5 is honestly labelled baked) |
| Sprite sheet / atlas, editable HTML5, MP4, batch, profiles | Missing → **Phase 8** | MP4 needs WebCodecs/FFmpeg — **External**, WebM fallback stays |

## I. Workspace / UX
| Feature | Status | Evidence |
|---|---|---|
| Workspaces (Essentials/Animator/Designer/Classic/Stage Only), resizable panels, persisted layout | Complete | `store.WORKSPACES`, `App.tsx` resizers |
| Custom shortcuts (rebind + persist) | Complete | `commands.ts`, Shortcuts modal |
| Shortcut search/conflict/import/export | Partial | modal lists commands; no conflict detection |
| Preferences panel | Missing → **Phase 9** | — |
| Accessibility panel | Missing → **Phase 9** | — |
| Tests | Missing → **Phase 10** | no test runner in `package.json` |

## What this build (Phase 1 + high-value slices) adds
Project v2 + migration/validation/missing-assets, Save As/Copy, scene import/export,
expanded doc settings + presets, Classic Tween, property keyframes, motion presets,
Frame Picker, blend modes, filter stack, stroke styles, camera, bone/IK rig,
Image Trace, JS scripting (isolated), sprite-sheet + editable HTML5 export,
Preferences + Accessibility panels, new workspaces, and a node:test suite.
WebGL, 3D/VR, SWF/ActionScript, MP4, PSD/AI stay **External** and are labelled as
such in-app — never faked. Polygon booleans are implemented in-repo
(`src/engine/boolean.ts`) and drive combine, merge drawing and stroke/fill expansion.
| Path editing: join / split / simplify / smooth / straighten / optimise | Complete | `engine/paths.ts`, `mod.joinPaths`...`mod.optimizePath` |
| Arc / donut / spiral shapes | Complete | Oval tool `A0`/`A1` + inner radius, `mod.spiral` |
| Area (wrapping) text | Complete | `TextObj.boxW`, `wrapText`, Properties Wrap field |
| Text on path | Complete | `TextObj.pathNodes`, `drawTextOnPath`, `mod.textOnPath` |
| Colour: HSV / RGB / alpha / HEX / recent / palettes | Complete | `ColorPicker`, `recentColors`, `importSwatches` |
| Stage view params (pasteboard, snap px, units, quality, guide lock) | Complete | `ViewOpts`, `ViewPanel`, `Stage` |
| Bitmap/pattern fills, variable-width strokes, polygon-lasso & pivot tools | Missing -> later phase | honest gap |
