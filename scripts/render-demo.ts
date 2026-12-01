// Headless render of the bundled demo project.
//
// Boots the editor store and the real renderer against jsdom + a Skia canvas
// (@napi-rs/canvas), so the same code path the stage and the exporters use can be
// checked from a terminal and written out as files:
//
//   npm run render:demo           # writes output/demo-frame-*.png, demo.gif, demo-frame.svg
//
// Nothing here is a mock of the renderer: `renderFrameToCanvas` and `frameToSVG`
// are the shipped functions, only `document.createElement("canvas")` is pointed at
// a real off-screen canvas.
import { mkdir, writeFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { createCanvas, Path2D as SkiaPath2D } from "@napi-rs/canvas";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", pretendToBeVisual: true });
const w = dom.window as unknown as Record<string, unknown>;
for (const key of ["HTMLElement", "HTMLCanvasElement", "Element", "Node", "Event", "KeyboardEvent", "MouseEvent", "CustomEvent", "getComputedStyle", "localStorage"]) {
  const value = w[key];
  if (value === undefined) continue;
  try {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  } catch {
    /* read-only globals keep the Node implementation */
  }
}
const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
try {
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
} catch {
  /* node keeps its own navigator */
}
g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
g.cancelAnimationFrame = (id: number) => clearTimeout(id as unknown as NodeJS.Timeout);
g.Path2D = SkiaPath2D;
g.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

/** Minimal HTMLImageElement stand-in (the demo has no bitmaps). */
class HeadlessImage {
  width = 0;
  height = 0;
  naturalWidth = 0;
  naturalHeight = 0;
  complete = false;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
}
g.Image = HeadlessImage;

// Every <canvas> the renderer creates becomes a real Skia canvas.
const realCreate = dom.window.document.createElement.bind(dom.window.document);
(dom.window.document as unknown as { createElement: (t: string) => unknown }).createElement = (tag: string) =>
  String(tag).toLowerCase() === "canvas" ? createCanvas(1, 1) : realCreate(tag);

const outDir = "output";

async function main() {
  const store = await import("../src/store");
  const { renderFrameToCanvas } = await import("../src/engine/render");
  const { docLength, frameToSVG } = await import("../src/io/exporters");
  const { encodeGif } = await import("../src/io/gif");

  store.openDemo();
  const doc = store.getState().doc;
  const total = docLength(doc);
  await mkdir(outDir, { recursive: true });
  console.log(`demo “${doc.name}” · ${doc.w}×${doc.h} · ${doc.fps} fps · ${doc.layers.length} layers · ${total} frames`);

  const picks = [0, Math.floor(total / 4), Math.floor(total / 2), total - 1];
  for (const frame of picks) {
    const canvas = renderFrameToCanvas(doc, frame, 1, { canvas: createCanvas(doc.w, doc.h) as unknown as HTMLCanvasElement });
    const png = Buffer.from((canvas as unknown as { toBuffer(mime: string): Buffer }).toBuffer("image/png"));
    const name = `${outDir}/demo-frame-${String(frame + 1).padStart(3, "0")}.png`;
    await writeFile(name, png);
    console.log(`  ${name}  ${canvas.width}×${canvas.height}  ${(png.length / 1024).toFixed(0)} KB`);
  }

  const svg = frameToSVG(doc, 0);
  await writeFile(`${outDir}/demo-frame.svg`, svg);
  console.log(`  ${outDir}/demo-frame.svg  ${(svg.length / 1024).toFixed(1)} KB`);

  const scale = 0.5;
  const gw = Math.round(doc.w * scale);
  const gh = Math.round(doc.h * scale);
  const frames: Uint8ClampedArray[] = [];
  for (let f = 0; f < total; f++) {
    const canvas = renderFrameToCanvas(doc, f, scale, { canvas: createCanvas(gw, gh) as unknown as HTMLCanvasElement });
    const ctx = (canvas as unknown as { getContext(t: string): CanvasRenderingContext2D }).getContext("2d");
    frames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, gw, gh).data));
  }
  const gif = Buffer.from(await encodeGif(frames, gw, gh, Math.round(100 / doc.fps), 0).arrayBuffer());
  await writeFile(`${outDir}/demo.gif`, gif);
  console.log(`  ${outDir}/demo.gif  ${gw}×${gh}  ${frames.length} frames  ${(gif.length / 1024).toFixed(0)} KB`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
