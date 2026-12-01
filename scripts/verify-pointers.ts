// End-to-end pointer probe: boots the real editor in jsdom (Skia canvases behind every
// <canvas>), picks the rectangle tool through `actions.setTool` and drags on the stage.
// It then asserts that a shape was created *and* that a pointer environment without
// `setPointerCapture` (Safari, stale pointer ids) still draws — the regression that made
// every drag tool do nothing.
//
//   npm run verify:pointers
import { JSDOM } from "jsdom";
import { createCanvas, Path2D as SkiaPath2D } from "@napi-rs/canvas";

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
const w = dom.window as unknown as Record<string, any>;
const g = globalThis as unknown as Record<string, any>;

for (const name of [
  "HTMLElement", "HTMLCanvasElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "EventTarget",
  "Event", "KeyboardEvent", "MouseEvent", "CustomEvent", "MutationObserver", "getComputedStyle", "localStorage",
  "DOMParser", "DocumentFragment", "Text", "Comment", "DOMRect", "FocusEvent", "InputEvent", "WheelEvent",
]) {
  const value = w[name];
  if (value === undefined) continue;
  try {
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
  } catch {
    /* keep node's */
  }
}
g.window = w;
g.document = w.document;
try {
  Object.defineProperty(globalThis, "navigator", { value: w.navigator, configurable: true });
} catch {
  /* node's navigator is fine */
}
g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
g.Path2D = SkiaPath2D;
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
g.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
g.devicePixelRatio = 1;

Object.defineProperty(w.HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value(this: any, type: string) {
    if (!this.__sk) this.__sk = createCanvas(Math.max(1, this.width), Math.max(1, this.height));
    return this.__sk.getContext(type);
  },
});
w.HTMLCanvasElement.prototype.getBoundingClientRect = function () {
  return { x: 0, y: 0, left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height, toJSON() {} };
};
w.HTMLElement.prototype.scrollIntoView = () => {};

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const App = (await import("../src/App")).default;
const store = await import("../src/store");
const A = await import("../src/actions");
const diag = await import("../src/diagnostics");

createRoot(w.document.getElementById("root")!).render(React.createElement(App));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
await wait(600);

store.set({ screen: "editor" } as never);
await wait(700);

const canvas = w.document.querySelector("canvas") as HTMLCanvasElement | null;
if (!canvas) {
  console.error("no <canvas> in the editor — the stage did not mount");
  process.exit(1);
}

function drag(x0: number, y0: number, x1: number, y1: number) {
  for (const [type, x, y] of [["pointerdown", x0, y0], ["pointermove", x1, y1], ["pointerup", x1, y1]] as const) {
    const e = new w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 });
    Object.defineProperty(e, "pointerId", { value: 1 });
    Object.defineProperty(e, "pointerType", { value: "mouse" });
    canvas!.dispatchEvent(e);
  }
}

const objects = () => (store.getState() as any).doc.layers.flatMap((l: any) => l.keys.flatMap((k: any) => k.objs));

// jsdom has no setPointerCapture at all, which is exactly the hostile environment that
// used to abort every drag: the gesture must still complete.
A.setTool("rect");
drag(300, 200, 460, 300);
await wait(250);
const first = objects();
const gesturesAfterFirst = diag.counters.gestures;

// A second shape, this time with a capture implementation that throws (Safari-style).
w.Element.prototype.setPointerCapture = function () {
  throw new Error("InvalidPointerId");
};
A.setTool("oval");
drag(120, 120, 240, 240);
await wait(250);
const second = objects();

const ok = first.length === 1 && gesturesAfterFirst === 1 && second.length === 2;
console.log(`counters: down=${diag.counters.down} move=${diag.counters.move} up=${diag.counters.up} gestures=${diag.counters.gestures}`);
console.log(`objects: ${second.map((o: any) => `${o.kind} ${Math.round(o.w)}×${Math.round(o.h)}`).join(", ") || "none"}`);
console.log(`log: ${diag.diagLog.recent(4).map((e) => `${e.level}:${e.msg}`).join(" | ")}`);
console.log(ok ? "POINTERS OK — drag tools draw, even when pointer capture throws." : "POINTERS FAILED");
process.exit(ok ? 0 : 1);
