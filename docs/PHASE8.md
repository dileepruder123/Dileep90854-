# Phase 8 — drawing tools that were missing: polygon lasso, pivot, bitmap selection, real paint bucket

_Report for the eighth implementation phase of the "Complete Animation Studio —
professional feature parity" brief. Continues `docs/CONCEPT_STATUS.md` and `docs/PHASE7.md`._

## Completed in this phase

| Feature | What actually works |
|---|---|
| Polygon lasso tool (`Shift+L`) | Click adds a corner; clicking the first point again, double-clicking or pressing **Enter** closes the loop and selects through `A.selectInPoly` (Alt = only fully enclosed objects, Shift = add to selection). **Esc** discards the loop. The in-progress polygon is drawn on the overlay with vertex markers and a rubber-band edge to the pointer. |
| Pivot tool (`Shift+Y`) | Click sets the transform pivot of the selection at that stage point. `A.setPivotAt()` inverts the object matrix so the pivot lands exactly under the pointer, then writes `pivotX/pivotY` — the same fields the numeric Properties inputs and the rotate/scale handles use, so the two stay in sync. |
| Bitmap Selection tool (`Shift+B`) | Clicking a bitmap selects it; dragging marquees **bitmaps only**, ignoring vector art and symbols. Implemented as a filtered marquee (`only: "bitmap"`), so it reuses the existing hit-testing and AABB code. |
| Real paint bucket with gap closing | This replaces the old "click an object to recolour it" behaviour. `A.bucketFillAt()` renders the current frame transparent, flood-fills from the pointer with a colour tolerance, bridges gaps by thickening the surrounding artwork (morphological closing), optionally grows the result, then traces the region with marching squares + Douglas–Peucker into a **real filled path object** (undoable, editable, exported like any other shape). Leaks and empty clicks are reported instead of silently filling the whole stage. The old object-recolour behaviour is kept as the fallback when nothing is enclosed. |
| Bucket options | Properties exposes **Tol** (colour tolerance 0–255), **Gap** (0–12 px of gap to bridge) and **Grow** (0–12 px expansion), persisted in the tool options. |
| Shortcut hygiene | Two commands were silently bound to the same key (`Ctrl+Shift+V` for Paste in Place and Paste Attributes) and the new Pivot tool collided with Pencil on `Y`. Both conflicts are fixed (Paste Attributes → `Ctrl+Alt+Shift+V`, Pivot → `Shift+Y`) and a test now asserts shortcut uniqueness across the whole command table. |

## Files touched

- **new** `src/engine/fill.ts` — `floodMask` (scanline flood fill with tolerance, transparent-aware), `dilate`, `erode`, `morphClose`, `thickenObstacles`, `maskToRings`, `simplifyClosed`, `bucketRings` (full pipeline + leak detection), `maskStats`.
- `src/actions.ts` — `bucketFillAt()`, `setPivotAt()`.
- `src/store.ts` — `ToolId` gains `polylasso | pivot | bitmapselect`; `ToolOpts` gains `bucketTolerance / bucketGap / bucketExpand`.
- `src/commands.ts` — three `tool.*` commands with real shortcuts; fixed the duplicate `Ctrl+Shift+V` binding.
- `src/ui/Toolbar.tsx` — Polygon Lasso, Pivot and Bitmap Selection buttons in the selection group.
- `src/ui/Stage.tsx` — pointer handling for the three tools, polygon overlay drawing, Enter/Escape handling, bitmap-only marquee, bucket wired to the flood fill with fallback, updated tool hints.
- `src/ui/Properties.tsx` — bucket tolerance/gap/grow fields and explainers for the three new tools.

## Model changes

- No document model change: bucket output is an ordinary `PathObj` with the current `Fill`
  (including the new pattern fills), so it saves, tweens, exports and undoes like any shape.
- Editor state only: new `ToolId` values and three bucket tool options.

## Tests

`npm test` → **65/65** (was 61). New cases:

1. `bucket: flood fill stays inside a closed wall` — 289 px interior filled, nothing outside, no edge contact.
2. `bucket: gap closing bridges a 2px hole that would otherwise leak` — without closing the fill escapes (>1200 px, `leaked: true`); with `gap: 2` the wall seals (`leaked: false`) and the interior is still filled.
3. `bucket: morphology grows, shrinks and closes cleanly` — dilate/erode round-trip on a solid block, a 1 px slit closed by `morphClose`, and one traced ring spanning the block.
4. `tools: polygon lasso, pivot and bitmap selection are registered commands` — commands exist and **all 92 shortcuts are unique**.

`tsc --noEmit` → 0. `npm run build` → 0, `dist/index.html` 703.14 kB (gzip 217.31 kB).
Dev-server smoke test: `/`, `src/engine/fill.ts`, `src/ui/Stage.tsx`, `src/ui/Properties.tsx`, `src/actions.ts` all 200.

## Limitations (stated, not hidden)

- The bucket works on the rendered frame at 1× stage resolution: very small enclosed areas (< ~2 px) are below that resolution and are reported as "nothing enclosed".
- Gap closing thickens *all* artwork by the gap radius before filling, so raising Gap also shrinks the filled area slightly near thin lines — that is the same trade-off Animate's gap-closing has.
- The traced result is polygonal (marching squares + simplification), not a perfect curve fit; Simplify is fixed at 1.2 px for now.
- Pivot placement does not yet have an on-stage pivot handle you can drag afterwards; you click again with the tool.

## Still pending (from the audit)

Brush presets library, named colour sets, library folders + relink-missing-assets dialog,
animated-GIF frames and image-sequence import, audio clip editor (trim/fades/pan/envelope),
video import, JSFL-style automation, export profiles + batch export, shortcut **conflict UI**
(uniqueness is enforced in tests and the table is now clean, but the Shortcuts modal still
does not flag a conflict while you type), panel docking + custom workspaces, text tabs / box
height / bidi run ordering, pixel/display aspect ratio, offscreen/worker render caching.
External by nature: MP4/H.264, XFL/FLA/SWF, PSD/AI/EPS, 3D/360 VR.
