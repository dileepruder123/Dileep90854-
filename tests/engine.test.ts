import assert from "node:assert/strict";
import test from "node:test";
import { applyRigToObjs, bonesAtFrame, chainTo, clampAngle, solveCCD, solveFK, worldToBoneSpace } from "../src/engine/rig";
import { objMatrix, mul, decompose, shapeToNodes, nodesToPath } from "../src/engine/geometry";
import { binarize, marchingSquares, traceImage, DEFAULT_TRACE } from "../src/engine/trace";
import { checkSyntax, runScript } from "../src/engine/script";
import { samplePropTrack, resolveLayer, insertKeyframe, cutRange, keyAt } from "../src/engine/timeline";
import { applyEase } from "../src/engine/easing";
import type { Bone, Doc, Layer, Obj } from "../src/model/types";
import { makeDoc, mkBone, mkLayer, mkRect, mkTween } from "../src/model/factory";
import { normalizeScenes } from "../src/model/scenes";

const bone = (p: Partial<Bone>): Bone => mkBone(p);

test("rig: clampAngle respects limits", () => {
  assert.equal(clampAngle(200, -90, 90), 90);
  assert.equal(clampAngle(-200, -90, 90), -90);
  assert.equal(clampAngle(10, -90, 90), 10);
});

test("rig: FK chains child bones from parent tips", () => {
  const root = bone({ id: "a", x: 0, y: 0, angle: 0, length: 100, parentId: null });
  const child = bone({ id: "b", parentId: "a", angle: 90, length: 50 });
  const joints = solveFK([root, child]);
  const a = joints.find((j) => j.bone.id === "a")!;
  const b = joints.find((j) => j.bone.id === "b")!;
  assert.equal(Math.round(a.endX), 100);
  assert.equal(Math.round(a.endY), 0);
  assert.equal(Math.round(b.x), 100); // child joint sits at the parent tip
  assert.equal(Math.round(b.endX), 100);
  assert.equal(Math.round(b.endY), 50);
});

test("rig: CCD IK moves the tip toward the target", () => {
  const bones = [
    bone({ id: "a", x: 0, y: 0, angle: 0, length: 100, parentId: null }),
    bone({ id: "b", parentId: "a", angle: 0, length: 100 }),
  ];
  const chain = chainTo(bones, "b");
  assert.equal(chain.length, 2);
  assert.ok(chain.includes("a") && chain.includes("b"));
  const before = solveFK(bones).find((j) => j.bone.id === "b")!;
  const tx = 100;
  const ty = 120;
  const solved = solveCCD(bones, chain, tx, ty);
  const after = solveFK(solved).find((j) => j.bone.id === "b")!;
  const d0 = Math.hypot(before.endX - tx, before.endY - ty);
  const d1 = Math.hypot(after.endX - tx, after.endY - ty);
  assert.ok(d1 < d0, `tip should get closer (${d1.toFixed(2)} < ${d0.toFixed(2)})`);
});

test("rig: poses interpolate and binding round-trips", () => {
  const bones = [
    bone({ id: "a", x: 0, y: 0, angle: 0, length: 80, parentId: null, minAngle: -180, maxAngle: 180 }),
  ];
  const rig = { bones, poses: [{ id: "p1", name: "P", frame: 0, angles: { a: 0 } }, { id: "p2", name: "Q", frame: 10, angles: { a: 90 } }], ikTargetBoneId: null, ikTarget: { x: 0, y: 0 } };
  const mid = bonesAtFrame(rig, 5)[0];
  assert.ok(Math.abs(mid.angle - 45) < 1e-6, `expected 45°, got ${mid.angle}`);

  const obj = { ...mkRect(0, 0, 20, 20, { x: 40, y: 0, rot: 10 }), boneId: "a" };
  const bound = applyRigToObjs([obj as Obj], rig, 10)[0];
  assert.equal(Math.round(bound.rot), 100); // 90° bone + 10° local
  const back = worldToBoneSpace(bound, rig, 10);
  assert.ok(Math.abs(back.x - 40) < 1e-6);
  assert.ok(Math.abs(back.y - 0) < 1e-6);
  assert.ok(Math.abs(back.rot - 10) < 1e-6);
});

test("geometry: pivot + skew matrices compose as authored", () => {
  const base = { x: 10, y: 20, sx: 2, sy: 2, rot: 0, skx: 0 };
  const plain = objMatrix(base);
  const pivoted = objMatrix({ ...base, pivotX: 5, pivotY: 5 });
  // Rotating about a pivot must move the origin (x,y stays the same but the
  // linear part is applied around the pivot).
  assert.notDeepEqual(plain, pivoted);
  const skewed = objMatrix({ ...base, sky: 20 });
  assert.ok(skewed[1] !== 0 || skewed[2] !== 0, "skewY introduces a shear term");
  const composed = mul(plain, pivoted);
  assert.equal(composed.length, 6);
  const d = decompose(objMatrix({ x: 0, y: 0, sx: 1, sy: 1, rot: 30, skx: 0 }));
  assert.ok(Math.abs(d.rot - 30) < 1e-6);
  const oval = mkRect(0, 0, 100, 50);
  const nodes = shapeToNodes(oval as never);
  assert.ok(nodes.nodes.length >= 4);
});

test("timeline: property keyframes interpolate without keying everything", () => {
  const keys = [{ frame: 0, value: 0 }, { frame: 10, value: 100 }];
  assert.equal(samplePropTrack(keys, 5), 50);
  assert.equal(samplePropTrack(keys, -5), 0);
  assert.equal(samplePropTrack(keys, 50), 100);

  const layer: Layer = mkLayer("L", "normal", 20);
  const rect = mkRect(0, 0, 50, 50, { x: 0, y: 0 });
  layer.keys = [{ ...insertKeyframe(structuredClone(layer), 0, true), objs: [rect], propKeys: { [rect.id]: { x: keys } } }];
  const at5 = resolveLayer(layer, 5)!;
  assert.equal(at5.objs[0].x, 50);
  assert.equal(at5.objs[0].y, 0); // unrelated properties stay authored values
});

test("timeline: keyframe span editing keeps timeline coherent", () => {
  const layer: Layer = mkLayer("L", "normal", 10);
  const kf = keyAt(layer, 0)!;
  kf.len = 10;
  cutRange(layer, 2, 5);
  const total = layer.keys.reduce((a, k) => a + k.len, 0);
  assert.ok(total <= 10);
  assert.ok(layer.keys.every((k) => k.len > 0));
});

test("tween easing: presets stay inside 0..1", () => {
  for (const p of [0, 0.25, 0.5, 0.75, 1]) {
    const v = applyEase(p, mkTween("motion", { ease: 40 }));
    assert.ok(v >= -0.01 && v <= 1.01, `ease(${p}) = ${v}`);
  }
});

test("trace: marching squares finds one contour for a filled square", () => {
  const w = 20;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = x >= 5 && x < 15 && y >= 5 && y < 15;
      data[i] = inside ? 0 : 255;
      data[i + 1] = inside ? 0 : 255;
      data[i + 2] = inside ? 0 : 255;
      data[i + 3] = 255;
    }
  }
  const grid = binarize(data, w, h, { ...DEFAULT_TRACE, threshold: 128 });
  const fg = grid.reduce((a, b) => a + b, 0);
  assert.equal(fg, 100); // 10x10 filled square
  const contours = marchingSquares(grid, w, h);
  assert.ok(contours.length >= 1);
  const traced = traceImage(data, w, h, { ...DEFAULT_TRACE, minArea: 20, simplify: 1 });
  assert.ok(traced.length >= 1);
  assert.ok(traced[0].nodes.length >= 4);
});

test("script: sandbox API logs and reports errors", () => {
  assert.equal(checkSyntax("if (a) { log(1) }"), null);
  assert.ok(checkSyntax("if (a { log(1) }"));
  const ok = runScript("api.log('hi', 42); api.setVar('n', 1);", {});
  assert.equal(ok.ok, true);
  assert.equal(ok.logs[0], "hi 42");
  const bad = runScript("throw new Error('boom');", {});
  assert.equal(bad.ok, false);
  assert.match(bad.error ?? "", /boom/);
});

test("document: makeDoc emits a v2 document with camera/rig/meta", () => {
  const doc: Doc = makeDoc({ name: "T", w: 640, h: 360, fps: 24 });
  assert.equal(doc.v, 2);
  assert.ok(doc.meta);
  assert.ok(doc.camera);
  assert.ok(doc.rig);
  assert.ok(Array.isArray(doc.presets));
  assert.ok(normalizeScenes(doc).scenes && normalizeScenes(doc).scenes!.length >= 1);
});

test("publish runtime: generated player script parses", async () => {
  const { RUNTIME_JS } = await import("../src/io/runtime");
  assert.ok(RUNTIME_JS.length > 2000);
  assert.doesNotThrow(() => new Function(RUNTIME_JS));
  assert.ok(RUNTIME_JS.includes("ANISTUDIO_DATA"));
});

// ---------------------------------------------------------------- shape booleans
const sq = (x: number, y: number, s = 10): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

test("booleans: union / subtract / intersect / exclude areas", async () => {
  const { booleanRings, ringsArea } = await import("../src/engine/boolean");
  const a = [sq(0, 0)];
  const b = [sq(5, 0)];
  assert.equal(ringsArea(booleanRings(a, b, "union")).toFixed(2), "150.00");
  assert.equal(ringsArea(booleanRings(a, b, "subtract")).toFixed(2), "50.00");
  assert.equal(ringsArea(booleanRings(a, b, "intersect")).toFixed(2), "50.00");
  assert.equal(ringsArea(booleanRings(a, b, "exclude")).toFixed(2), "100.00");
});

test("booleans: subtracting an inner shape produces a hole", async () => {
  const { booleanRings, ringsArea } = await import("../src/engine/boolean");
  const out = booleanRings([sq(0, 0, 20)], [sq(5, 5, 10)], "subtract");
  assert.equal(out.length, 2);
  assert.equal(ringsArea(out).toFixed(2), "300.00");
});

test("booleans: stroke expansion keeps round caps and joins", async () => {
  const { expandStroke, ringsArea } = await import("../src/engine/boolean");
  const out = expandStroke([[0, 0], [50, 0], [50, 50]], 10, false);
  assert.equal(out.length, 1);
  // two 50x10 arms (minus the 10x10 corner overlap) plus the two round caps
  const area = ringsArea(out);
  assert.ok(area > 1040 && area < 1090, `unexpected stroke area ${area}`);
});

test("booleans: fill expansion grows and contracts by the requested amount", async () => {
  const { expandFill, ringsArea } = await import("../src/engine/boolean");
  const grown = expandFill([sq(0, 0, 100)], 6);
  const a1 = ringsArea(grown);
  assert.ok(a1 > 12400 && a1 < 12600, `unexpected grown area ${a1}`);
  const shrunk = expandFill([sq(0, 0, 100)], -6);
  const a2 = ringsArea(shrunk);
  assert.ok(a2 > 7600 && a2 < 7800, `unexpected shrunk area ${a2}`);
});

test("booleans: ring/node conversion round-trips through the path model", async () => {
  const { booleanRings, ringsArea, ringsToNodes, nodesToRing } = await import("../src/engine/boolean");
  const out = booleanRings([sq(0, 0, 20)], [sq(5, 5, 10)], "subtract");
  const nodes = ringsToNodes(out);
  const back = nodes.map((n) => nodesToRing(n, 6));
  assert.equal(back.length, 2);
  assert.ok(Math.abs(ringsArea(back) - 300) < 1, "area drifted through node conversion");
});

test("booleans: union of many rings is one outline", async () => {
  const { unionRings, ringsArea } = await import("../src/engine/boolean");
  const out = unionRings([sq(0, 0), sq(10, 0), sq(20, 0)]);
  assert.equal(out.length, 1);
  assert.equal(ringsArea(out).toFixed(2), "300.00");
});

// ------------------------------------------------------- graph editor & curves
test("curves: linear property tracks are unchanged by the curve engine", async () => {
  const { samplePropTrack } = await import("../src/engine/timeline");
  const keys = [{ frame: 0, value: 0 }, { frame: 10, value: 100 }];
  assert.equal(samplePropTrack(keys, 5), 50);
  assert.equal(samplePropTrack(keys, 2.5), 25);
});

test("curves: zero tangents ease the segment instead of interpolating linearly", async () => {
  const { samplePropTrack } = await import("../src/engine/timeline");
  const keys = [
    { frame: 0, value: 0, outTan: 0 },
    { frame: 10, value: 100, inTan: 0 },
  ];
  const quarter = Number(samplePropTrack(keys, 2.5));
  assert.ok(quarter < 25, `expected an ease-in, got ${quarter}`);
  assert.equal(Number(samplePropTrack(keys, 5)), 50);
});

test("curves: a per-segment bezier overrides the tangents", async () => {
  const { samplePropTrack } = await import("../src/engine/timeline");
  const keys = [
    { frame: 0, value: 0, bez: [0.42, 0, 0.58, 1] as [number, number, number, number] },
    { frame: 10, value: 100 },
  ];
  const quarter = Number(samplePropTrack(keys, 2.5));
  assert.ok(quarter < 25 && quarter > 0, `expected an eased value, got ${quarter}`);
  assert.ok(Math.abs(Number(samplePropTrack(keys, 5)) - 50) < 0.5);
});

test("curves: tangents survive a clone of the document", async () => {
  const doc = makeDoc({ name: "T", w: 200, h: 200, fps: 24 });
  const l = mkLayer("L");
  l.keys = [{ id: "k1", start: 0, len: 5, objs: [], tween: null, label: "", action: "", propKeys: { o1: { x: [{ frame: 0, value: 0, outTan: 4, inTan: 1, bez: [0.1, 0.2, 0.3, 0.4] }] } } }];
  doc.layers = [l];
  const back = structuredClone(doc);
  const k = back.layers[0].keys[0].propKeys!.o1!.x![0];
  assert.equal(k.outTan, 4);
  assert.deepEqual(k.bez, [0.1, 0.2, 0.3, 0.4]);
});

// --------------------------------------------------------------- shape hints
const ring = (pts: [number, number][]): { x: number; y: number; ix: number; iy: number; ox: number; oy: number }[] =>
  pts.map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 }));

test("shape hints: hinted node pairs are matched first", async () => {
  const { alignShapeNodes } = await import("../src/engine/timeline");
  const a = ring([[0, 0], [10, 0], [10, 10], [0, 10]]);
  const b = ring([[100, 100], [110, 100], [110, 110], [100, 110]]);
  const [fa, fb] = alignShapeNodes(a, b, [[0, 2]]);
  assert.equal(fa[0].x, 0);
  assert.equal(fb[0].x, 110);
  assert.equal(fa.length, 4);
});

test("shape hints: differing node counts are resampled so every node has a partner", async () => {
  const { alignShapeNodes } = await import("../src/engine/timeline");
  const a = ring([[0, 0], [10, 0], [10, 10], [0, 10]]);
  const b = ring([[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [5, 10], [0, 10], [0, 5]]);
  const [fa, fb] = alignShapeNodes(a, b, []);
  assert.equal(fa.length, 8);
  assert.equal(fb.length, 8);
});

test("shape hints: a shape tween morphs hinted nodes towards their partners", async () => {
  const { lerpObj } = await import("../src/engine/timeline");
  const a = { ...mkRect(50, 50, 40, 40, { fill: "#ff0000" }), kind: "path" as const, nodes: ring([[0, 0], [10, 0], [10, 10], [0, 10]]), closed: true } as unknown as Obj;
  const b = { ...a, x: 90, y: 50, nodes: ring([[100, 0], [110, 0], [110, 10], [100, 10]]) } as unknown as Obj;
  const tw = mkTween("shape", { hints: [[0, 2]] });
  const mid = lerpObj(a, b, 0.5, tw) as unknown as { nodes: { x: number; y: number }[] };
  // a.nodes[0] (0,0) is hinted to b.nodes[2] (110,10) → mid = (55, 5)
  assert.equal(mid.nodes[0].x, 55);
  assert.equal(mid.nodes[0].y, 5);
});
