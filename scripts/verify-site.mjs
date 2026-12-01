// Boots the built single-file site (site/animate-studio.html) headlessly to prove the
// shipped artifact actually runs: jsdom provides the DOM, @napi-rs/canvas provides a
// real 2D context behind every <canvas>. jsdom cannot execute <script type="module">,
// so the inlined module is extracted and imported directly.
//
//   npm run verify:site
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { createCanvas, Path2D as SkiaPath2D } from "@napi-rs/canvas";

const file = "site/animate-studio.html";
const html = readFileSync(file, "utf8");
const match = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
if (!match) {
  console.error(`${file}: no inline module found — was it built with vite-plugin-singlefile?`);
  process.exit(1);
}
const bundlePath = join(tmpdir(), `animate-studio-site-${Date.now()}.mjs`);
writeFileSync(bundlePath, match[1]);

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: "http://localhost/", pretendToBeVisual: true });
const win = dom.window;
const g = globalThis;

const BROWSER_GLOBALS = [
  "HTMLElement", "HTMLCanvasElement", "HTMLImageElement", "HTMLVideoElement", "HTMLAudioElement", "SVGElement",
  "Element", "Node", "EventTarget", "Event", "KeyboardEvent", "MouseEvent", "PointerEvent", "CustomEvent",
  "MutationObserver", "IntersectionObserver", "ResizeObserver", "Audio", "Image", "FileReader", "XMLHttpRequest",
  "getComputedStyle", "localStorage", "sessionStorage", "DOMParser", "CSSStyleSheet", "Text", "Comment",
  "DocumentFragment", "Range", "Selection", "Storage", "DataTransfer",
];
for (const key of BROWSER_GLOBALS) {
  const value = win[key];
  if (value === undefined) continue;
  try {
    Object.defineProperty(g, key, { value, configurable: true, writable: true });
  } catch {
    /* keep the Node implementation */
  }
}
g.window = win;
g.document = win.document;
try {
  Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
} catch {
  /* node's navigator is fine */
}
g.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
g.cancelAnimationFrame = (id) => clearTimeout(id);
g.Path2D = SkiaPath2D;
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
g.devicePixelRatio = 1;

Object.defineProperty(win.HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value(type) {
    if (!this.__sk) this.__sk = createCanvas(Math.max(1, this.width), Math.max(1, this.height));
    return this.__sk.getContext(String(type));
  },
});
Object.defineProperty(win.HTMLCanvasElement.prototype, "toDataURL", { configurable: true, value: () => "data:image/png;base64," });

const problems = [];
process.on("uncaughtException", (err) => problems.push("uncaught: " + (err && err.stack ? err.stack : err)));
process.on("unhandledRejection", (err) => problems.push("rejection: " + String(err)));

await import(bundlePath);
await new Promise((resolve) => setTimeout(resolve, 1200));

const root = win.document.getElementById("root");
const text = win.document.body.textContent ?? "";
const buttons = win.document.querySelectorAll("button").length;
const ok = root.children.length > 0 && /Animation Studio/.test(text) && problems.length === 0;

console.log(`${file}: ${(html.length / 1024).toFixed(0)} KB, inlined module ${(match[1].length / 1024).toFixed(0)} KB`);
console.log(`  rendered: ${root.children.length} root child, ${root.innerHTML.length} chars, ${buttons} buttons`);
console.log(`  start screen: ${/Animation Studio/.test(text) ? "yes" : "NO"}`);
console.log(`  problems: ${problems.length ? problems.slice(0, 3).join(" | ") : "none"}`);
console.log(ok ? "SITE OK — the single-file build boots and renders." : "SITE FAILED");
process.exit(ok ? 0 : 1);
