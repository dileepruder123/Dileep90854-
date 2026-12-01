# Animation Studio

A professional 2D animation editor that runs entirely in the browser: vector drawing,
symbols and instances, tweening, rigging, camera, audio, scenes, and real exporters
(PNG/JPEG/SVG, PNG/SVG sequences, animated GIF, sprite sheets, WebM, baked and vector
HTML5). No backend, no WebGL label — Canvas 2D is the only renderer.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm run build        # single-file dist/index.html (everything inlined, open it directly)
npm run build:site   # same build copied to site/animate-studio.html — the one-file website
npm run verify:site  # boots the built site headlessly and checks it renders
npm run verify:pointers # drags with the shape tools in jsdom (regression: pointer capture)
npm test             # 83 node:test cases
npm run typecheck    # tsc --noEmit
npm run render:demo  # headless render of the demo project → output/*.png, demo.gif, demo-frame.svg
```

`render:demo` boots the real store, renderer and exporters against jsdom + a Skia canvas
(`@napi-rs/canvas`), so the same code the stage uses can be checked from a terminal.

## What is in here

| Path | Contents |
|---|---|
| `src/model/` | document model v2, factories, migration/validation, aspect ratio, library folders |
| `src/engine/` | Canvas renderer, geometry/text layout, timeline, tweens, easing, rigging, warp, skin, lip-sync, camera, booleans, paths, fill/flood, trace, audio, scripts |
| `src/io/` | project save/load, scene files, exporters (PNG/JPEG/SVG/GIF/WebM/HTML5/sprite sheet), GIF encoder, ZIP writer, HTML5 runtime |
| `src/ui/` | React editor UI: stage, timeline, properties, library, panels, dialogs |
| `src/actions.ts` · `src/advanced.ts` · `src/commands.ts` · `src/store.ts` | editing actions, advanced operations, 188-command table, editor state |
| `src/completion.ts` | colour sets, library folders/relink, audio clip editing, export profiles + batch, workspaces, brush presets, GIF/sequence/video import, automation host |
| `tests/` | `node:test` suites (engine, model, integration) |
| `scripts/render-demo.ts` | headless demo render |
| `site/animate-studio.html` | the whole editor as ONE self-contained website file (open it, no server) |
| `docs/TROUBLESHOOTING.md` | request log, “tools do nothing”, capabilities, self tests |
| `docs/` | `CONCEPT_STATUS.md` (audit), `FEATURE_MATRIX.md`, `PARITY_AUDIT.md`, `ROADMAP.md`, `PHASE6/7/8.md`, `COMPLETION.md`, `CHANGES.md` |

## Keyboard primer

`V` select · `Q` free transform · `A` subselect (Alt+click a segment adds an anchor) ·
`Y` pencil · `B` brush · `T` text · `P` pen · `R` rectangle · `O` oval · `K` paint bucket ·
`F8` convert to symbol · `Ctrl+Enter` Test Movie · `Ctrl+Shift+E` Export ·
`Ctrl+Z` / `Ctrl+Y` undo/redo. Full list: Edit ▸ Keyboard Shortcuts (with conflict
detection and JSON import/export).


## See it running

The demo project rendered by the shipped renderer (`npm run render:demo`) — no screenshots, this is
the same `renderFrameToCanvas` + `encodeGif` path the app uses:

![Animation Studio demo](docs/media/demo.gif)

| frame 1 | frame 13 | frame 25 | frame 49 |
|---|---|---|---|
| ![](docs/media/demo-frame-001.png) | ![](docs/media/demo-frame-013.png) | ![](docs/media/demo-frame-025.png) | ![](docs/media/demo-frame-049.png) |

**Try it without installing anything:** [`site/animate-studio.html`](site/animate-studio.html) — the
whole editor in one 740 KB file. Download it and double-click.

## When something looks broken

- The dev server now prints **every request** (`200 GET /src/App.tsx 1ms`, and
  `404 … no such module` when Vite's SPA fallback hides a broken import).
- **Window ▸ Diagnostics** (`Ctrl+Alt+D`) counts pointer presses, checks browser
  capabilities, names refused edits and can render the frame or insert a rectangle as a
  self-test.
- Full guide: `docs/TROUBLESHOOTING.md`.

## Honesty notes

- The renderer is Canvas 2D. There is no WebGL pipeline and no “WebGL” target in the UI.
- MP4/H.264, XFL/FLA/SWF, PSD/AI/EPS and 3D/360° VR are **not** implemented and are labelled
  External in the app and the audit. WebM is the real video export.
- Video import samples frames into a movie clip; there is no live video layer.
- Automation is a JSFL-style `ani` API over the command table, not `.jsfl` compatibility.
- Brush pressure/tilt is used only when a real pen reports it; the panel says so for mice.

Current audit: **82 Complete · 2 Partial (performance rows) · 0 Missing · 5 External of 89**.
