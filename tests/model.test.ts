import assert from "node:assert/strict";
import test from "node:test";
import { migrateDoc, missingAssets, validateDoc } from "../src/model/migrate";
import { makeDoc, mkKeyframe, mkLayer, mkRect } from "../src/model/factory";
import { normalizeScenes, syncActiveScene } from "../src/model/scenes";
import { cameraAt } from "../src/engine/camera";
import { PRESETS } from "../src/model/factory";
import type { Doc, Layer } from "../src/model/types";

/** A realistic v1 document: no v2 fields at all. */
function legacyDoc(): Doc {
  const rect = mkRect(0, 0, 40, 40, { x: 20, y: 20 });
  const layer: Layer = mkLayer("Layer 1", "normal", 5);
  layer.keys = [{ ...mkKeyframe(0, 5, [rect]) }];
  const doc = makeDoc({ name: "Legacy", w: 400, h: 300, fps: 12 });
  const stripped = structuredClone(doc) as unknown as Record<string, unknown>;
  for (const k of ["v", "meta", "camera", "rig", "scripts", "presets", "exportProfiles", "workArea", "scenes", "activeSceneId"]) {
    delete stripped[k];
  }
  (stripped as unknown as Doc).v = 1;
  (stripped as unknown as Doc).layers = [layer];
  return stripped as unknown as Doc;
}

test("migration: v1 documents upgrade to v2 without losing content", () => {
  const legacy = legacyDoc();
  const { doc, warnings } = migrateDoc(legacy);
  assert.equal(doc.v, 2);
  assert.ok(doc.meta, "meta defaults added");
  assert.ok(doc.camera, "camera defaults added");
  assert.ok(Array.isArray(doc.rig?.bones), "rig defaults added");
  assert.equal(doc.layers.length, 1);
  assert.equal(doc.layers[0].keys[0].objs.length, 1);
  assert.ok(Array.isArray(warnings));
});

test("migration: normalizing twice is stable (idempotent)", () => {
  const once = migrateDoc(legacyDoc()).doc;
  const twice = migrateDoc(once).doc;
  assert.deepEqual(twice.layers[0].keys[0].objs[0], once.layers[0].keys[0].objs[0]);
  assert.equal(twice.scenes?.length, once.scenes?.length);
});

test("validation: a healthy document has no blocking errors", () => {
  const doc = normalizeScenes(makeDoc({ name: "Good", w: 640, h: 360, fps: 24 }));
  const issues = validateDoc(doc);
  assert.equal(issues.filter((i) => i.level === "error").length, 0, JSON.stringify(issues));
});

test("validation: broken references are reported", () => {
  const doc = normalizeScenes(makeDoc({ name: "Bad", w: 640, h: 360, fps: 24 }));
  const missing = missingAssets({
    ...doc,
    layers: [{ ...doc.layers[0], clips: [{ id: "c1", soundId: "nope", start: 0, volume: 1, loop: false, sync: "event" }] }],
  });
  assert.ok(missing.some((m) => m.kind === "sound" && m.id === "nope"));
});

test("scenes: active scene mirrors the working layer list", () => {
  const doc = normalizeScenes(makeDoc({ name: "S", w: 320, h: 240, fps: 24 }));
  const sceneId = doc.activeSceneId!;
  const changed: Doc = { ...doc, layers: [...doc.layers, mkLayer("Extra", "normal", 5)] };
  const synced = syncActiveScene(changed);
  const scene = synced.scenes!.find((s) => s.id === sceneId)!;
  assert.equal(scene.layers.length, changed.layers.length);
  // Scene-level v2 fields survive normalization.
  const withMeta = normalizeScenes({
    ...doc,
    scenes: [{ ...scene, bg: "#000000", fps: 60, camera: { x: 10, y: 20, zoom: 2, rot: 15 } }],
  });
  const sc = withMeta.scenes!.find((s) => s.id === sceneId)!;
  assert.equal(sc.bg, "#000000");
  assert.equal(sc.fps, 60);
  assert.equal(sc.camera?.zoom, 2);
});

test("camera: property keyframes drive the sampled camera", () => {
  const doc = normalizeScenes(makeDoc({ name: "Cam", w: 800, h: 600, fps: 24 }));
  const camLayer = mkLayer("Camera", "camera", 24);
  camLayer.keys = [{
    ...mkKeyframe(0, 24),
    propKeys: {
      camera: {
        camX: [{ frame: 0, value: 100 }, { frame: 10, value: 300 }],
        camZoom: [{ frame: 0, value: 1 }, { frame: 10, value: 2 }],
      },
    },
  }];
  const withCam: Doc = { ...doc, layers: [camLayer, ...doc.layers] };
  assert.equal(Math.round(cameraAt(withCam, 0).x), 100);
  assert.equal(Math.round(cameraAt(withCam, 5).x), 200);
  assert.ok(Math.abs(cameraAt(withCam, 5).zoom - 1.5) < 1e-6);
});

test("presets: the document template list covers the required output sizes", () => {
  const sizes = PRESETS.map((p) => `${p.w}x${p.h}`);
  for (const target of ["1280x720", "1920x1080", "3840x2160"]) {
    assert.ok(sizes.includes(target), `missing ${target}`);
  }
  assert.ok(PRESETS.length >= 12);
});

// ------------------------------------------------------------------ scenes (5A)
test("scene helpers: length, fps and background fall back per scene", async () => {
  const { sceneLength, sceneFps, sceneBackground, transitionAlpha } = await import("../src/engine/scenes");
  const doc = makeDoc({ name: "S", w: 400, h: 300, fps: 24 });
  const layer = mkLayer("L", "normal", 8);
  const scene = { id: "s1", name: "One", layers: [layer] };
  assert.equal(sceneLength(scene), 8, "default length comes from the longest layer");
  assert.equal(sceneLength({ ...scene, frames: 30 }), 30, "an explicit frame range wins");
  assert.equal(sceneFps(doc, scene), 24);
  assert.equal(sceneFps(doc, { ...scene, fps: 12 }), 12);
  assert.equal(sceneBackground(doc, scene), doc.bg);
  assert.equal(sceneBackground(doc, { ...scene, bg: "#123456" }), "#123456");
  assert.equal(transitionAlpha({ ...scene, transition: "cut" }, 0), 0);
  assert.equal(transitionAlpha({ ...scene, transition: "fade", transitionDur: 10 }, 0), 1);
  assert.equal(transitionAlpha({ ...scene, transition: "fade", transitionDur: 10 }, 5), 0.5);
  assert.equal(transitionAlpha({ ...scene, transition: "fade", transitionDur: 10 }, 10), 0);
});

test("sequence plan: scenes are laid out on the document frame grid", async () => {
  const { sequencePlan, sequenceLength, sceneAtSequenceFrame } = await import("../src/engine/scenes");
  const doc = makeDoc({ name: "Seq", w: 400, h: 300, fps: 24 });
  const l = (len: number) => [{ ...mkLayer("L", "normal", len), keys: [mkKeyframe(0, len)] }];
  doc.scenes = [
    { id: "a", name: "A", layers: l(10) },
    { id: "b", name: "B", layers: l(10), frames: 20 },
    { id: "c", name: "C", layers: l(10), frames: 24, fps: 12 },
  ];
  doc.activeSceneId = "a";
  const plan = sequencePlan(doc);
  assert.deepEqual(plan.map((p) => p.start), [0, 10, 30]);
  assert.deepEqual(plan.map((p) => p.len), [10, 20, 48], "a 24-frame scene at 12fps takes 48 document frames");
  assert.equal(sequenceLength(doc), 78);
  const hit = sceneAtSequenceFrame(doc, 35);
  assert.equal(hit?.entry.scene.id, "c");
  assert.equal(hit?.local, 5);
});

test("scene file: export → import round trip remaps ids and keeps symbols", async () => {
  const { buildSceneFile, parseSceneFile, remapSceneFile } = await import("../src/io/sceneFile");
  const { mkSymbol, mkSymbolInstance } = await import("../src/model/factory");
  const doc = makeDoc({ name: "F", w: 400, h: 300, fps: 24 });
  const sym = mkSymbol("Ball", "graphic");
  sym.layers[0].keys[0].objs = [mkRect(0, 0, 20, 20)];
  doc.symbols = { [sym.id]: sym };
  const inst = mkSymbolInstance(50, 50, sym.id);
  const scene = { id: "sc", name: "Orig", layers: [{ ...mkLayer("L", "normal", 5), keys: [mkKeyframe(0, 5, [inst])] }] };
  doc.scenes = [scene];
  doc.activeSceneId = "sc";

  const file = buildSceneFile(doc, scene);
  assert.equal(file.symbols[sym.id]?.name, "Ball", "referenced symbol travels with the scene");
  assert.equal(file.scene.layers[0].keys[0].objs.length, 1);

  const parsed = parseSceneFile(JSON.stringify(file));
  const target = makeDoc({ name: "T", w: 400, h: 300, fps: 12 });
  const { scene: imported, symbols } = remapSceneFile(target, parsed);
  assert.notEqual(imported.id, "sc");
  const importedInst = imported.layers[0].keys[0].objs[0];
  const importedSymIds = Object.keys(symbols);
  assert.equal(importedSymIds.length, 1);
  assert.ok(importedSymIds.includes((importedInst as { symbolId: string }).symbolId), "instance points at the imported copy");
  assert.notEqual((importedInst as { symbolId: string }).symbolId, sym.id, "ids are fresh");
  assert.throws(() => parseSceneFile("{}"), /Not an AniStudio scene file/);
});

test("migration: the retired \u201cwebgl\u201d target becomes html5 instead of a fake renderer", () => {
  const doc = makeDoc();
  (doc as unknown as { target: string }).target = "webgl";
  const { doc: out, warnings } = migrateDoc(doc);
  assert.equal(out.target, "html5");
  assert.ok(warnings.some((w) => /webgl/i.test(w)), "the user is told the target was never real");
});
