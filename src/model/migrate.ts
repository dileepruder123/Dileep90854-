// Versioned document migration + validation + missing-asset detection.
// Pure functions (no DOM) so they are unit-testable in Node.

import type { Doc, Layer, Scene } from "./types";
import { mkLayer, uid } from "./factory";

export interface ValidationIssue {
  level: "error" | "warning";
  where: string;
  message: string;
}

export interface MissingAsset {
  kind: "bitmap" | "symbol" | "sound";
  id: string; // referenced id
  where: string; // human-readable location
}

export interface MigrationResult {
  doc: Doc;
  fromVersion: number;
  warnings: string[];
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function fixLayer(l: Layer, where: string, warnings: string[]): Layer {
  if (!isObj(l) || typeof (l as Layer).id !== "string") {
    warnings.push(`${where}: dropped invalid layer`);
    return mkLayer("Layer", "normal", 1);
  }
  l.clips ??= [];
  if (!Array.isArray(l.keys)) l.keys = [];
  for (const k of l.keys) {
    if (typeof k.start !== "number" || typeof k.len !== "number" || k.len < 1) {
      warnings.push(`${where}: dropped invalid keyframe on "${l.name}"`);
      continue;
    }
    k.objs ??= [];
    k.tween ??= null;
    k.label ??= "";
    k.action ??= "";
  }
  l.keys = l.keys.filter((k) => typeof k.start === "number" && typeof k.len === "number" && k.len >= 1);
  return l;
}

function fixScene(s: Scene, warnings: string[]): Scene {
  if (!isObj(s) || typeof s.id !== "string") {
    warnings.push("Dropped invalid scene");
    return { id: uid("scene"), name: "Scene", layers: [mkLayer("Layer 1", "normal", 1)] };
  }
  if (!Array.isArray(s.layers) || !s.layers.length) s.layers = [mkLayer("Layer 1", "normal", 1)];
  s.layers = s.layers.map((l) => fixLayer(l, `Scene "${s.name ?? s.id}"`, warnings));
  s.name = typeof s.name === "string" && s.name.trim() ? s.name : "Scene";
  return s;
}

/** Upgrade any parsed .anistudio document to the current version (v2). */
export function migrateDoc(raw: Doc): MigrationResult {
  const warnings: string[] = [];
  const fromVersion = typeof raw.v === "number" ? raw.v : 1;
  const d = raw as Doc & Record<string, unknown>;

  if (!Array.isArray(d.layers)) d.layers = [];
  d.layers = d.layers.map((l) => fixLayer(l, "Main timeline", warnings));
  if (!d.layers.length) {
    d.layers = [mkLayer("Layer 1", "normal", 1)];
    warnings.push("Document had no layers; created a default layer.");
  }
  d.symbols ??= {};
  for (const s of Object.values(d.symbols)) {
    if (!Array.isArray(s.layers) || !s.layers.length) s.layers = [mkLayer("Layer 1", "normal", 1)];
    s.layers = s.layers.map((l) => fixLayer(l, `Symbol "${s.name}"`, warnings));
  }
  d.media ??= {};
  d.guides ??= [];
  d.swatches ??= ["#000000", "#ffffff", "#ff5f56", "#ffbd2e", "#3ddc97", "#4f80ff"];
  d.grid ??= { size: 40, color: "#888888" };
  d.target ??= "html5";
  if ((d.target as string) === "webgl") {
    // older builds offered a "WebGL" target that always used the Canvas 2D renderer.
    d.target = "html5";
    if (Array.isArray(warnings)) warnings.push("Document target \"webgl\" was never a real renderer; reset to HTML5 Canvas.");
  }
  d.bg ??= "#ffffff";
  if (typeof d.w !== "number" || d.w < 1) { d.w = 1280; warnings.push("Invalid width reset to 1280."); }
  if (typeof d.h !== "number" || d.h < 1) { d.h = 720; warnings.push("Invalid height reset to 720."); }
  if (typeof d.fps !== "number" || d.fps < 1) { d.fps = 24; warnings.push("Invalid fps reset to 24."); }
  d.name = typeof d.name === "string" && d.name.trim() ? d.name : "Untitled";
  d.id = typeof d.id === "string" && d.id ? d.id : uid("d");

  // Scenes: normalise (legacy docs keep layers as Scene 1 — handled by scenes.ts too).
  if (d.scenes !== undefined && !Array.isArray(d.scenes)) {
    warnings.push("Scenes field was invalid; ignored.");
    d.scenes = undefined;
  }
  if (Array.isArray(d.scenes)) d.scenes = d.scenes.map((s) => fixScene(s, warnings));

  // v2 defaults (only when upgrading or when absent).
  const now = new Date().toISOString();
  d.meta ??= {
    units: "px", resolution: 72, transparent: false, orientation: d.w >= d.h ? "landscape" : "portrait",
    loop: true, defaultLayerType: "normal", defaultSymbolType: "movieclip",
    exportScale: 1, colorProfile: "sRGB", createdAt: now, modifiedAt: now, author: "",
  };
  d.camera ??= { x: d.w / 2, y: d.h / 2, zoom: 1, rot: 0 };
  d.rig ??= { bones: [], poses: [], ikTargetBoneId: null, ikTarget: { x: 0, y: 0 } };
  d.scripts ??= {};
  d.presets ??= [];
  d.exportProfiles ??= [];
  d.workArea ??= null;
  d.v = 2;
  if (fromVersion < 2) warnings.push(`Migrated document from v${fromVersion} to v2 (all v1 data preserved).`);
  return { doc: d as Doc, fromVersion, warnings };
}

/** Structural validation. Errors block saving; warnings are advisory. */
export function validateDoc(doc: Doc): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!doc.name?.trim()) issues.push({ level: "error", where: "Document", message: "Document has no name." });
  if (!(doc.w >= 16 && doc.w <= 8192)) issues.push({ level: "error", where: "Document", message: `Width ${doc.w} is outside 16–8192 px.` });
  if (!(doc.h >= 16 && doc.h <= 8192)) issues.push({ level: "error", where: "Document", message: `Height ${doc.h} is outside 16–8192 px.` });
  if (!(doc.fps >= 1 && doc.fps <= 120)) issues.push({ level: "error", where: "Document", message: `Frame rate ${doc.fps} is outside 1–120 fps.` });
  const checkLayers = (layers: Layer[], where: string) => {
    if (!layers.length) issues.push({ level: "error", where, message: "No layers." });
    const ids = new Set<string>();
    for (const l of layers) {
      if (ids.has(l.id)) issues.push({ level: "warning", where, message: `Duplicate layer id on "${l.name}".` });
      ids.add(l.id);
      for (const k of l.keys) {
        if (k.len < 1) issues.push({ level: "error", where: `Layer "${l.name}"`, message: `Keyframe at frame ${k.start} has length < 1.` });
        if (k.tween && !k.objs.length) issues.push({ level: "warning", where: `Layer "${l.name}"`, message: `Tween on empty keyframe at frame ${k.start} does nothing.` });
      }
    }
  };
  checkLayers(doc.layers, "Main timeline");
  for (const s of doc.scenes ?? []) checkLayers(s.layers, `Scene "${s.name}"`);
  for (const sym of Object.values(doc.symbols)) checkLayers(sym.layers, `Symbol "${sym.name}"`);
  for (const m of missingAssets(doc)) {
    issues.push({ level: "warning", where: m.where, message: `Missing ${m.kind} asset "${m.id}".` });
  }
  return issues;
}

/** Find bitmap/symbol/sound references that point at nothing. */
export function missingAssets(doc: Doc): MissingAsset[] {
  const out: MissingAsset[] = [];
  const scan = (layers: Layer[], where: string) => {
    for (const l of layers) {
      for (const c of l.clips ?? []) {
        if (!doc.media[c.soundId]) out.push({ kind: "sound", id: c.soundId, where: `${where} / ${l.name}` });
      }
      for (const k of l.keys) {
        for (const o of k.objs) {
          if (o.kind === "bitmap" && !doc.media[o.assetId]) out.push({ kind: "bitmap", id: o.assetId, where: `${where} / ${l.name}` });
          if (o.kind === "symbol" && !doc.symbols[o.symbolId]) out.push({ kind: "symbol", id: o.symbolId, where: `${where} / ${l.name}` });
        }
      }
    }
  };
  scan(doc.layers, "Main timeline");
  for (const s of doc.scenes ?? []) scan(s.layers, `Scene "${s.name}"`);
  for (const sym of Object.values(doc.symbols)) scan(sym.layers, `Symbol "${sym.name}"`);
  return out;
}
