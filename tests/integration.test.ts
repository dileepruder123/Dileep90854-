import assert from "node:assert/strict";
import test from "node:test";
import { aspectScale, displayAspect, frameSize, pixelAspect } from "../src/model/aspect";
import { detectDir, tabRuns } from "../src/engine/geometry";
import { insertAnchorAt } from "../src/engine/paths";
import { clipFrames, splitClip, trimClip } from "../src/engine/audio";
import { folderPaths, inFolder, rewriteFolderPath } from "../src/model/library";
import { makeDoc } from "../src/model/factory";
import type { AudioClip, PathNode } from "../src/model/types";

const node = (x: number, y: number, ox = 0, oy = 0, ix = 0, iy = 0): PathNode => ({ x, y, ox, oy, ix, iy });

// ------------------------------------------------------------------ aspect ratio
test("aspect: square pixels leave the frame untouched", () => {
  const d = makeDoc();
  assert.equal(pixelAspect(d), 1);
  assert.equal(displayAspect(d), d.w / d.h);
  assert.deepEqual(aspectScale(d), [1, 1]);
  assert.deepEqual(frameSize(d, 1), { w: Math.round(d.w), h: Math.round(d.h) });
});

test("aspect: a 2:1 pixel widens the frame until the display ratio is met", () => {
  const d = makeDoc();
  d.meta = { ...d.meta!, pixelAspect: 2, displayAspect: d.w / d.h };
  const [ax, ay] = aspectScale(d);
  assert.equal(ax, 1);
  // current ratio doubles, so the output must be stretched 2x vertically
  assert.equal(Math.round(ay * 100) / 100, 2);
  const f = frameSize(d, 2);
  assert.equal(f.w, d.w * 2);
  assert.equal(f.h, Math.round(d.h * 2 * 2));
});

test("aspect: an explicit display ratio scales gently", () => {
  const d = makeDoc();
  d.meta = { ...d.meta!, pixelAspect: 1, displayAspect: 1 };
  // a square output ratio stretches the frame by the stage ratio itself
  assert.equal(Math.round(aspectScale(d)[1] * 100) / 100, Math.round((d.w / d.h) * 100) / 100);
});

// ------------------------------------------------------------------ anchor insertion
test("paths: inserting an anchor keeps the outline and moves the node", () => {
  const nodes = [node(0, 0), node(100, 0)];
  const res = insertAnchorAt(nodes, false, [50, 2]);
  assert.ok(res);
  assert.equal(res.nodes.length, 3);
  const mid = res.nodes[1];
  assert.ok(Math.abs(mid.x - 50) < 6, `midpoint x near 50, got ${mid.x}`);
  assert.ok(Math.abs(mid.y) < 1, `midpoint stays on the line, got ${mid.y}`);
  assert.equal(res.index, 1);
  // the handles fold into the straight segment, so the curve is unchanged
  assert.equal(mid.ox, 25); // handles of the two halves at the split
  assert.equal(mid.ix, -25);
  assert.equal(res.nodes[0].ox, 0); // the original straight handles stay zero
});

test("paths: a click far from the outline inserts nothing", () => {
  const nodes = [node(0, 0), node(100, 0)];
  assert.equal(insertAnchorAt(nodes, false, [50, 80], 10), null);
});

test("paths: closed outlines can gain a node on the wrap segment", () => {
  const nodes = [node(0, 0), node(100, 0), node(100, 100), node(0, 100)];
  const res = insertAnchorAt(nodes, true, [0, 50]);
  assert.ok(res);
  assert.equal(res.nodes.length, 5);
  // inserted after the last node (wrapping segment)
  assert.equal(res.index, 4);
  assert.ok(Math.abs(res.nodes[4].y - 50) < 6);
});

// ------------------------------------------------------------------ tab stops
test("text: tab runs advance to the next stop", () => {
  const widthOf = (s: string) => s.length * 10;
  const { width, runs } = tabRuns("a\tb\tc", [40, 100], widthOf, 10);
  assert.deepEqual(runs.map((r) => r.x), [0, 40, 100]);
  assert.deepEqual(runs.map((r) => r.text), ["a", "b", "c"]);
  assert.equal(width, 110);
});

test("text: a default grid repeats every four spaces when no stops are set", () => {
  const widthOf = (s: string) => s.length * 10;
  const { runs } = tabRuns("ab\tc", undefined, widthOf, 10);
  assert.equal(runs[1].x, 40);
});

test("text: paragraph direction follows the first strong character", () => {
  assert.equal(detectDir("Hello world"), "ltr");
  assert.equal(detectDir("مرحبا بالعالم"), "rtl");
  assert.equal(detectDir("שלום"), "rtl");
  assert.equal(detectDir("123 — 456"), "ltr");
  assert.equal(detectDir("123 مرحبا"), "rtl"); // digits are weak, Arabic decides
});

// ------------------------------------------------------------------ audio clips
const clip = (p: Partial<AudioClip> = {}): AudioClip => ({
  id: "c1", soundId: "s1", start: 10, sync: "stream", loop: false, volume: 1,
  inPoint: 0, outPoint: 2, ...p,
});

test("audio: clip length comes from the in/out points", () => {
  assert.equal(clipFrames(clip(), 10, 5), 20);
  assert.equal(clipFrames(clip({ inPoint: 0.5, outPoint: 1.5 }), 10, 5), 10);
  assert.equal(clipFrames(clip(), 10, 0), 20);
});

test("audio: splitting at the playhead keeps both halves contiguous", () => {
  const res = splitClip(clip(), 15, 10, "c2", 5);
  assert.ok(res);
  assert.equal(res.left.outPoint, 0.5);
  assert.equal(res.right.start, 15);
  assert.equal(res.right.inPoint, 0.5);
  assert.equal(res.right.outPoint, 2);
  assert.equal(res.right.id, "c2");
  // both halves still cover 20 frames in total
  assert.equal(clipFrames(res.left, 10, 5) + clipFrames(res.right, 10, 5), 20);
});

test("audio: splitting outside the clip is refused", () => {
  assert.equal(splitClip(clip(), 10, 10, "c2", 5), null);
  assert.equal(splitClip(clip(), 40, 10, "c2", 5), null);
});

test("audio: trimming the in edge moves the start and the in point together", () => {
  const t = trimClip(clip(), "in", 14, 10, 5);
  assert.equal(t.start, 14);
  assert.equal(t.inPoint, 0.4);
  assert.equal(t.outPoint, 2); // the out edge is untouched
});

test("audio: trimming the out edge only moves the out point", () => {
  const t = trimClip(clip(), "out", 16, 10, 5);
  assert.equal(t.start, 10);
  assert.equal(t.outPoint, 0.6);
});

test("audio: trimming the in edge past the end clamps inside the clip", () => {
  const t = trimClip(clip(), "in", 999, 10, 5);
  assert.ok(t.start < 30, "start stays inside the clip");
  assert.ok(t.inPoint! < t.outPoint!, "in point cannot pass the out point");
});

// ------------------------------------------------------------------ library folders
test("library: implied parent folders are listed once", () => {
  const d = makeDoc();
  d.media.img1 = { id: "img1", name: "a", type: "image", folder: "Art/Props/Weapons" };
  d.media.img2 = { id: "img2", name: "b", type: "image", folder: "Art/Props" };
  d.media.img3 = { id: "img3", name: "c", type: "image", folder: "Art" };
  d.media.img4 = { id: "img4", name: "d", type: "image" };
  assert.deepEqual(folderPaths(d), ["Art", "Art/Props", "Art/Props/Weapons"]);
});

test("library: renaming a folder rewrites its subfolders", () => {
  assert.equal(rewriteFolderPath("Art/Props", "Art", "Graphics"), "Graphics/Props");
  assert.equal(rewriteFolderPath("Art", "Art", "Graphics"), "Graphics");
  assert.equal(rewriteFolderPath("Artless", "Art", "Graphics"), "Artless");
  assert.equal(rewriteFolderPath(undefined, "Art", "Graphics"), undefined);
});

test("library: folder filtering includes nested items", () => {
  assert.equal(inFolder("Art/Props", "Art"), true);
  assert.equal(inFolder("Art", "Art"), true);
  assert.equal(inFolder("Graphics", "Art"), false);
  assert.equal(inFolder(undefined, "Art"), false);
  assert.equal(inFolder(undefined, null), true);
});
