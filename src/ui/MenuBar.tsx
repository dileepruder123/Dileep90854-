import { useEffect, useRef, useState } from "react";
import { Clapperboard, Download, Redo2, Save, Undo2 } from "lucide-react";
import { getState, set, useStore, isDirty } from "../store";
import { applyWorkspace as applyBuiltinWorkspace, COMMANDS, comboFor, runCmd, WORKSPACE_NAMES } from "../commands";
import { applyWorkspace, deleteWorkspace, saveWorkspace, workspaceNames } from "../completion";
import { cx, IconBtn } from "./common";
import { usePrefs } from "../prefs";

interface MI {
  cmd?: string;
  label?: string;
  onClick?: () => void;
  sep?: boolean;
  checked?: boolean;
  disabled?: boolean;
}

export default function MenuBar() {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const show = useStore((s) => s.show);
  const ws = useStore((s) => s.ws);
  const wsName = useStore((s) => s.wsName);
  const onion = useStore((s) => s.onion);
  const onionScope = useStore((s) => s.onionMode);
  const loop = useStore((s) => s.loop);
  const mute = useStore((s) => s.mute);
  const overrides = useStore((s) => s.shortcuts);
  const histIdx = useStore((s) => s.histIdx);
  const histLen = useStore((s) => s.hist.length);
  const name = useStore((s) => s.doc.name);
  const dirty = useStore((s) => isDirty(s));
  const hasSel = useStore((s) => s.selIds.length > 0);
  const hasClip = useStore((s) => s.clipObjs.length > 0);
  const mergeDrawing = useStore((s) => !!s.doc.meta?.mergeDrawing);
  const warpEdit = useStore((s) => s.warpEdit);
  const weightPaint = useStore((s) => s.weightPaint);
  // Saved workspaces live in preferences, so subscribe for reactivity.
  usePrefs((p) => p.workspaces);
  const savedNames = workspaceNames();

  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    window.addEventListener("pointerdown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("keydown", k);
    };
  }, [open]);

  const c = (cmd: string, extra: Partial<MI> = {}): MI => ({ cmd, ...extra });
  const SEP: MI = { sep: true };
  const menus: Record<string, MI[]> = {
    File: [
      c("file.start"), c("file.open"), c("file.save"), c("file.saveAs"), c("file.saveCopy"), SEP,
      c("file.import"), c("file.importLib"), SEP,
      c("file.importGif"), c("file.importSequence"), c("file.importVideo"),
      c("file.importScene"), c("file.exportScene"), SEP,
      c("file.export"), c("ctl.test"), SEP,
      c("file.docSettings"), c("file.history"), c("file.validate"), c("file.backup"),
    ],
    Edit: [
      c("edit.undo", { disabled: histIdx <= 0 }), c("edit.redo", { disabled: histIdx >= histLen - 1 }), SEP,
      c("edit.cut", { disabled: !hasSel }), c("edit.copy", { disabled: !hasSel }), c("edit.paste", { disabled: !hasClip }), c("edit.pasteInPlace", { disabled: !hasClip }), c("mod.pasteAttributes", { disabled: !hasClip || !hasSel }),
      c("edit.duplicate", { disabled: !hasSel }), c("edit.delete", { disabled: !hasSel }), SEP,
      c("edit.selectAll"), c("edit.deselect"), c("edit.selectInvert"), c("edit.selectSimilar", { disabled: !hasSel }), SEP,
      c("mod.group", { disabled: !hasSel }), c("mod.ungroup", { disabled: !hasSel }), SEP,
      c("edit.selectLayer"),
      c("edit.selectShapes"), c("edit.selectPaths"), c("edit.selectText"), c("edit.selectBitmaps"), c("edit.selectSymbols"), SEP,
      c("edit.shortcuts"), c("edit.prefs"),
    ],
    View: [
      c("view.zoomIn"), c("view.zoomOut"), c("view.100"), c("view.fit"), c("view.fitSelection"), c("view.center"), SEP,
      c("view.outlineView"), c("view.guideLock"), SEP,
      c("view.rulers", { checked: show.rulers }), c("view.grid", { checked: show.grid }), c("view.guides", { checked: show.guides }), SEP,
      c("view.snapGrid", { checked: show.snapGrid }), c("view.snapGuides", { checked: show.snapGuides }), c("view.snapObjects", { checked: show.snapObjects }), SEP,
      c("view.camera", { checked: show.camera }), c("view.bones", { checked: show.bones }), c("view.safe", { checked: show.safe }), SEP,
      c("view.clearGuides"), SEP,
      { label: "Stage settings…", onClick: () => { set({ ws: { ...getState().ws, showPanel2: true, tab2: "view" } }); } },
    ],
    Insert: [
      c("ins.newSymbol"), c("mod.convert"), SEP,
      c("ins.layer"), c("ins.audioLayer"), SEP,
      c("tl.frame"), c("tl.key"), c("tl.blank"), SEP,
      c("tl.motion"), c("tl.classic"), c("tl.shape"), c("tl.propKey"), c("tl.removeTween"), SEP,
      c("tl.bake"), c("tl.reverse"), SEP,
      c("tl.linearCurve"), c("tl.smoothCurve"), c("tl.autoHints"), SEP,
      c("tl.frameLabel"), c("tl.frameComment"), c("tl.frameMarker"), SEP,
      c("tl.workArea"), c("tl.clearWorkArea"), SEP,
      c("ins.camera"), c("ins.bone"), c("mod.spiral"),
    ],
    Modify: [
      c("mod.convert"), c("mod.breakApart"), SEP,
      c("mod.joinPaths"), c("mod.splitPath"), c("mod.closePath"), SEP,
      c("mod.simplifyPath"), c("mod.smoothPath"), c("mod.straightenPath"), c("mod.optimizePath"), SEP,
      c("mod.textBox"), c("mod.textOnPath"), c("mod.detachText"), SEP,
      c("mod.union"), c("mod.subtract"), c("mod.intersect"), c("mod.exclude"), SEP,
      c("mod.strokeToFill"), c("mod.expandFill"), c("mod.contractFill"), SEP,
      c("mod.mergeDrawing", { checked: mergeDrawing }), SEP,
      c("mod.addWarp"), c("mod.warpEdit", { checked: warpEdit }), c("mod.resetWarp"), c("mod.removeWarp"), SEP,
      c("mod.bindSkin"), c("mod.smoothSkin"), c("mod.weightPaint", { checked: weightPaint }), c("mod.unbindSkin"), SEP,
      c("mod.mouthShapes"), c("mod.lipAnalyse"), c("mod.lipGenerate"), c("mod.lipClear"), SEP,
      c("mod.front"), c("mod.forward"), c("mod.backward"), c("mod.back"), SEP,
      c("mod.flipH"), c("mod.flipV"), SEP,
      c("tl.removeFrame"), c("tl.clearKey"), c("tl.copyFrames"), c("tl.cutFrames"), c("tl.pasteFrames"),
    ],
    Control: [
      c("ctl.play"), c("ctl.first"), c("ctl.prev"), c("ctl.next"), c("ctl.last"), SEP,
      c("ctl.loop", { checked: loop }), c("ctl.mute", { checked: mute }), SEP,
      c("tl.onion", { checked: onion.on }), c("tl.onionOutline", { checked: onion.outline }),
      c("tl.onionScope", { checked: onionScope === "selected" }), SEP,
      c("ctl.test"),
    ],
    Window: [
      c("win.timeline", { checked: ws.showTimeline }), c("win.tools", { checked: ws.showTools }), c("win.right", { checked: ws.showRight }), c("win.panel2", { checked: ws.showPanel2 }), SEP,
      c("win.properties"), c("win.library"), SEP,
      c("win.motion"), c("win.rig"), c("win.camera"), c("win.frames"), SEP,
      c("win.filters"), c("win.scripts"), c("win.trace"), c("win.a11y"), c("win.dockPanel2"), SEP,
      ...WORKSPACE_NAMES.map((n) => ({ label: `Workspace: ${n}`, checked: wsName === n, onClick: () => applyBuiltinWorkspace(n) })),
      ...savedNames.map((n) => ({ label: `My Workspace: ${n}`, checked: wsName === n, onClick: () => applyWorkspace(n) })),
      SEP,
      { label: "Save Workspace As…", onClick: () => { const n = window.prompt("Name for this workspace", wsName || "My Workspace"); if (n) saveWorkspace(n); } },
      ...(savedNames.includes(wsName) ? [{ label: `Delete Workspace “${wsName}”`, onClick: () => deleteWorkspace(wsName) }] : []),
    ],
    Help: [c("edit.shortcuts"), c("help.about")],
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-ink-700 bg-ink-900 pl-2 pr-2" ref={ref}>
      <button className="mr-2 flex items-center gap-2 rounded px-1.5 py-1 hover:bg-ink-800" title="Start screen" onClick={() => set({ screen: "start", playing: false })}>
        <span className="grid h-6 w-6 place-items-center rounded-md bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow shadow-indigo-900/50">
          <Clapperboard size={14} />
        </span>
        <span className="hidden text-[12px] font-bold tracking-tight text-ink-100 md:block">Animation Studio</span>
      </button>
      {Object.entries(menus).map(([label, items]) => (
        <div key={label} className="relative">
          <button
            onClick={() => setOpen(open === label ? null : label)}
            onMouseEnter={() => open && setOpen(label)}
            className={cx("h-7 rounded px-2.5 text-[12px] font-medium", open === label ? "bg-ink-700 text-white" : "text-ink-200 hover:bg-ink-800")}
          >
            {label}
          </button>
          {open === label && (
            <div className="pop absolute left-0 top-8 z-[150] min-w-[250px] rounded-lg border border-ink-600 bg-ink-800/98 p-1 shadow-2xl shadow-black/60 backdrop-blur">
              {items.map((it, i) => {
                if (it.sep) return <div key={i} className="my-1 h-px bg-ink-700" />;
                const cmd = it.cmd ? COMMANDS.find((x) => x.id === it.cmd) : undefined;
                const label2 = it.label ?? cmd?.label ?? "";
                const key = cmd ? comboFor(cmd, overrides) : "";
                return (
                  <button
                    key={i}
                    disabled={it.disabled}
                    onClick={() => {
                      setOpen(null);
                      if (it.onClick) it.onClick();
                      else if (it.cmd) runCmd(it.cmd);
                    }}
                    className="flex h-6 w-full items-center gap-2 rounded px-2 text-left text-[12px] text-ink-100 hover:bg-accent hover:text-white disabled:pointer-events-none disabled:opacity-35"
                  >
                    <span className="w-3 text-center text-[11px]">{it.checked ? "✓" : ""}</span>
                    <span className="flex-1">{label2}</span>
                    {key && <span className="text-[10px] text-ink-400">{key.replace("Ctrl", "Ctrl")}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
      <div className="mx-auto flex items-center gap-2 text-[11px] text-ink-300">
        <span className="font-medium text-ink-100">{name}</span>
        <span className={cx("h-1.5 w-1.5 rounded-full", dirty ? "bg-amber-400" : "bg-emerald-400")} title={dirty ? "Unsaved changes" : "Saved"} />
        <span className="text-ink-500">{dirty ? "Unsaved" : "Saved"}</span>
      </div>
      <IconBtn title="Undo (Ctrl+Z)" disabled={histIdx <= 0} onClick={() => runCmd("edit.undo")}><Undo2 size={14} /></IconBtn>
      <IconBtn title="Redo (Ctrl+Y)" disabled={histIdx >= histLen - 1} onClick={() => runCmd("edit.redo")}><Redo2 size={14} /></IconBtn>
      <span className="mx-1 h-4 w-px bg-ink-700" />
      <select
        value={wsName}
        onChange={(e) => (WORKSPACE_NAMES.includes(e.target.value) ? applyBuiltinWorkspace(e.target.value) : applyWorkspace(e.target.value))}
        className="h-6 rounded border border-ink-700 bg-ink-850 px-1.5 text-[11px] text-ink-200 outline-none"
        title="Workspace"
      >
        {[...WORKSPACE_NAMES, ...savedNames].map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
      <IconBtn
        title="Save the current panel layout as a workspace"
        onClick={() => { const n = window.prompt("Name for this workspace", wsName || "My Workspace"); if (n) saveWorkspace(n); }}
      >
        <Save size={13} />
      </IconBtn>
      <button onClick={() => runCmd("ctl.test")} className="flex h-6 items-center gap-1 rounded bg-ink-700 px-2 text-[11px] font-medium text-ink-100 hover:bg-ink-600" title="Test Movie (Ctrl+Enter)">
        ▶ Test
      </button>
      <button onClick={() => runCmd("file.export")} className="flex h-6 items-center gap-1 rounded bg-accent px-2.5 text-[11px] font-semibold text-white hover:brightness-110" title="Export (Ctrl+Shift+E)">
        <Download size={12} /> Export
      </button>
    </div>
  );
}
