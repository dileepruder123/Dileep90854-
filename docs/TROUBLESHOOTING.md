# Troubleshooting

Two symptoms, two different causes. Read the first section if your terminal shows nothing
while the page loads; read the second if the page loads but tools do nothing.

---

## 1 · “The terminal shows no requests”

**That was expected before this build: Vite has no access log.** `npm run dev` prints the
banner, HMR updates and build errors — individual HTTP requests are never printed. So a
healthy page and a stuck page looked identical in the terminal.

This build adds a request log to `vite.config.ts` (`animate-request-log`). Every request is
printed in the terminal that runs the dev server:

```
request log enabled — every request is printed below

  VITE v7.3.7  ready in 198 ms
  ➜  Local:   http://localhost:5173/

200 GET / 17ms
200 GET /src/App.tsx 1ms
200 GET /src/diagnostics.ts 1ms
200 GET /src/main.tsx 2ms
404 GET /src/nope.ts 4ms — no such module (served index.html)
```

Notes:

- **If you still see nothing**, the server you are watching is not the one serving the page.
  Check the URL in the address bar (a second port, a preview host, or a static file).
- The `404 … no such module` line matters: Vite answers a missing module with `index.html`
  and status 200 through its SPA fallback, which normally *hides* broken imports. The log
  now names them.
- `@vite/client`, `@react-refresh`, `favicon.ico` and pre-bundled dependency requests are
  skipped on purpose — they are pure noise.
- Silence it with `ANIMATE_REQUEST_LOG=0 npm run dev`.
- **Production has no server at all**: `site/animate-studio.html` is one file. Nothing to
  log, nothing to proxy, no network requests.

---

## 2 · “The tools don’t work”

Open **Window ▸ Diagnostics** (`Ctrl+Alt+D`). It answers the only two questions that matter.

### 2a. Are pointer events reaching the canvas at all?

Watch the **presses / moves / releases** counters and click once on the stage.

| What you see | Meaning | Fix |
|---|---|---|
| `presses` stays **0** while you click | The canvas never receives the pointer | Something sits between you and the canvas: a browser extension (ad-blockers and “reader” modes do this), a sticky overlay, a devtools element picker, or the page is in an iframe that is not focused — click the page body first. Also check the window is wide enough that the stage has a non-zero height. |
| `moves` counts, `presses` stays 0 | Hover reaches the canvas, clicks do not | You are pressing the middle/right button, or a modal owns the click. Left-click only; `Esc` closes dialogs. |
| `presses` counts, nothing appears | The edit was refused — the **event log names the reason** | See 2b. |
| counts fine, object created but invisible | It is drawn somewhere you cannot see | Check the fill/stroke colour, the layer order, the pasteboard view option, and the zoom. |

The panel also states the verdict in words, because it is computed from your counters, not
from a guess.

### 2b. The log tells you why an edit was refused

Every silent no-op now toasts **and** writes to the log, for example:

```
edit: Layer “BG” is locked — unlock it to draw
edit: Layer “BG” is hidden — show it to draw
edit: Select a regular layer first
```

Causes worth checking first:

- The active layer is **locked** (padlock in the timeline) or **hidden** (eye).
- The active layer is an **audio layer** — drawing needs a normal layer.
- You are inside a **symbol edit** context and drawing on a layer of the symbol, but looking
  at the parent scene. Press the breadcrumb to go back up, or use `Esc`.
- Some tools need a **drag**: rectangle/oval/star/line draw on drag, the polygon lasso needs
  clicks plus `Enter`, the pen needs two or more points, the paint bucket needs a closed shape.
- Frame-by-frame: drawing on a frame that has no keyframe inserts one automatically, so a
  missing keyframe is *not* a reason for nothing to happen.

### 2c. Older or restricted browsers

The **Browser capabilities** table lists what the build needs. Anything marked `missing`
next to a required row blocks the editor; `limited` rows only disable one feature:

| Missing | Consequence |
|---|---|
| Canvas 2D | The stage cannot paint at all (hardware acceleration disabled, or canvas blocked by an extension) |
| PointerEvent | No input reaches the stage |
| ResizeObserver | The stage cannot size itself |
| `requestAnimationFrame` | Playback, and some tools’ previews, stop |
| `structuredClone` | Undo snapshots and duplication fail |

### 2d. Self tests — separate “rendering” from “input”

- **Render frame** runs the current frame through the real renderer and reports
  `960×540 rendered in 12 ms · 41/41 sampled pixels differ from the background`.
  Background-only pixels mean your document is genuinely empty, not broken.
- **Insert rect** adds a rectangle through the model path (`actions.addObjects`) with no
  pointer input. If this works but the rectangle tool does not, the problem is input
  (2a), not the editor.
- **Report** copies everything — counters, capabilities, log, document description — so a
  bug report does not need devtools.

### 2e. A real bug this investigation found

Every drag gesture called `element.setPointerCapture(id)` **bare**, inside `onPointerDown`.
That call throws in Safari and whenever the pointer id is stale (`NotFoundError`,
`InvalidPointerId`), and the exception aborted the handler — so on those machines *no* drag
tool worked: not drawing, not the colour pad, not the gradient handles, not the panel
resizers. Capture is only an optimisation, so it is now best-effort (`capturePointer()` in
`src/ui/common.tsx`) and logs one diagnostic line the first time it is refused.

Regression test: `npm run verify:pointers` boots the real editor in jsdom and drags with the
rectangle and oval tools — once in an environment with **no** `setPointerCapture`, once with
an implementation that **throws**. Both must produce geometry.

```
counters: down=2 move=2 up=2 gestures=2
objects: rect 276×173, oval 207×207
POINTERS OK — drag tools draw, even when pointer capture throws.
```

---

## 3 · “The page opens but the editor area is blank”

A render error used to unmount React silently, leaving an empty page. There is now a crash
screen (`CrashScreen` in `src/main.tsx`) that shows the message, the stack, the component
stack and the last 40 diagnostic events, with **Reload** and **Copy crash report** buttons.
Your autosave is kept, so reloading restores the document.

---

## 4 · Environment issues that look like bugs

| Situation | What happens | What to do |
|---|---|---|
| Opening `index.html` from disk in Chrome | `<script type="module" src="/src/main.tsx">` cannot resolve | Run `npm run dev`, or open `site/animate-studio.html` (the single-file build) |
| Opening `index.html` from disk in Firefox | Same, plus blocked module scripts over `file://` | Same as above |
| Port 5173 already in use | Vite starts on 5174 (it says so) | Use the URL printed in the terminal |
| Another machine / phone | Server binds to `0.0.0.0`, but the firewall may block it | `npm run dev -- --host`, then use the printed **Network** URL |
| Antivirus / corporate proxy | Requests stall or `ERR_CONNECTION_RESET` | Allow `localhost` for node, or use the single-file build |
| Ad-blocking extension | Module requests blocked, page half-works | Disable it for `localhost` |
| Multiple dev servers running | Old code is served from another port | Stop them, restart one, watch the request log |
| `npm install` not finished | Vite starts but module requests 404 | `npm install`, then look for `404 … no such module` lines |

---

## 5 · Turning the diagnostics into a bug report

1. Reproduce the problem.
2. Open **Window ▸ Diagnostics** (`Ctrl+Alt+D`).
3. Press **Render frame** and **Insert rect** once.
4. Press **Report** — it is copied as text (or downloaded as `animation-studio-diagnostics.txt`
   when the page is not a secure context, where the clipboard API is unavailable).
5. Include the terminal lines from the request log for the same time window.

The report contains: user agent, input verdict, counters, the active layer and its
lock/visibility state, the document description, every capability check, and the event log.
