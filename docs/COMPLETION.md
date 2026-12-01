# Final integration pass — completion report

_No phase number: this is the last build, and it closes the remaining backlog in
`docs/CONCEPT_STATUS.md` instead of opening new phases._

## Result

| Verdict | Before this pass | After |
|---|---|---|
| Complete | 65 | **82** |
| Partial | 10 | **2** (both performance rows) |
| Missing | 9 | **0** |
| External | 4 | **5** (MP4 is now its own honest row) |
| Total audited | 88 | **89 (92 % complete)** |

Verification at commit time: `tsc --noEmit` 0 errors · `npm test` **83/83** ·
`npm run build` single-file `dist/index.html` 738.88 kB (gzip 228.13 kB) · dev server 200 on
`/`, `/src/completion.ts`, `/src/ui/Library.tsx`, `/src/App.tsx`, `/src/engine/geometry.ts`.

## What was added, by concept

### 1 Foundation — relink, aspect ratio
- `MediaItem.missing` is set by `io/project.ts` when a project's media bytes are absent or
  fail to decode, so a broken asset is known immediately after open.
- `relinkAsset(id, file)` registers new bytes for an image **or** a sound and clears the
  flag. The Library shows an amber banner, a per-row badge and a relink button, plus
  "Replace File…" and "Export Asset…" in the row context menu.
- `model/aspect.ts`: `pixelAspect`, `displayAspect`, `aspectScale`, `frameSize`.
  `renderFrameToCanvas` stretches the frame vertically by the aspect factor, so PNG, JPEG,
  sequence, GIF, WebM, sprite sheet and HTML5 exports all honour it; the SVG exporter widens
  its viewBox and wraps the body in a scale group. Document Settings exposes both numbers and
  states that the editing stage keeps design-resolution square pixels.

### 4 Vector & paint — anchors, presets
- `insertAnchorAt()` (engine/paths) splits a segment with de Casteljau, so an inserted anchor
  does not change the outline. Bound to **Alt+click on a segment** with the Subselect tool;
  the tool hint says so. Double-click already converted smooth ↔ corner.
- Brush presets: `Prefs.brushPresets` (id, name, size, taper, smoothing, **spacing**, mode),
  three seeded defaults, save/apply/delete list in Properties for the Brush tool.
  `toolOpts.brushSpacing` is now a real stroke option.

### 5 Colour — named colour sets
- `Doc.colorSets` (`ColorSet[]`) saved inside `.anistudio`. The Swatches panel lists each set
  with its chips; clicking applies fill (Shift/`colorTarget` applies stroke), "update"
  replaces a set with the current swatches, and sets can be deleted. New sets are created
  from the current swatch list.

### 6 Text — tabs, box height, bidi
- `TextObj.tabs`: `tabRuns()` in `engine/geometry` places each tab-separated run on its stop
  (explicit stops repeat past the last; otherwise a four-space grid). The runs are consumed
  by the canvas renderer, the SVG exporter (separate `<tspan>`s) and the Vector-HTML5
  runtime, so all three agree.
- `TextObj.boxH`: a fixed area-text height; vertical alignment uses the box, overflow grows
  past it.
- `TextObj.dir: "auto"`: `detectDir()` picks the paragraph direction from the first strong
  character; the SVG text carries `direction` + `unicode-bidi="plaintext"` and the runtime
  sets `ctx.direction`. Run reordering is the browser's Unicode Bidi Algorithm — the correct
  implementation, not a private approximation.

### 7 Timeline — audio clip editor
- `engine/audio.ts` gained pure `clipFrames`, `splitClip` and `trimClip`. The Sound section in
  Properties edits in/out points, fades, pan, mute, and provides Trim in / Trim out / Split at
  Playhead. Splitting keeps both halves contiguous and moves the fades to the outer edges.
- Tested: contiguous halves, refusal outside the clip, trim-in moving start + in-point
  together, trim-out only moving the out point, clamping past the end.

### 10 Symbols & library — folders, asset export
- `Sym.folder` / `MediaItem.folder` are slash paths; `model/library.ts` provides
  `folderPaths` (with implied parents), `rewriteFolderPath` (subfolders follow a rename) and
  `inFolder`. The Library has folder chips (with item filtering including subfolders),
  "Move to Folder…", "Remove from Folder", folder rename via right-click, and shows each
  item's folder inline.
- `exportAsset(id)` writes a bitmap or sound back out as a file (correct extension from the
  data URL).

### 11 Audio & video — video sampling
- `importVideoFrames(file, fps, maxFrames = 180)` decodes a `<video>` off-screen, seeks at
  `fps` and stores each sampled frame as an image asset, then builds a movie-clip symbol and
  places it on the stage. Honest limitation: there is no live video layer — the clip becomes
  regular frames that can be edited on the timeline. The menu entry and the toast say so.

### 12 Scripting — `ani` automation
- `runAutomation(code)` runs a script with a documented API: `list`, `run(id)`, `frame(n)`,
  `select(ids)`, `selected()`, `objects()`, `doc()`, `log`, `alert`, `has(id)`, `tool(id)`.
  It drives the existing 188-command table (no private mutation shortcuts). The Script panel
  has a runner, the sample script and the log; errors are returned, not swallowed.
  Explicitly a JSFL-style counterpart, **not** `.jsfl` compatibility.

### 13 Import — GIF frames and sequences
- `importGifFrames(file)` uses WebCodecs `ImageDecoder`, walking `frameCount` (capped at 240),
  drawing each frame to canvas and registering it as an asset before building a movie clip.
  If the API is absent it says so instead of silently importing frame one.
- `importImageSequence(files, fps)` sorts numerically (`a2` before `a10`) and builds the same
  movie-clip symbol. Both are in File ▸ Import next to the plain image/audio import.

### 14 Publish — profiles and batch export
- Profiles persist in `Doc.exportProfiles` (format, scale, range, transparency, quality).
  The Export dialog saves the current settings as a profile, loads a profile back into the
  dialog, removes profiles, and runs **Batch export all** through `runBatchExport()`.
- Batch export reuses the real exporters, checks `videoSupport()` before WebM, and reports
  per-profile failures (`"name: message"`) instead of writing empty files.

### 15 Workspace & quality — docking, workspaces, shortcuts
- `Workspace.panel2Dock` / `panel2W`: the secondary panel stack can dock to the **left or
  right** of the stage, resizable, and the tab list is shared between both docks. Layout
  persists to `localStorage` as before.
- Named workspaces: `Prefs.workspaces`, saved via `saveWorkspace` (prompt from the menu bar
  save button or Window ▸ Save Workspace As…), applied by the workspace selector / Window
  menu, removed from the Window menu. Built-in presets still work.
- Shortcuts modal: a live duplicate-binding scan (red list when two commands share a combo),
  plus **Export shortcuts** / **Import shortcuts** as JSON; imports are validated against the
  command table and unknown ids are dropped.

## Tests added (18 new, 83 total)

| Area | What is asserted |
|---|---|
| Aspect | square pixels are a no-op; 2:1 pixel doubles the output height; explicit display ratio scales by the stage ratio; `frameSize` at 2× |
| Anchors | mid-segment insertion keeps the line and sets handles to a quarter of each half; far clicks insert nothing; closed paths can gain a node on the wrap segment |
| Tabs | runs land on explicit stops; the default grid repeats every four spaces |
| Direction | Latin → ltr, Arabic/Hebrew → rtl, digits weak, mixed line decided by the strong char |
| Audio | clip length from in/out; split keeps halves contiguous and refuses outside; trim-in/trim-out behaviour and clamping |
| Library | implied parents listed once, rename rewrites subfolders, filter includes nested items |

## What remains — and why

Only these five items are not "Complete", and none is a missing feature:

1. **Offscreen layer buffers / worker rendering** (Partial, two rows): the renderer uses a
   per-render resolved-object cache only. A safe offscreen cache needs a per-layer content
   signature plus a worker canvas path; doing that without a perf harness risks stale frames,
   so it stays an explicit gap rather than a half-working optimisation.
2. **WebGL renderer target** (External): would need a genuinely separate WebGL pipeline.
   The fake option was removed earlier and is not coming back as a label.
3. **MP4/H.264** (External): no scriptable H.264 encoder in browsers; WebM is the real path.
4. **XFL/FLA/SWF** (External): proprietary containers, never faked.
5. **PSD/AI/EPS** and **3D/360° VR** (External): need native parsers / a 3D model that this
   editor does not have.

## Seeing the output

`npm run render:demo` renders the bundled demo project headlessly through the shipped
`renderFrameToCanvas` / `frameToSVG` / `encodeGif` functions (jsdom + a Skia canvas) and
writes to `output/`:

- `demo-frame-001.png`, `-013`, `-025`, `-049` — 960×540 stills across the tween
- `demo.gif` — the full 49-frame animation at 480×270, encoded by the repo’s GIF encoder
- `demo-frame.svg` — the vector export of frame 1

The script is `scripts/render-demo.ts`; `output/` is git-ignored because it is generated.

## Reproduce

```bash
npx tsc --noEmit      # 0 errors
npm test              # 83/83
npm run build         # dist/index.html ≈ 739 kB (gzip ≈ 228 kB)
npm run dev           # http://localhost:5173
```
