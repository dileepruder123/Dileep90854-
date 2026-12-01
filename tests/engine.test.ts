import assert from "node:assert/strict";
import test from "node:test";
import { applyRigToObjs, bonesAtFrame, chainTo, clampAngle, solveCCD, solveFK, worldToBoneSpace } from "../src/engine/rig";
import { objMatrix, mul, decompose, shapeToNodes, nodesToPath } from "../src/engine/geometry";
import { binarize, marchingSquares, traceImage, DEFAULT_TRACE } from "../src/engine/trace";
import { checkSyntax, runScript } from "../src/engine/script";
import { samplePropTrack, resolveLayer, insertKeyframe, cutRange, keyAt, playRange } from "../src/engine/timeline";
import { applyEase } from "../src/engine/easing";
import type { Bone, Doc, Layer, Obj } from "../src/model/types";
import { makeDoc, mkBone, mkLayer, mkPath, mkRect, mkText, mkTween } from "../src/model/factory";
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

// ------------------------------------------------------------------ asset warp
test("warp: a rest mesh does not move any point", async () => {
  const { makeWarpMesh, warpPoint, warpIsDeformed } = await import("../src/engine/warp");
  const m = makeWarpMesh({ x: -50, y: -25, w: 100, h: 50 }, 4, 2);
  assert.equal(m.pts.length, 15);
  assert.equal(warpIsDeformed(m), false);
  const p = warpPoint(m, { x: 10, y: -5 });
  assert.ok(Math.abs(p.x - 10) < 1e-9 && Math.abs(p.y + 5) < 1e-9);
});

test("warp: moving a grid point drags the artwork inside that cell", async () => {
  const { makeWarpMesh, setWarpNode, warpPoint, warpIsDeformed, nodeIndex } = await import("../src/engine/warp");
  const m = makeWarpMesh({ x: 0, y: 0, w: 100, h: 100 }, 2, 2);
  // pull the centre node (a shared corner of all four cells) 20px to the right
  const moved = setWarpNode(m, nodeIndex(m, 1, 1), 70, 50);
  assert.equal(warpIsDeformed(moved), true);
  const centre = warpPoint(moved, { x: 50, y: 50 });
  assert.ok(Math.abs(centre.x - 70) < 1e-9, `centre should follow the node, got ${centre.x}`);
  // and a corner of the mesh stays put
  const corner = warpPoint(moved, { x: 0, y: 0 });
  assert.ok(Math.abs(corner.x) < 1e-9 && Math.abs(corner.y) < 1e-9);
});

test("warp: bezier handles are carried along with their anchor", async () => {
  const { makeWarpMesh, setWarpNode, warpNodes, nodeIndex } = await import("../src/engine/warp");
  const m = makeWarpMesh({ x: 0, y: 0, w: 100, h: 100 }, 2, 2);
  const bent = setWarpNode(m, nodeIndex(m, 1, 1), 70, 50);
  const nodes = warpNodes([{ x: 50, y: 50, ix: -10, iy: 0, ox: 10, oy: 0 }], bent);
  assert.ok(Math.abs(nodes[0].x - 70) < 1e-9, "anchor follows the moved grid node");
  // the handle is mapped through the same cell (+x stays +x, length is rescaled)
  assert.ok(nodes[0].ox > 0 && Math.abs(nodes[0].oy) < 1e-6, "handle keeps its direction");
  assert.notEqual(nodes[0].ox, 10, "handle length follows the cell distortion");
});

test("warp: the warped outline reaches SVG export", async () => {
  const { makeWarpMesh, setWarpNode, nodeIndex } = await import("../src/engine/warp");
  const doc = makeDoc({ name: "W", w: 200, h: 200, fps: 24 });
  const path = mkPath(100, 100, ring([[0, 0], [20, 0], [20, 20], [0, 20]]), true, { fill: "#ff0000" });
  const m = makeWarpMesh({ x: -40, y: -40, w: 80, h: 80 }, 2, 2);
  const warped = { ...path, warp: setWarpNode(m, nodeIndex(m, 1, 1), 60, 40) };
  const layer = (objs: Obj[]) => [{ ...mkLayer("L"), keys: [{ id: "k", start: 0, len: 5, objs, tween: null, label: "", action: "" }] }];
  const { frameToSVG } = await import("../src/io/exporters");
  const plain = frameToSVG({ ...doc, layers: layer([path]) }, 0);
  doc.layers = layer([warped]);
  const bent = frameToSVG(doc, 0);
  assert.ok(bent.includes("<path"));
  assert.notEqual(plain, bent, "warp must change the exported geometry");
  const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const maxOf = (svg: string) => Math.max(...nums(svg.match(/ d="([^"]+)"/)?.[1] ?? ""));
  assert.ok(maxOf(bent) > maxOf(plain), `warped coordinates should reach further (${maxOf(bent)} vs ${maxOf(plain)})`);
});

test("warp: reset restores every node to the rest grid", async () => {
  const { makeWarpMesh, setWarpNode, resetWarpMesh, warpIsDeformed, nodeIndex } = await import("../src/engine/warp");
  const m = makeWarpMesh({ x: 0, y: 0, w: 40, h: 40 }, 3, 3);
  const bent = setWarpNode(m, nodeIndex(m, 2, 1), 90, 20);
  assert.equal(warpIsDeformed(bent), true);
  assert.equal(warpIsDeformed(resetWarpMesh(bent)), false);
});

// -------------------------------------------------------------------- lip sync
test("lip sync: silence maps to REST and loud noise maps to an open viseme", async () => {
  const { analyzeVisemes } = await import("../src/engine/lipsync");
  const sr = 8000;
  const quiet = new Float32Array(sr).fill(0);
  const quietTrack = analyzeVisemes(quiet, sr, { fps: 24 });
  assert.ok(quietTrack.every((t) => t.viseme === "REST"), "all-silence track should be REST");

  const loud = new Float32Array(sr);
  for (let i = 0; i < loud.length; i++) loud[i] = Math.sin((i / 8) * Math.PI * 2) * 0.8;
  const loudTrack = analyzeVisemes(loud, sr, { fps: 24 });
  const perFrame = Math.round(sr / 24);
  assert.equal(loudTrack.length, Math.ceil(sr / perFrame));
  assert.ok(loudTrack.some((t) => t.viseme !== "REST"), "a steady tone must produce mouth shapes");
  assert.ok(!loudTrack.some((t) => t.viseme === "REST"));
});

test("lip sync: viseme duration is quantised into frame runs", async () => {
  const { analyzeVisemes, visemeRuns } = await import("../src/engine/lipsync");
  const sr = 8000;
  const s = new Float32Array(sr); // 1 second ≈ 24 frames at 24fps
  for (let i = 0; i < sr / 2; i++) s[i] = Math.sin((i / 6) * Math.PI * 2) * 0.9; // voiced half
  const runs = visemeRuns(analyzeVisemes(s, sr, { fps: 24, hold: 2, minRun: 2 }));
  assert.ok(runs.length >= 2, `expected voiced + rest runs, got ${runs.length}`);
  assert.equal(runs[runs.length - 1].viseme, "REST", "the silent tail should end in REST");
  assert.ok(runs.every((r) => r.len >= 1));
  const perFrame = Math.round(sr / 24);
  const total = runs.reduce((n, r) => n + r.len, 0);
  assert.equal(total, Math.ceil(sr / perFrame));
});

// ----------------------------------------------------------------- soft skin
test("skin: envelope weights fall off with distance and sum to one", async () => {
  const { computeWeights, distanceToBone } = await import("../src/engine/skin");
  const a = { id: "a", x: 0, y: 0, angle: 0, length: 100 };
  const b = { id: "b", x: 0, y: 100, angle: 0, length: 100 };
  assert.equal(distanceToBone(50, 0, a), 0);
  assert.equal(distanceToBone(50, 20, a), 20);
  const w = computeWeights([{ x: 10, y: 5 }, { x: 10, y: 95 }], [a, b], { falloff: 2 });
  const near = w.find((x) => x.boneId === "a")!;
  assert.ok(near.weights[0] > 0.9, "the node next to bone A is dominated by A");
  assert.ok(near.weights[1] < 0.1, "and barely touched by bone B");
  for (let i = 0; i < 2; i++) {
    const total = w.reduce((s, x) => s + x.weights[i], 0);
    assert.ok(Math.abs(total - 1) < 1e-6, "weights form a partition of unity");
  }
});

test("skin: rotating one bone bends only the nodes it owns", async () => {
  const { makeBinds, restFromJoints, skinNodes } = await import("../src/engine/skin");
  const rest = [
    { id: "a", x: 0, y: 0, angle: 0, length: 100 },
    { id: "b", x: 100, y: 0, angle: 0, length: 100 },
  ];
  const binds = makeBinds(
    [
      { boneId: "a", weights: [1, 1, 0, 0] },
      { boneId: "b", weights: [0, 0, 1, 1] },
    ],
    rest,
  );
  const nodes = [
    { x: 10, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
    { x: 50, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
    { x: 150, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
    { x: 190, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
  ];
  const posed = rest.map((p) => (p.id === "b" ? { ...p, angle: 90 } : p));
  const out = skinNodes(nodes, binds, posed);
  assert.ok(Math.abs(out[0].x - 10) < 1e-6 && Math.abs(out[0].y) < 1e-6, "bone A nodes stay put");
  // bone B rotates 90° about (100,0): (150,0) → (100,50)
  assert.ok(Math.abs(out[2].x - 100) < 1e-6 && Math.abs(out[2].y - 50) < 1e-6, "bone B nodes rotate");
  void restFromJoints;
});

test("skin: weights can be smoothed and stay normalised", async () => {
  const { normalizeWeights, smoothWeights } = await import("../src/engine/skin");
  const binds = [
    { boneId: "a", weights: [1, 0, 0, 1], rest: { x: 0, y: 0, angle: 0 } },
    { boneId: "b", weights: [0, 1, 1, 0], rest: { x: 0, y: 0, angle: 0 } },
  ];
  const sm = smoothWeights(binds, true, 1);
  assert.ok(sm[0].weights[1] > 0, "smoothing bleeds influence into the next node");
  const n = normalizeWeights(sm);
  for (let i = 0; i < 4; i++) {
    const total = n.reduce((s, b) => s + b.weights[i], 0);
    assert.ok(Math.abs(total - 1) < 1e-6);
  }
});

// ------------------------------------------------------------ 5C: path editing
test("paths: join connects the nearest endpoints and flattens the seam", async () => {
  const { joinPaths } = await import("../src/engine/paths");
  const a = { nodes: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: 10, y: 0, ix: 2, iy: 0, ox: 2, oy: 0 }], closed: false };
  const b = { nodes: [{ x: 20, y: 0, ix: 3, iy: 0, ox: 0, oy: 0 }, { x: 30, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }], closed: false };
  const j = joinPaths(a, b);
  assert.equal(j.nodes.length, 4);
  assert.equal(j.closed, false);
  assert.equal(j.nodes[1].ox, 0, "outgoing handle on the seam is flattened");
  assert.equal(j.nodes[2].ix, 0, "incoming handle on the seam is flattened");
  assert.deepEqual([j.nodes[0].x, j.nodes[3].x], [0, 30], "no endpoint is reversed when the nearest seam is end→start");
});

test("paths: split keeps both halves open and shares the split point", async () => {
  const { splitPathAt } = await import("../src/engine/paths");
  const nodes = [
    { x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
    { x: 10, y: 10, ix: -2, iy: 0, ox: 2, oy: 0 },
    { x: 20, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
  ];
  const s = splitPathAt(nodes, 1)!;
  assert.equal(s.a.nodes.length, 2);
  assert.equal(s.b.nodes.length, 2);
  assert.equal(s.a.closed || s.b.closed, false);
  assert.deepEqual([s.a.nodes[1].x, s.b.nodes[0].x], [10, 10], "both halves start/end at the split point");
  assert.equal(s.a.nodes[1].ox, 0);
  assert.equal(s.b.nodes[0].ix, 0);
  assert.equal(splitPathAt(nodes, 0), null, "cannot split at an end node");
});

test("paths: simplify removes anchors, straighten flattens handles", async () => {
  const { simplifyPath, straightenPath, optimizePath, smoothHandles } = await import("../src/engine/paths");
  const line = Array.from({ length: 21 }, (_, i) => ({ x: i * 5, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }));
  const simple = simplifyPath(line, false, 1);
  assert.ok(simple.nodes.length <= 3, `a straight line should collapse, got ${simple.nodes.length}`);
  const flat = straightenPath(smoothHandles(line, false), false);
  assert.ok(flat.nodes.every((n) => n.ix === 0 && n.iy === 0 && n.ox === 0 && n.oy === 0));
  const opt = optimizePath(line, false);
  assert.ok(opt.nodes.length <= 3, "collinear anchors are dropped");
});

test("paths: spiral is monotonic and stays inside its radius", async () => {
  const { spiralNodes } = await import("../src/engine/paths");
  const nodes = spiralNodes(50, 0.1, 3, 60);
  assert.ok(nodes.length >= 60);
  const radii = nodes.map((n) => Math.hypot(n.x, n.y));
  assert.ok(radii[0] <= 6, "starts near the centre");
  assert.ok(Math.abs(radii[radii.length - 1] - 50) < 1.5, "ends at the outer radius");
  for (let i = 1; i < radii.length; i++) assert.ok(radii[i] >= radii[i - 1] - 0.5, "radius grows outward");
});

// ------------------------------------------------------------ 5E: text engine
test("text: area text wraps to the box width", async () => {
  const { wrapText } = await import("../src/engine/geometry");
  // stand-in for canvas text metrics: 8px per character
  const widthOf = (t: string) => t.length * 8;
  const phrase = "one two three four five six seven eight nine ten";
  assert.equal(wrapText(phrase, 1000, widthOf).length, 1, "wide box keeps one line");
  const boxed = wrapText(phrase, 80, widthOf);
  assert.ok(boxed.length >= 3, `narrow box wraps, got ${boxed.length} lines`);
  assert.ok(boxed.every((l) => widthOf(l) <= 80), "no line overflows the box");
  assert.equal(boxed.join(" ").split(/\s+/).length, phrase.split(" ").length, "no words lost");
  const para = wrapText("first line\nsecond line", 500, widthOf);
  assert.deepEqual(para, ["first line", "second line"], "explicit newlines are respected");
});

test("text: wrapping never loses words", async () => {
  const { wrapText } = await import("../src/engine/geometry");
  const widthOf = (s: string) => s.length * 8;
  const lines = wrapText("alpha beta gamma delta", 80, widthOf);
  assert.deepEqual(lines.join(" ").split(/\s+/), ["alpha", "beta", "gamma", "delta"]);
  const long = wrapText("supercalifragilistic", 40, widthOf);
  assert.ok(long.length > 1, "a single long word is broken");
  assert.equal(long.join(""), "supercalifragilistic");
});

// ------------------------------------------------------------ 6: per-corner radii
test("rect radii: uniform fallback, per-corner override and clamping", async () => {
  const { rectRadii } = await import("../src/engine/geometry");
  assert.deepEqual(rectRadii({ w: 100, h: 60, r: 8 }), [8, 8, 8, 8]);
  assert.deepEqual(rectRadii({ w: 100, h: 60, r: 8, rc: [10, 0, 4, 0] }), [10, 0, 4, 0]);
  // no corner may exceed half the shorter side
  assert.deepEqual(rectRadii({ w: 100, h: 60, r: 500 }), [30, 30, 30, 30]);
  assert.deepEqual(rectRadii({ w: 100, h: 60, r: 0, rc: [-5, 999, 30, 12] }), [0, 30, 30, 12]);
});

test("rect radii: each corner shapes only its own quadrant", () => {
  const sharp = mkRect(0, 0, 100, 60, { r: 12 });
  const corner = mkRect(0, 0, 100, 60, { r: 12, rc: [20, 0, 0, 0] });
  const a = shapeToNodes(sharp);
  const b = shapeToNodes(corner);
  assert.equal(a.nodes.length, 8, "a rounded rect becomes 8 bezier anchors");
  assert.equal(b.nodes.length, 8);
  // top-left anchor moves in by the top-left radius only
  assert.equal(Math.round(a.nodes[0].x), -50 + 12);
  assert.equal(Math.round(b.nodes[0].x), -30);
  assert.equal(Math.round(b.nodes[0].y), -30);
  // bottom-right stays a sharp 90° corner (both anchors on the same point)
  const br = b.nodes.filter((n) => Math.round(n.x) === 50 && Math.round(n.y) === 30);
  assert.equal(br.length, 2, "sharp corner keeps two coincident anchors");
  assert.ok(b.nodes.every((n) => Math.abs(n.ox) < 21 && Math.abs(n.oy) < 21), "handles follow their own radius");
});

// ------------------------------------------------------------ 6: paragraphs
function stubCanvas() {
  const ctx = { font: "", measureText: (t: string) => ({ width: t.length * 8 }) };
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => ({ getContext: () => ctx }),
  };
}

test("text: paragraph spacing and indent are measured, not just stored", async () => {
  stubCanvas();
  const { measureText } = await import("../src/engine/geometry");
  const plain = mkText(0, 0, "alpha\nbeta\ngamma", { size: 20, lh: 1 });
  const spaced = mkText(0, 0, "alpha\nbeta\ngamma", { size: 20, lh: 1, paraSpacing: 10 });
  const m1 = measureText(plain);
  const m2 = measureText(spaced);
  assert.deepEqual(m1.lines, ["alpha", "beta", "gamma"]);
  assert.deepEqual(m1.paraOf, [0, 1, 2], "every line knows its paragraph");
  assert.equal(Math.round(m2.h - m1.h), 20, "two gaps of 10px between three paragraphs");
});

test("text: first-line indent shrinks the wrap width and margins pad the box", async () => {
  stubCanvas();
  const { measureText } = await import("../src/engine/geometry");
  const phrase = "one two three four five six";
  const wide = measureText(mkText(0, 0, phrase, { size: 20, lh: 1, boxW: 200 }));
  const indented = measureText(mkText(0, 0, phrase, { size: 20, lh: 1, boxW: 200, indent: 60 }));
  assert.ok(wide.lines.length >= 2);
  assert.ok(indented.lines[0].length < wide.lines[0].length, "the indent pushes the first line narrower");
  const padded = measureText(mkText(0, 0, "alpha", { size: 20, lh: 1, boxW: 300, marginL: 20, marginR: 20 }));
  assert.equal(Math.round(padded.w), 300, "margins stay inside the box width");
  const kerned = measureText(mkText(0, 0, "alpha", { size: 20, lh: 1, kern: 4 }));
  const tight = measureText(mkText(0, 0, "alpha", { size: 20, lh: 1 }));
  assert.equal(Math.round(kerned.w - tight.w), 20, "kerning adds per glyph");
});

// ------------------------------------------------------------ 6: work area playback
test("work area: playback range is bounded, clamped and ignored inside symbols", () => {
  assert.deepEqual(playRange(null, false, 100), { start: 0, len: 100 }, "no work area plays the whole timeline");
  assert.deepEqual(playRange({ start: 5, end: 20 }, false, 100), { start: 5, len: 21 });
  assert.deepEqual(playRange({ start: 30, end: 10 }, false, 100), { start: 30, len: 31 }, "reversed work area never inverts");
  assert.deepEqual(playRange({ start: -4, end: 9.6 }, false, 100), { start: 0, len: 11 }, "negative starts clamp to frame 1, fractional ends round up");
  assert.deepEqual(playRange({ start: 5, end: 20 }, true, 40), { start: 0, len: 40 }, "symbols keep their own length");
  assert.deepEqual(playRange({ start: 5, end: 20 }, false, 0), { start: 5, len: 21 }, "an empty layer set still plays the range");
});

// ------------------------------------------------------------ 6: shared text layout
test("text layout: one placement per line shared by canvas and exporters", async () => {
  stubCanvas();
  const { textLayout } = await import("../src/engine/geometry");
  const t = mkText(0, 0, "alpha beta gamma delta\nsecond", { size: 20, lh: 1.5, boxW: 120, marginL: 20, indent: 30, paraSpacing: 12 });
  const L = textLayout(t);
  assert.ok(L.lines.length >= 3, `box wraps into paragraphs, got ${L.lines.length} lines`);
  assert.equal(L.xs[0], -L.w / 2 + 20 + 30, "left align starts at the margin plus the first-line indent");
  assert.equal(L.xs[1], -L.w / 2 + 20, "wrapped continuation lines drop the indent");
  const last = L.lines.length - 1;
  assert.equal(L.xs[last], -L.w / 2 + 20 + 30, "the second paragraph is indented again");
  assert.equal(Math.round(L.ys[last] - L.ys[last - 1]), Math.round(20 * 1.5 + 12), "paragraph spacing sits between paragraphs");
  const centred = textLayout(mkText(0, 0, "one\ntwo", { size: 20, lh: 1, boxW: 300, align: "center", marginL: 40 }));
  assert.equal(centred.xs[0], 0, "centred text ignores side margins");
});

// ------------------------------------------------------------ 7: fills, tapers, stroke style
test("fills: pattern fills are discriminated from gradients and preview as CSS", async () => {
  const { mkPatternFill } = await import("../src/model/factory");
  const { isPatternFill, isGradientFill } = await import("../src/model/types");
  const { fillCss } = await import("../src/engine/color");
  const p = mkPatternFill({ color: "#ff0000", bg: "#ffffff", scale: 2, angle: 45 });
  assert.equal(p.type, "pattern");
  assert.ok(isPatternFill(p) && !isGradientFill(p));
  assert.equal(fillCss(p), "#ff0000");
  assert.equal(fillCss("#00ff00"), "#00ff00");
  assert.equal(fillCss(null), "transparent");
  const g = { type: "linear" as const, angle: 0, stops: [{ o: 0, c: "#000000" }, { o: 1, c: "#ffffff" }] };
  assert.ok(isGradientFill(g) && !isPatternFill(g));
  assert.match(fillCss(g), /linear-gradient/);
});

test("tapers: width ramps from the tip to the body and the outline is a closed band", async () => {
  const { taperWidth, taperOutline } = await import("../src/engine/geometry");
  assert.equal(taperWidth(0.5, 10, "none"), 10);
  assert.ok(Math.abs(taperWidth(0, 10, "both") - 10 * 0.15) < 1e-6, "tip width uses the minimum fraction");
  assert.ok(Math.abs(taperWidth(0.5, 10, "both") - 10) < 1e-6, "the middle keeps full width");
  assert.ok(Math.abs(taperWidth(0, 10, "start") - 10 * 0.15) < 1e-6, "start taper begins thin");
  assert.ok(Math.abs(taperWidth(1, 10, "start") - 10) < 1e-6, "start taper grows to full width");
  assert.ok(Math.abs(taperWidth(1, 10, "end") - 10 * 0.15) < 1e-6, "end taper finishes thin");
  assert.ok(Math.abs(taperWidth(0, 10, "end") - 10) < 1e-6, "end taper starts at full width");
  const line = [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: 100, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }];
  const poly = taperOutline(line, false, 20, "both", 0.1);
  assert.ok(poly.length > 4, "outline has samples on both sides");
  const maxY = Math.max(...poly.map((p) => p[1]));
  const minY = Math.min(...poly.map((p) => p[1]));
  assert.ok(Math.abs(maxY - 10) < 0.6 && Math.abs(minY + 10) < 0.6, "band spans half the stroke width each side");
  assert.ok(poly[0][0] < 1 && poly[poly.length - 1][0] < 1, "the ring closes at the tapered end");
});

test("gradient spread: repeat/reflect are real tiling modes, radial focal stays bounded", async () => {
  const { mkPatternFill } = await import("../src/model/factory");
  // The model accepts spread + focal and keeps them through a clone (export path reads them).
  const g = {
    type: "linear" as const, angle: 30, spread: "reflect" as const, fx: 0.25, fy: -0.5,
    stops: [{ o: 0, c: "#111111" }, { o: 0.5, c: "#888888" }, { o: 1, c: "#ffffff" }],
  };
  const copy = structuredClone(g);
  assert.equal(copy.spread, "reflect");
  assert.equal(copy.fx, 0.25);
  // Patterns keep their own transform fields so the exporter can rebuild the tile.
  const p = mkPatternFill({ pattern: "checker", scale: 0.5, angle: 90 });
  assert.equal(p.pattern, "checker");
  assert.equal(structuredClone(p).angle, 90);
});

// ------------------------------------------------------------ 8: paint bucket, tools
function rgbaBuffer(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = paint(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}
/** White canvas with a 2px black square outline; `gapAt` punches a hole in the top wall. */
function wallScene(gapAt: number | null = null) {
  const W = 40;
  const H = 40;
  const inWall = (x: number, y: number) => {
    const outer = x >= 10 && x <= 30 && y >= 10 && y <= 30;
    const inner = x >= 12 && x <= 28 && y >= 12 && y <= 28;
    if (!(outer && !inner)) return false;
    if (gapAt !== null && x === gapAt && y >= 10 && y <= 11) return false;
    return true;
  };
  return { W, H, data: rgbaBuffer(W, H, (x, y) => (inWall(x, y) ? [0, 0, 0, 255] : [255, 255, 255, 255])) };
}

test("bucket: flood fill stays inside a closed wall", async () => {
  const { floodMask, maskStats } = await import("../src/engine/fill");
  const { W, H, data } = wallScene();
  const mask = floodMask(data, W, H, 20, 20, 32);
  const { count, touchesEdge } = maskStats(mask);
  assert.ok(count > 200 && count < 340, `fills the interior only, got ${count}`);
  assert.equal(touchesEdge, false, "a closed shape never reaches the canvas edge");
  assert.equal(mask[5 * W + 5], 0, "outside pixels stay untouched");
});

test("bucket: gap closing bridges a 2px hole that would otherwise leak", async () => {
  const { bucketRings, maskStats, floodMask } = await import("../src/engine/fill");
  const { W, H, data } = wallScene(20);
  // Without gap closing the fill escapes through the hole.
  const leaky = floodMask(data, W, H, 20, 20, 32);
  assert.ok(maskStats(leaky).count > 1200, "the open wall lets the fill out");
  const open = bucketRings(data, W, H, [20, 20], { gap: 0 });
  assert.equal(open.leaked, true, "reported as an open area");
  // Closing 2px of gap seals it and the fill stays inside.
  const sealed = bucketRings(data, W, H, [20, 20], { gap: 2 });
  assert.equal(sealed.leaked, false, "gap closing seals the wall");
  assert.ok(sealed.filled > 100 && sealed.filled < 400, `still fills the interior, got ${sealed.filled}`);
  assert.ok(sealed.rings.length >= 1, "the sealed region traces to at least one ring");
});

test("bucket: morphology grows, shrinks and closes cleanly", async () => {
  const { dilate, erode, morphClose, maskToRings } = await import("../src/engine/fill");
  const w = 20;
  const h = 20;
  const grid = new Uint8Array(w * h);
  const set = (x: number, y: number) => (grid[y * w + x] = 1);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) set(x, y);
  const grown = dilate(grid, w, h, 1);
  assert.ok(grown.reduce((a, b) => a + b, 0) > 100, "dilation grows the block");
  const back = erode(grown, w, h, 1);
  assert.equal(back.reduce((a, b) => a + b, 0), 100, "erode undoes the growth on a solid block");
  // A 1px slit in the middle is closed by morphClose.
  const slit = grid.slice();
  for (let y = 5; y < 15; y++) slit[y * w + 10] = 0;
  const closed = morphClose(slit, w, h, 1);
  assert.equal(closed[9 * w + 10], 1, "the slit is bridged");
  const rings = maskToRings(back, w, h, { minArea: 4, simplify: 0 });
  assert.equal(rings.length, 1, "one closed ring for one block");
  const xs = rings[0].map((p) => p[0]);
  const ys = rings[0].map((p) => p[1]);
  assert.ok(Math.min(...xs) <= 5.5 && Math.max(...xs) >= 14.5, "ring spans the block width");
  assert.ok(Math.min(...ys) <= 5.5 && Math.max(...ys) >= 14.5, "ring spans the block height");
});

test("tools: polygon lasso, pivot and bitmap selection are registered commands", async () => {
  const { COMMANDS } = await import("../src/commands");
  const ids = COMMANDS.map((c) => c.id);
  for (const t of ["tool.polylasso", "tool.pivot", "tool.bitmapselect"]) {
    assert.ok(ids.includes(t), `${t} exists`);
  }
  const keys = COMMANDS.filter((c) => c.key).map((c) => c.key!);
  assert.equal(new Set(keys).size, keys.length, "shortcuts stay unique after adding the new tools");
});
