import * as A from "./actions";
import {
  activeLayer, copyScene, curLength, downloadSceneFile, getState, importSceneFromJSON, nextScene, pasteScene,
  playSequence, prevScene, set, toast, WORKSPACES, type ToolId,
} from "./store";
import { keyAt } from "./engine/timeline";
import { loadDocument } from "./store";
import {
  backupProjectFile, parseProject, saveAsProjectFile,
  saveCopyProjectFile, saveProjectFile,
} from "./io/project";
import * as P from "./advanced";

export interface Cmd {
  id: string;
  label: string;
  cat: string;
  key?: string;
  alt?: string[];
  run: () => void;
}

export function pickFile(accept: string, cb: (f: File) => void, multiple = false) {
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = accept;
  inp.multiple = multiple;
  inp.onchange = () => Array.from(inp.files ?? []).forEach(cb);
  inp.click();
}

export async function openFileObject(f: File) {
  try {
    const doc = await parseProject(await f.text());
    loadDocument(doc);
    toast(`Opened ${doc.name}`);
  } catch (e) {
    toast((e as Error).message);
  }
}

export function saveDoc() {
  const s = getState();
  saveProjectFile(s.doc);
  set({ savedDoc: s.doc });
  toast("Project saved");
}

export function importFile(f: File) {
  if (f.type.startsWith("audio/")) void A.importAudio(f, true);
  else if (f.name.endsWith(".anistudio")) void openFileObject(f);
  else void A.importImage(f, true);
}

const tool = (id: ToolId, label: string, key: string): Cmd => ({ id: "tool." + id, label, cat: "Tools", key, run: () => A.setTool(id) });
const toggleShow = (k: keyof ReturnType<typeof getState>["show"]) => () => set((s) => ({ show: { ...s.show, [k]: !s.show[k] } }));
const togglePanel = (k: "showTimeline" | "showRight" | "showTools" | "showPanel2") => () => set((s) => ({ ws: { ...s.ws, [k]: !s.ws[k] } }));

export const togglePlay = () => {
  const s = getState();
  if (!s.playing && s.frame >= curLength(s) - 1 && !s.loop) A.setFrame(0);
  set({ playing: !s.playing });
};

function openTab(tab: "motion" | "rig" | "camera" | "frames" | "filters" | "scripts" | "trace" | "a11y" | "diagnostics") {
  set((s) => ({ ws: { ...s.ws, showRight: true, showPanel2: true, tab2: tab } }));
}

function saveAs() {
  const s = getState();
  const name = window.prompt("Save project as", s.doc.name);
  if (name === null) return;
  const clean = name.trim();
  if (!clean) return;
  const doc = { ...s.doc, name: clean };
  set({ doc });
  saveAsProjectFile(doc, clean);
  set({ savedDoc: getState().doc });
  toast(`Saved as ${clean}`);
}

function exportActiveScene() {
  downloadSceneFile();
}

async function importSceneFile(f: File) {
  importSceneFromJSON(await f.text(), f.name);
}

function keyAllProps() {
  for (const t of P.propTracks()) P.setPropKey(t.prop);
  toast("Keyed all visible properties at the playhead.");
}


/** Keyframe under the playhead in the active layer (for label/comment/marker commands). */
function currentFrameKey() {
  const s = getState();
  const layer = activeLayer(s);
  if (!layer || layer.type === "audio") return null;
  return keyAt(layer, s.frame) ?? null;
}

export const COMMANDS: Cmd[] = [
  // File
  { id: "file.start", label: "New / Start Screen…", cat: "File", key: "Ctrl+N", run: () => set({ screen: "start", playing: false }) },
  { id: "file.open", label: "Open…", cat: "File", key: "Ctrl+O", run: () => pickFile(".anistudio,application/json", (f) => void openFileObject(f)) },
  { id: "file.save", label: "Save", cat: "File", key: "Ctrl+S", run: saveDoc },
  { id: "file.export", label: "Export…", cat: "File", key: "Ctrl+Shift+E", run: () => set({ modal: "export" }) },
  { id: "file.import", label: "Import to Stage…", cat: "File", key: "Ctrl+R", run: () => pickFile("image/*,audio/*", importFile, true) },
  { id: "file.importLib", label: "Import to Library…", cat: "File", run: () => pickFile("image/*,audio/*", (f) => (f.type.startsWith("audio/") ? void A.importAudio(f, false) : void A.importImage(f, false)), true) },
  { id: "file.docSettings", label: "Document Settings…", cat: "File", key: "Ctrl+J", run: () => set({ modal: "docSettings" }) },
  { id: "file.saveAs", label: "Save As…", cat: "File", key: "Ctrl+Shift+S", run: saveAs },
  { id: "file.saveCopy", label: "Save a Copy…", cat: "File", run: () => { saveCopyProjectFile(getState().doc); toast("Copy downloaded"); } },
  { id: "file.history", label: "Version History…", cat: "File", run: () => set({ modal: "history" }) },
  { id: "file.validate", label: "Validate Project…", cat: "File", run: () => set({ modal: "validate" }) },
  { id: "file.backup", label: "Download Backup", cat: "File", run: () => { backupProjectFile(getState().doc); toast("Backup downloaded"); } },
  { id: "file.importScene", label: "Import Scene…", cat: "File", run: () => pickFile(".scene,.json,application/json", (f) => void importSceneFile(f)) },
  { id: "file.exportScene", label: "Export Scene…", cat: "File", run: exportActiveScene },
  { id: "scene.copy", label: "Copy Scene", cat: "Scenes", run: () => copyScene() },
  { id: "scene.paste", label: "Paste Scene", cat: "Scenes", run: pasteScene },
  { id: "scene.next", label: "Next Scene", cat: "Scenes", run: nextScene },
  { id: "scene.prev", label: "Previous Scene", cat: "Scenes", run: prevScene },
  { id: "scene.playSequence", label: "Play Scene Sequence", cat: "Scenes", run: playSequence },
  { id: "file.exportScene", label: "Export Active Scene…", cat: "File", run: exportActiveScene },
  // Edit
  { id: "edit.undo", label: "Undo", cat: "Edit", key: "Ctrl+Z", run: A.undo },
  { id: "edit.redo", label: "Redo", cat: "Edit", key: "Ctrl+Y", alt: ["Ctrl+Shift+Z"], run: A.redo },
  { id: "edit.cut", label: "Cut", cat: "Edit", key: "Ctrl+X", run: A.cutSelected },
  { id: "edit.copy", label: "Copy", cat: "Edit", key: "Ctrl+C", run: A.copySelected },
  { id: "edit.paste", label: "Paste", cat: "Edit", key: "Ctrl+V", run: () => A.pasteObjs(false) },
  { id: "edit.pasteInPlace", label: "Paste in Place", cat: "Edit", key: "Ctrl+Shift+V", run: () => A.pasteObjs(true) },
  { id: "edit.duplicate", label: "Duplicate", cat: "Edit", key: "Ctrl+D", run: A.duplicateSelected },
  { id: "edit.delete", label: "Delete", cat: "Edit", key: "Delete", alt: ["Backspace"], run: A.deleteSelected },
  { id: "edit.selectAll", label: "Select All", cat: "Edit", key: "Ctrl+A", run: A.selectAll },
  { id: "edit.selectInvert", label: "Invert Selection", cat: "Edit", key: "Ctrl+Shift+I", run: A.invertSelection },
  { id: "edit.selectSimilar", label: "Select Similar", cat: "Edit", key: "Alt+Shift+S", run: A.selectSimilar },
  { id: "edit.selectLayer", label: "Select All in Active Layer", cat: "Edit", key: "Ctrl+Alt+A", run: () => A.selectAllOnActiveLayer(false) },
  { id: "edit.selectShapes", label: "Select All Shapes", cat: "Edit", run: () => A.selectByKind("shape") },
  { id: "edit.selectPaths", label: "Select All Paths", cat: "Edit", run: () => A.selectByKind("path") },
  { id: "edit.selectText", label: "Select All Text", cat: "Edit", run: () => A.selectByKind("text") },
  { id: "edit.selectBitmaps", label: "Select All Bitmaps", cat: "Edit", run: () => A.selectByKind("bitmap") },
  { id: "edit.selectSymbols", label: "Select All Symbols", cat: "Edit", run: () => A.selectByKind("symbol") },
  { id: "edit.deselect", label: "Deselect All", cat: "Edit", key: "Ctrl+Shift+A", run: A.deselect },
  { id: "edit.shortcuts", label: "Keyboard Shortcuts…", cat: "Edit", key: "Ctrl+Alt+K", run: () => set({ modal: "shortcuts" }) },
  { id: "edit.prefs", label: "Preferences…", cat: "Edit", key: "Ctrl+,", run: () => set({ modal: "prefs" }) },
  { id: "nudge.left", label: "Nudge Left", cat: "Edit", key: "ArrowLeft", run: () => A.nudge(-1, 0) },
  { id: "nudge.right", label: "Nudge Right", cat: "Edit", key: "ArrowRight", run: () => A.nudge(1, 0) },
  { id: "nudge.up", label: "Nudge Up", cat: "Edit", key: "ArrowUp", run: () => A.nudge(0, -1) },
  { id: "nudge.down", label: "Nudge Down", cat: "Edit", key: "ArrowDown", run: () => A.nudge(0, 1) },
  { id: "nudge.left10", label: "Nudge Left ×10", cat: "Edit", key: "Shift+ArrowLeft", run: () => A.nudge(-10, 0) },
  { id: "nudge.right10", label: "Nudge Right ×10", cat: "Edit", key: "Shift+ArrowRight", run: () => A.nudge(10, 0) },
  { id: "nudge.up10", label: "Nudge Up ×10", cat: "Edit", key: "Shift+ArrowUp", run: () => A.nudge(0, -10) },
  { id: "nudge.down10", label: "Nudge Down ×10", cat: "Edit", key: "Shift+ArrowDown", run: () => A.nudge(0, 10) },
  // Modify
  { id: "mod.convert", label: "Convert to Symbol…", cat: "Modify", key: "F8", run: () => (getState().selIds.length ? set({ modal: "convert" }) : toast("Select something to convert first")) },
  { id: "mod.breakApart", label: "Break Apart", cat: "Modify", key: "Ctrl+B", run: A.breakApart },
  { id: "mod.group", label: "Group", cat: "Modify", key: "Ctrl+G", run: A.groupSelection },
  { id: "mod.ungroup", label: "Ungroup", cat: "Modify", key: "Ctrl+Shift+G", run: A.ungroupSelection },
  { id: "mod.pasteAttributes", label: "Paste Attributes", cat: "Modify", key: "Ctrl+Alt+Shift+V", run: A.pasteAttributes },
  { id: "mod.joinPaths", label: "Join Paths", cat: "Modify", run: A.joinSelectedPaths },
  { id: "mod.splitPath", label: "Split Path", cat: "Modify", run: A.splitSelectedPath },
  { id: "mod.simplifyPath", label: "Simplify Path", cat: "Modify", run: () => A.simplifySelectedPath() },
  { id: "mod.smoothPath", label: "Smooth Path", cat: "Modify", run: A.smoothSelectedPath },
  { id: "mod.straightenPath", label: "Straighten Path", cat: "Modify", run: A.straightenSelectedPath },
  { id: "mod.optimizePath", label: "Optimise Path", cat: "Modify", run: A.optimizeSelectedPath },
  { id: "mod.closePath", label: "Open/Close Path", cat: "Modify", run: A.togglePathClosed },
  { id: "mod.spiral", label: "Insert Spiral", cat: "Insert", run: () => A.addSpiral() },
  { id: "mod.textOnPath", label: "Text on Path", cat: "Modify", run: A.textOnPath },
  { id: "mod.detachText", label: "Detach Text from Path", cat: "Modify", run: A.detachTextFromPath },
  { id: "mod.textBox", label: "Area Text (wrap 240px)", cat: "Modify", run: () => A.setTextBoxWidth(240) },
  { id: "mod.front", label: "Bring to Front", cat: "Modify", key: "Ctrl+Shift+ArrowUp", run: () => A.arrange("front") },
  { id: "mod.forward", label: "Bring Forward", cat: "Modify", key: "Ctrl+ArrowUp", run: () => A.arrange("forward") },
  { id: "mod.backward", label: "Send Backward", cat: "Modify", key: "Ctrl+ArrowDown", run: () => A.arrange("backward") },
  { id: "mod.back", label: "Send to Back", cat: "Modify", key: "Ctrl+Shift+ArrowDown", run: () => A.arrange("back") },
  { id: "mod.union", label: "Combine: Union", cat: "Modify", key: "Ctrl+Alt+U", run: () => A.combineShapes("union") },
  { id: "mod.subtract", label: "Combine: Subtract", cat: "Modify", run: () => A.combineShapes("subtract") },
  { id: "mod.intersect", label: "Combine: Intersect", cat: "Modify", run: () => A.combineShapes("intersect") },
  { id: "mod.exclude", label: "Combine: Exclude Overlap", cat: "Modify", run: () => A.combineShapes("exclude") },
  { id: "mod.strokeToFill", label: "Convert Lines to Fills", cat: "Modify", key: "Ctrl+Alt+Shift+L", run: A.strokeToFill },
  { id: "mod.expandFill", label: "Expand Fill by 4 px", cat: "Modify", run: () => A.expandFillSelection(4) },
  { id: "mod.contractFill", label: "Contract Fill by 4 px", cat: "Modify", run: () => A.expandFillSelection(-4) },
  { id: "mod.mergeDrawing", label: "Merge Drawing Mode", cat: "Modify", run: () => A.setMergeDrawing(!A.isMergeDrawing()) },
  { id: "mod.addWarp", label: "Add Warp Mesh", cat: "Modify", run: () => P.addWarp(3, 3) },
  { id: "mod.warpEdit", label: "Edit Warp Mesh", cat: "Modify", run: P.toggleWarpEdit },
  { id: "mod.resetWarp", label: "Reset Warp", cat: "Modify", run: P.resetWarp },
  { id: "mod.removeWarp", label: "Remove Warp", cat: "Modify", run: P.removeWarp },
  { id: "mod.bindSkin", label: "Bind Soft Skin", cat: "Modify", run: () => P.bindSoftSkin() },
  { id: "mod.smoothSkin", label: "Smooth Skin Weights", cat: "Modify", run: () => P.smoothSoftSkin(2) },
  { id: "mod.unbindSkin", label: "Unbind Soft Skin", cat: "Modify", run: P.unbindSoftSkin },
  { id: "mod.weightPaint", label: "Paint Skin Weights", cat: "Modify", run: P.toggleWeightPaint },
  { id: "mod.mouthShapes", label: "Create Mouth Symbols", cat: "Modify", run: P.createMouthSymbols },
  { id: "mod.lipAnalyse", label: "Analyse Audio for Lip Sync", cat: "Modify", run: () => P.lipSyncAnalyse() },
  { id: "mod.lipGenerate", label: "Generate Lip Sync Layer", cat: "Modify", run: () => P.lipSyncGenerate() },
  { id: "mod.lipClear", label: "Remove Lip Sync Layer", cat: "Modify", run: P.clearLipSync },
  { id: "mod.flipH", label: "Flip Horizontal", cat: "Modify", run: () => A.flip("h") },
  { id: "mod.flipV", label: "Flip Vertical", cat: "Modify", run: () => A.flip("v") },
  // Insert / timeline
  { id: "ins.newSymbol", label: "New Symbol…", cat: "Insert", key: "Ctrl+F8", run: () => set({ modal: "newSymbol" }) },
  { id: "ins.layer", label: "New Layer", cat: "Timeline", key: "Ctrl+Shift+N", run: () => A.addLayer("normal") },
  { id: "ins.camera", label: "New Camera Layer", cat: "Timeline", run: () => void P.ensureCameraLayer() },
  { id: "ins.bone", label: "Add Bone", cat: "Character", run: P.addRootBone },
  { id: "ins.audioLayer", label: "New Audio Layer", cat: "Timeline", run: () => A.addLayer("audio") },
  { id: "tl.frame", label: "Insert Frame", cat: "Timeline", key: "F5", run: A.insertFrame },
  { id: "tl.removeFrame", label: "Remove Frames", cat: "Timeline", key: "Shift+F5", run: A.removeFrame },
  { id: "tl.key", label: "Insert Keyframe", cat: "Timeline", key: "F6", run: () => A.insertKey(false) },
  { id: "tl.blank", label: "Insert Blank Keyframe", cat: "Timeline", key: "F7", run: () => A.insertKey(true) },
  { id: "tl.clearKey", label: "Clear Keyframe", cat: "Timeline", key: "Shift+F6", run: A.clearKey },
  { id: "tl.motion", label: "Create Motion Tween", cat: "Timeline", run: () => A.addTween("motion") },
  { id: "tl.shape", label: "Create Shape Tween", cat: "Timeline", run: () => A.addTween("shape") },
  { id: "tl.classic", label: "Create Classic Tween", cat: "Timeline", run: P.addClassicTween },
  { id: "tl.removeTween", label: "Remove Tween", cat: "Timeline", run: A.removeTween },
  { id: "tl.propKey", label: "Key Selected Property Values", cat: "Timeline", run: keyAllProps },
  { id: "tl.bake", label: "Convert Tween to Frame-by-Frame", cat: "Timeline", run: A.convertTweenToFrames },
  { id: "tl.reverse", label: "Reverse Frames", cat: "Timeline", run: A.reverseFrames },
  { id: "tl.linearCurve", label: "Linearize Property Curve", cat: "Timeline", run: () => P.linearizePropTrack(P.propTracks().find((t) => t.keys.length)?.prop ?? "x") },
  { id: "tl.smoothCurve", label: "Smooth Property Curve", cat: "Timeline", run: () => P.smoothPropTrack(P.propTracks().find((t) => t.keys.length)?.prop ?? "x") },
  { id: "tl.autoHints", label: "Auto-Generate Shape Hints", cat: "Timeline", run: () => P.autoShapeHints(4) },
  { id: "tl.copyFrames", label: "Copy Frames", cat: "Timeline", key: "Ctrl+Alt+C", run: () => A.copyFrames(false) },
  { id: "tl.cutFrames", label: "Cut Frames", cat: "Timeline", key: "Ctrl+Alt+X", run: () => A.copyFrames(true) },
  { id: "tl.pasteFrames", label: "Paste Frames", cat: "Timeline", key: "Ctrl+Alt+V", run: A.pasteFrames },
  { id: "tl.onion", label: "Onion Skin", cat: "Timeline", key: "Alt+O", run: () => set((s) => ({ onion: { ...s.onion, on: !s.onion.on } })) },
  { id: "tl.onionOutline", label: "Onion Skin Outlines", cat: "Timeline", run: () => set((s) => ({ onion: { ...s.onion, outline: !s.onion.outline } })) },
  { id: "tl.onionScope", label: "Onion Skin: Selected Layers Only", cat: "Timeline", run: () => set((s) => ({ onionMode: s.onionMode === "selected" ? "all" : "selected" })) },
  { id: "tl.frameLabel", label: "Frame Label…", cat: "Timeline", run: () => {
    const kf = currentFrameKey();
    if (!kf) return;
    const next = window.prompt("Frame label (used by gotoFrame / actions)", kf.label ?? "");
    if (next !== null) A.setFrameMeta({ label: next.trim() });
  } },
  { id: "tl.frameComment", label: "Frame Comment…", cat: "Timeline", run: () => {
    const kf = currentFrameKey();
    if (!kf) return;
    const next = window.prompt("Frame comment", kf.comment ?? "");
    if (next !== null) A.setFrameMeta({ comment: next });
  } },
  { id: "tl.frameMarker", label: "Cycle Frame Marker Colour", cat: "Timeline", run: () => {
    const kf = currentFrameKey();
    if (!kf) return;
    const cycle = [null, "#ff5f56", "#ffbd2e", "#27c93f", "#4b9bff", "#b06bff"];
    const idx = cycle.indexOf(kf.marker ?? null);
    A.setFrameMeta({ marker: cycle[(idx + 1) % cycle.length] });
  } },
  { id: "tl.workArea", label: "Set Work Area from Selection", cat: "Timeline", run: () => {
    const s = getState();
    if (s.selFrames) P.setWorkArea(s.selFrames.f0, s.selFrames.f1);
    else toast("Select frames first");
  } },
  { id: "tl.clearWorkArea", label: "Clear Work Area", cat: "Timeline", run: P.clearWorkArea },
  // Control
  { id: "ctl.play", label: "Play / Pause", cat: "Control", key: "Enter", run: togglePlay },
  { id: "ctl.prev", label: "Previous Frame", cat: "Control", key: ",", run: () => A.stepFrame(-1) },
  { id: "ctl.next", label: "Next Frame", cat: "Control", key: ".", run: () => A.stepFrame(1) },
  { id: "ctl.first", label: "Go to First Frame", cat: "Control", key: "Home", run: () => A.setFrame(0) },
  { id: "ctl.last", label: "Go to Last Frame", cat: "Control", key: "End", run: A.gotoEnd },
  { id: "ctl.loop", label: "Loop Playback", cat: "Control", run: () => set((s) => ({ loop: !s.loop })) },
  { id: "ctl.mute", label: "Mute Audio", cat: "Control", run: () => set((s) => ({ mute: !s.mute })) },
  { id: "ctl.test", label: "Test Movie", cat: "Control", key: "Ctrl+Enter", run: () => set({ modal: "testMovie", playing: false }) },
  // View
  { id: "view.zoomIn", label: "Zoom In", cat: "View", key: "Ctrl+=", alt: ["Ctrl++"], run: () => A.zoomBy(1.25) },
  { id: "view.zoomOut", label: "Zoom Out", cat: "View", key: "Ctrl+-", run: () => A.zoomBy(0.8) },
  { id: "view.fit", label: "Fit Stage in Window", cat: "View", key: "Ctrl+0", run: A.fitView },
  { id: "view.fitSelection", label: "Fit Selection in Window", cat: "View", key: "Ctrl+2", run: A.fitSelectionView },
  { id: "view.center", label: "Centre Stage", cat: "View", run: A.centerStage },
  { id: "view.outlineView", label: "Outline (Wireframe) View", cat: "View", key: "Ctrl+Shift+Y", run: A.toggleOutlineView },
  { id: "view.guideLock", label: "Lock Guides", cat: "View", run: A.toggleGuideLock },
  { id: "view.100", label: "Zoom to 100%", cat: "View", key: "Ctrl+1", run: () => A.setZoom(1) },
  { id: "view.rulers", label: "Rulers", cat: "View", key: "Ctrl+Shift+R", run: toggleShow("rulers") },
  { id: "view.grid", label: "Show Grid", cat: "View", key: "Ctrl+'", run: toggleShow("grid") },
  { id: "view.snapGrid", label: "Snap to Grid", cat: "View", key: "Ctrl+Shift+'", run: toggleShow("snapGrid") },
  { id: "view.guides", label: "Show Guides", cat: "View", key: "Ctrl+;", run: toggleShow("guides") },
  { id: "view.snapGuides", label: "Snap to Guides", cat: "View", run: toggleShow("snapGuides") },
  { id: "view.snapObjects", label: "Snap to Objects", cat: "View", run: toggleShow("snapObjects") },
  { id: "view.clearGuides", label: "Clear Guides", cat: "View", run: A.clearGuides },
  { id: "view.camera", label: "Camera Frame", cat: "View", run: toggleShow("camera") },
  { id: "view.bones", label: "Skeleton Overlay", cat: "View", run: toggleShow("bones") },
  { id: "view.safe", label: "Safe Areas", cat: "View", run: toggleShow("safe") },
  // Window
  { id: "win.timeline", label: "Timeline", cat: "Window", key: "Ctrl+Alt+T", run: togglePanel("showTimeline") },
  { id: "win.right", label: "Side Panels", cat: "Window", run: togglePanel("showRight") },
  { id: "win.tools", label: "Tools", cat: "Window", run: togglePanel("showTools") },
  { id: "win.panel2", label: "Color / History Panel", cat: "Window", run: togglePanel("showPanel2") },
  { id: "win.library", label: "Library", cat: "Window", key: "Ctrl+L", run: () => set((s) => ({ ws: { ...s.ws, showRight: true, tab1: "library" } })) },
  { id: "win.properties", label: "Properties", cat: "Window", key: "Ctrl+F3", run: () => set((s) => ({ ws: { ...s.ws, showRight: true, tab1: "properties" } })) },
  { id: "win.motion", label: "Motion Editor", cat: "Window", run: () => openTab("motion") },
  { id: "win.rig", label: "Rigging", cat: "Window", run: () => openTab("rig") },
  { id: "win.camera", label: "Camera", cat: "Window", run: () => openTab("camera") },
  { id: "win.frames", label: "Frame Picker", cat: "Window", run: () => openTab("frames") },
  { id: "win.filters", label: "Filters", cat: "Window", run: () => openTab("filters") },
  { id: "win.scripts", label: "Scripts", cat: "Window", run: () => openTab("scripts") },
  { id: "win.diagnostics", label: "Diagnostics", cat: "Window", key: "Ctrl+Alt+D", run: () => openTab("diagnostics") },
  { id: "win.trace", label: "Image Trace", cat: "Window", run: () => openTab("trace") },
  { id: "win.a11y", label: "Accessibility", cat: "Window", run: () => openTab("a11y") },
  { id: "help.about", label: "About Animation Studio", cat: "Help", run: () => set({ modal: "about" }) },
  // Tools
  tool("select", "Selection Tool", "V"),
  tool("subselect", "Subselection Tool", "A"),
  tool("transform", "Free Transform Tool", "Q"),
  tool("lasso", "Lasso Tool", "L"),
tool("polylasso", "Polygon Lasso Tool", "Shift+L"),
tool("pivot", "Pivot Tool", "Shift+Y"),
tool("bitmapselect", "Bitmap Selection Tool", "Shift+B"),
  tool("pen", "Pen Tool", "P"),
  tool("pencil", "Pencil Tool", "Y"),
  tool("brush", "Brush Tool", "B"),
  tool("line", "Line Tool", "N"),
  tool("rect", "Rectangle Tool", "R"),
  tool("oval", "Oval Tool", "O"),
  tool("star", "PolyStar Tool", "G"),
  tool("text", "Text Tool", "T"),
  tool("bucket", "Paint Bucket Tool", "K"),
  tool("ink", "Ink Bottle Tool", "S"),
  tool("eyedropper", "Eyedropper Tool", "I"),
  tool("eraser", "Eraser Tool", "E"),
  tool("hand", "Hand Tool", "H"),
  tool("zoom", "Zoom Tool", "Z"),
];

export const WORKSPACE_NAMES = Object.keys(WORKSPACES);
export function applyWorkspace(name: string) {
  set({ ws: { ...WORKSPACES[name] }, wsName: name });
}

const byId = new Map(COMMANDS.map((c) => [c.id, c]));
export const getCmd = (id: string) => byId.get(id);

export function comboFor(cmd: Cmd, overrides: Record<string, string>): string {
  return cmd.id in overrides ? overrides[cmd.id] : cmd.key ?? "";
}
export function runCmd(id: string) {
  byId.get(id)?.run();
}

export function eventCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let k = e.key;
  if (k === " ") k = "Space";
  if (k.length === 1) k = k.toUpperCase();
  if (["Control", "Shift", "Alt", "Meta"].includes(k)) return "";
  parts.push(k);
  return parts.join("+");
}

export function findCmd(combo: string, overrides: Record<string, string>): Cmd | undefined {
  // Browsers report Shift+' as '"' etc.; also try a shift-less variant for symbol keys
  const variants = [combo];
  if (combo.endsWith('+"')) variants.push(combo.replace('"', "'"));
  if (combo === "Ctrl+Shift++") variants.push("Ctrl++");
  for (const c of COMMANDS) {
    const main = comboFor(c, overrides);
    if (main && variants.includes(main)) return c;
    if (c.alt && !(c.id in overrides) && c.alt.some((a) => variants.includes(a))) return c;
  }
  return undefined;
}

export function shortcutLabel(id: string, overrides: Record<string, string>): string {
  const c = byId.get(id);
  return c ? comboFor(c, overrides) : "";
}
