# Phase 6 — rectangles, paragraphs, frame metadata, work area, onion skin

_Report for the sixth implementation phase of the "Complete Animation Studio —
professional feature parity" brief. Continues `docs/PARITY_AUDIT.md` (Phase 6 row)
and `docs/FEATURE_MATRIX.md` (build 6 note)._

## Completed in this phase

| Feature | What actually works |
|---|---|
| Per-corner rectangle radii | `RectObj.rc = [tl, tr, br, bl]`. `rectRadii()` resolves `rc` (falling back to the uniform `r`) and clamps every corner to half the shorter side. `rrect()` — the single rounded-rect builder used by both the canvas fill/stroke path and `shapeToNodes` — now takes four radii, so each corner is its own bezier arc (k = 0.5523). Break-apart / node editing on a rect therefore yields 8 anchors with per-corner handles. UI: `Rectangle Options` shows **TL / TR / BR / BL** numeric fields plus a **Uniform** button that drops `rc` and returns to the single `R` value. |
| Paragraph engine for text | `TextObj` gains `paraSpacing`, `indent`, `marginL`, `marginR`, `marginT`, `kern`, `dir`. `measureText()` splits on newlines, applies the first-line indent to **each** paragraph, wraps inside the box width minus the side margins, folds kerning into the measured width, and returns `paraOf` so callers know which line starts a paragraph. Measured height includes paragraph spacing and the top margin. |
| Shared text layout | `textLayout(o)` returns per-line `xs`/`ys` (alignment, vertical alignment, margins, indent, paragraph spacing) plus the block size. The canvas renderer, the SVG exporter, the vector-HTML5 exporter (`VecPrim.t.xs/ys`) and the published runtime all use it, so exported text and on-stage text agree line for line. `ctx.direction` is set from `dir` and reset afterwards. |
| Frame labels, comments, markers | `Keyframe.comment` / `Keyframe.marker` were modelled but unreachable; they are now edited from the timeline footer (label + comment inputs, five marker swatches, gesture-scoped undo) and from the frame context menu / Timeline menu (`Frame Label…`, `Frame Comment…`, `Cycle Frame Marker Colour`). Marked frames draw a colour stripe; commented frames show a `c` badge; tooltips list label, comment and marker. New action: `A.setFrameMeta({label?, comment?, marker?})`. |
| Work area | `doc.workArea` is now visible and usable: an amber strip in the timeline ruler with drag-to-move and edge handles to resize, `Set Work Area from Selection` / `Clear Work Area` commands, and a `playRange(workArea, inSymbol, len)` helper that bounds main-timeline playback (symbols keep their own length) and restarts audio at the range start on loop. |
| Onion skin colours + opacity | `onion.colorBefore`, `onion.colorAfter`, `onion.opacity` drive `renderOnion`; the timeline toolbar exposes both colour pickers and an opacity field. Per-direction fading and outline mode are unchanged. |

## Partial / deliberately not in this phase

- **Tabs and bidi reordering.** `dir: "rtl"` orders each line through `ctx.direction`
  and the exporters; there are no tab stops and no run-level bidi segmentation.
- **Polygon lasso and the pivot tool** were listed for Phase 6 in the audit. The freehand
  lasso already selects with touch/contain modes, and pivot is editable numerically in
  Properties, but neither has its own tool — deferred to Phase 7 together with the
  bitmap-selection tool, so nothing ships as a decorative button.
- **Typography in exported SVG** still uses the browser's own text shaping (no glyph
  outlines unless the text is broken apart), which stays documented as a limitation.

## Files touched

- `src/model/types.ts` — `RectObj.rc`, `TextObj.paraSpacing/indent/marginL/marginR/marginT/kern/dir`.
- `src/engine/geometry.ts` — `rectRadii()`, per-corner `rrect()`, `rectRadii` in `buildPath` and `shapeToNodes`, paragraph-aware `measureText()` (returns `paraOf`), new `textLayout()`.
- `src/engine/render.ts` — text branch draws through `textLayout()` (margins, indent, paragraph spacing, direction); `renderOnion()` takes per-direction colours and a base opacity.
- `src/engine/timeline.ts` — `playRange()`.
- `src/store.ts` — `onion` state type/defaults (`colorBefore`, `colorAfter`, `opacity`).
- `src/App.tsx` — playback clock uses `playRange()` and restarts audio inside the work area.
- `src/actions.ts` — `setFrameMeta()`.
- `src/advanced.ts` — `clearWorkArea()`.
- `src/commands.ts` — `tl.frameLabel`, `tl.frameComment`, `tl.frameMarker`, `tl.workArea`, `tl.clearWorkArea` + `currentFrameKey()` helper.
- `src/ui/MenuBar.tsx` — Timeline menu entries for the above.
- `src/ui/Properties.tsx` — TL/TR/BR/BL corner radii + Uniform, and paragraph fields (`K`, `¶`, `In`, direction, `Ml/Mr/Mt`).
- `src/ui/Timeline.tsx` — work-area strip and drag, frame label/comment/marker editors, marker stripe/comment badge, onion colour and opacity controls.
- `src/io/exporters.ts`, `src/io/runtime.ts` — per-line text placement (`xs`/`ys`) in SVG and vector HTML5 output.

## Model changes

- `RectObj.rc?: [number, number, number, number]` — optional, so old documents load with
  the uniform `r` and migrate transparently (no `.anistudio` version bump needed).
- `TextObj` gains seven optional paragraph properties; all default to the previous
  behaviour (`0` spacing/indent/margins/kerning, `ltr`).
- `measureText()` keeps its `{w,h,lines}` shape and adds `paraOf`; existing callers are
  unaffected.
- `Doc.workArea` was already in the schema (v2) — this phase gives it UI and playback
  semantics rather than adding fields.
- `onion` is editor state (persisted with preferences), not document data.

## Dependencies

None added. No new packages, no codec/format claims: MP4, WebGL, 3D and PSD/AI remain
labelled External in the audit.

## Tests

`npm test` → **57/57** (was 51). New coverage in `tests/engine.test.ts`:

1. `rect radii: uniform fallback, per-corner override and clamping` — `rc` precedence, negative and oversized radii clamped to half the shorter side.
2. `rect radii: each corner shapes only its own quadrant` — 8 anchors, top-left anchor moved by the top-left radius only, bottom-right kept as a sharp corner with two coincident anchors, handles bounded by their own radius.
3. `text: paragraph spacing and indent are measured, not just stored` — `paraOf` mapping and a 2 × 10 px height increase for three paragraphs.
4. `text: first-line indent shrinks the wrap width and margins pad the box` — indented first line is narrower, margins keep the box width, kerning adds per glyph.
5. `text layout: one placement per line shared by canvas and exporters` — indent on first lines only, paragraph gap = line height + spacing, centred text ignores side margins.
6. `work area: playback range is bounded, clamped and ignored inside symbols` — `playRange()` for no work area, reversed ranges, negative/fractional ends and symbol timelines.

`tsc --noEmit` → 0. `npm run build` → 0, `dist/index.html` 678.76 kB (gzip 210.15 kB).
Dev-server smoke test: `/`, `src/ui/Timeline.tsx`, `src/ui/Properties.tsx`,
`src/engine/geometry.ts` all 200.

## Limitations

- Gradient/existing text without `boxW` ignores side margins by design (point text is
  free-floating; margins only apply inside an area text box).
- The work area applies to the main timeline only; inside symbol editing the symbol's own
  length wins (documented in `playRange`).
- Frame markers are a colour tag, not a navigable marker list (the timeline ruler does not
  yet list markers by name).
- Per-corner radii are not editable as on-stage handles — numeric fields and Uniform only.

## Commands and shortcuts

| Command id | Menu/label | Where |
|---|---|---|
| `tl.frameLabel` | Frame Label… | Timeline menu, frame context menu |
| `tl.frameComment` | Frame Comment… | Timeline menu, frame context menu |
| `tl.frameMarker` | Cycle Frame Marker Colour | Timeline menu |
| `tl.workArea` | Set Work Area from Selection | Timeline menu, frame context menu |
| `tl.clearWorkArea` | Clear Work Area | Timeline menu, frame context menu |

No new keyboard shortcuts were bound (every listed command is reachable from menus and
remains rebindable in the Shortcuts editor).

## Next phase

**Phase 7** — fills and media fidelity: bitmap and pattern fills with a real pattern
tiling model, gradient repeat/focal point, variable-width strokes and stroke alignment,
brush preset library (spacing/texture/angle-roundness, saved and imported), library
folders, animated-GIF and image-sequence import, relink-missing-assets dialog, polygon
lasso + pivot + bitmap-selection tools.
