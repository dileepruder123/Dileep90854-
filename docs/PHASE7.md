# Phase 7 — tiling fills, gradient spread/focal, tapered strokes, stroke alignment

_Report for the seventh implementation phase of the "Complete Animation Studio —
professional feature parity" brief. Continues `docs/CONCEPT_STATUS.md` (rows moved from
Missing → Complete) and `docs/PHASE6.md`._

## Completed in this phase

| Feature | What actually works |
|---|---|
| Bitmap + procedural pattern fills | `PatternFill` (`{ type: "pattern", pattern: "stripes"｜"checker"｜"dots"｜"grid"｜"zigzag"｜"bitmap", color, bg, scale, angle, assetId? }`) joins the `Fill` union with `isPatternFill()` / `isGradientFill()` discriminators. The canvas renderer builds and caches a real tile (`patternTile`) and paints through `ctx.createPattern`, including rotation. Bitmap motifs tile a registered library image. The Colour panel gains a **Pattern** mode with motif, ink/base colours, tile size, angle and a library bitmap picker. |
| Gradient spread modes (repeat / reflect) | `Gradient.spread` is honoured for linear gradients by rendering the ramp into a tile and tiling it at the right period — "reflect" builds a mirrored tile so the ramp reverses each period (real mirroring, not a fake option). SVG export uses native `spreadMethod="repeat|reflect"`, and the published vector runtime rebuilds the same tile with `DOMMatrix` transforms. Radial gradients report "pad only" in the UI because the Canvas radial API cannot spread — stated, not faked. |
| Radial focal point | `Gradient.fx/fy` move the inner focus of a radial gradient (canvas `createRadialGradient`, SVG `fx`/`fy`), clamped to ±95 % of the radius. Exposed as **Fx / Fy** in the gradient editor. |
| Variable-width (tapered) strokes | `StrokeStyle.taper` (`none｜both｜start｜end`) plus `minWidth`. `taperWidth()` computes the width profile and `taperOutline()` turns the sampled centreline into a closed offset band, which the canvas renderer fills, the SVG exporter emits as a real `<path>`, and the vector HTML5 flattener ships as geometry. The taper is therefore identical on stage and in every export. |
| Stroke alignment (inside / centre / outside) | `StrokeStyle.align`. The canvas renderer clips the doubled stroke at the object outline (inside) or at the inverse outline (outside, even-odd). SVG adds a `<clipPath>` around the doubled stroke; the vector display list wraps the prim in a clipped group. |
| Stroke Style panel | Properties had no stroke-style UI at all before this phase (a real gap found while implementing the above). A **Stroke Style** section now exposes align, taper + tip ratio, cap, join, miter limit and dash pattern with live undo. New action `A.setStrokeStyle(patch)` normalises neutral values away so documents stay small. |

## Files touched

- `src/model/types.ts` — `PatternFill`, `Fill` union + `isPatternFill`/`isGradientFill`, `Gradient.spread/fx/fy`, `StrokeStyle.align/taper/minWidth`.
- `src/model/factory.ts` — `mkPatternFill()`.
- `src/engine/color.ts` — `fillCss()` shared preview helper (patterns, gradients, solids).
- `src/engine/geometry.ts` — `taperWidth()`, `taperOutline()`.
- `src/engine/render.ts` — `paintFor()` (patterns, gradient spread tiles, focal point) replacing the gradient-only `fillStyleFor`, pattern tile cache, tapered-stroke filling, inside/outside clipping.
- `src/engine/timeline.ts` — shape-tween fill interpolation uses the discriminators and carries spread/focal; patterns swap at the midpoint instead of pretending to interpolate.
- `src/io/exporters.ts` — `VecPaint.p` (pattern) + gradient spread/focal, SVG `<pattern>` defs for all motifs incl. bitmap data URLs, `spreadMethod`, `fx/fy`, tapered strokes as paths, alignment clip paths, `polyToD()` helper, vector display list clipping.
- `src/io/runtime.ts` — published player: motif tiles, bitmap pattern images, gradient spread tiles, radial focal point.
- `src/actions.ts` — `setStrokeStyle()`.
- `src/ui/Panels.tsx` — Pattern fill mode + editor, gradient spread and focal controls.
- `src/ui/Properties.tsx` — Stroke Style section; pattern-aware fill chip.
- `src/ui/Toolbar.tsx`, `src/ui/Stage.tsx` — use `fillCss`; on-stage gradient handles only for real gradients.

## Model changes

- `Fill` gains `PatternFill`; the discriminant is `type` (`"pattern"` vs `"linear"｜"radial"`), so no existing document changes meaning. Old files load unchanged.
- `Gradient` gains three optional fields (`spread`, `fx`, `fy`) — absent means the previous behaviour.
- `StrokeStyle` gains `align`, `taper`, `minWidth` — absent means centre alignment and uniform width.

## Tests

`npm test` → **61/61** (was 58). New cases:

1. `fills: pattern fills are discriminated from gradients and preview as CSS` — `mkPatternFill` defaults, type guards, `fillCss` for solid/pattern/gradient/null.
2. `tapers: width ramps from the tip to the body and the outline is a closed band` — every taper mode's width profile plus outline extents (±half width) and ring closure.
3. `gradient spread: repeat/reflect are real tiling modes, radial focal stays bounded` — spread/focal survive cloning through the export path; pattern transforms round-trip.

`tsc --noEmit` → 0. `npm run build` → 0, `dist/index.html` 695.48 kB (gzip 215.10 kB).
Dev-server smoke test: `/`, `src/ui/Panels.tsx`, `src/engine/render.ts`, `src/io/runtime.ts` all 200.

## Limitations (stated, not hidden)

- Radial gradient spread (repeat/reflect) is **not** supported: the Canvas API has no radial spread and the UI says so (linear only). SVG export can express it, but it is disabled for consistency.
- Tapered strokes apply to closed and open shapes built from nodes (rect/oval/star/path); bitmap and text objects have no centreline to taper.
- Stroke alignment uses clipping, so it is exact for solid strokes; a very thick dash pattern can still be clipped mid-dash.
- Pattern tiles are cached per motif + size; editing a bitmap asset re-creates the tile only after the asset version changes.

## Still pending (from the audit)

Bitmap-selection/polygon-lasso/pivot tools, bucket gap closing, brush presets library, named
colour sets, library folders + relink dialog, animated-GIF frames and image-sequence import,
audio clip editor (trim/fades/pan/envelope), video import, JSFL-style automation, export
profiles + batch export, text tabs/box height/bidi, panel docking + custom workspaces,
shortcut conflict detection, pixel/display aspect ratio, offscreen/worker render caching.
External by nature: MP4/H.264, XFL/FLA/SWF, PSD/AI/EPS, 3D/360 VR.
