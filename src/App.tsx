import { useEffect, useRef, useState } from "react";
import { getState, set, subscribe, useStore, isDirty, curLength, showSceneForPlayback, type Workspace } from "./store";
import { activeScene, sceneFps } from "./engine/scenes";
import { playRange } from "./engine/timeline";
import { eventCombo, findCmd, importFile } from "./commands";
import { playAudioFrom, stopAudio } from "./engine/audio";
import { clearRecovery, pushHistory, writeRecovery } from "./io/project";
import { getPrefs } from "./prefs";
import MenuBar from "./ui/MenuBar";
import { DiagnosticsPanel } from "./ui/Diagnostics";
import Toolbar from "./ui/Toolbar";
import Stage from "./ui/Stage";
import Timeline from "./ui/Timeline";
import Properties from "./ui/Properties";
import Library from "./ui/Library";
import ScenePanel from "./ui/ScenePanel";
import { AlignPanel, ColorPanel, HistoryPanel, SwatchesPanel, TransformPanel, ViewPanel } from "./ui/Panels";
import {
  A11yPanel, CameraPanel, FiltersPanel, FramePickerPanel, LipSyncPanel, MotionPanel, RigPanel, ScriptPanel, TracePanel,
  WarpPanel,
} from "./ui/ProPanels";
import StartScreen from "./ui/StartScreen";
import Modals from "./ui/Modals";
import { ContextMenuHost, capturePointer, cx } from "./ui/common";
import { Info } from "lucide-react";

function persistWs() {
  try {
    localStorage.setItem("anistudio:ws", JSON.stringify(getState().ws));
  } catch {
    /* ignore */
  }
}

function Resizer({ dir, onDrag }: { dir: "h" | "v"; onDrag: (delta: number) => void }) {
  const start = useRef<number | null>(null);
  return (
    <div
      className={cx("z-20 shrink-0 bg-ink-700/60 transition-colors hover:bg-accent", dir === "h" ? "h-[3px] cursor-row-resize" : "w-[3px] cursor-col-resize")}
      onPointerDown={(e) => {
        capturePointer(e);
        start.current = dir === "h" ? e.clientY : e.clientX;
      }}
      onPointerMove={(e) => {
        if (start.current === null) return;
        const p = dir === "h" ? e.clientY : e.clientX;
        onDrag(p - start.current);
        start.current = p;
      }}
      onPointerUp={() => {
        start.current = null;
        persistWs();
      }}
    />
  );
}

function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex h-8 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-ink-700 bg-ink-900 px-1.5">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cx("rounded-t-md px-2 py-1.5 text-[11px] font-semibold transition-colors", value === t.id ? "bg-ink-800 text-white shadow-[inset_0_2px_0_0_#6d7cff]" : "text-ink-400 hover:text-ink-100")}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

const PANEL2_TABS = [
  { id: "color", label: "Color" }, { id: "swatches", label: "Swatches" }, { id: "align", label: "Align" },
  { id: "transform", label: "Transform" }, { id: "history", label: "History" }, { id: "scenes", label: "Scenes" },
  { id: "view", label: "View" },
  { id: "motion", label: "Motion" }, { id: "rig", label: "Rig" }, { id: "camera", label: "Camera" },
  { id: "frames", label: "Frames" }, { id: "filters", label: "Filters" }, { id: "scripts", label: "Scripts" },
  { id: "warp", label: "Warp" }, { id: "lipsync", label: "Lip Sync" }, { id: "trace", label: "Trace" }, { id: "a11y", label: "A11y" },
  { id: "diagnostics", label: "Diagnostics" },
] as const;

function Panel2Body({ tab }: { tab: Workspace["tab2"] }) {
  return (
    <>
      {tab === "color" && <ColorPanel />}
      {tab === "swatches" && <SwatchesPanel />}
      {tab === "align" && <AlignPanel />}
      {tab === "transform" && <TransformPanel />}
      {tab === "history" && <HistoryPanel />}
      {tab === "scenes" && <ScenePanel />}
      {tab === "view" && <ViewPanel />}
      {tab === "motion" && <MotionPanel />}
      {tab === "rig" && <RigPanel />}
      {tab === "camera" && <CameraPanel />}
      {tab === "frames" && <FramePickerPanel />}
      {tab === "filters" && <FiltersPanel />}
      {tab === "scripts" && <ScriptPanel />}
      {tab === "warp" && <WarpPanel />}
      {tab === "lipsync" && <LipSyncPanel />}
      {tab === "trace" && <TracePanel />}
      {tab === "a11y" && <A11yPanel />}
      {tab === "diagnostics" && <DiagnosticsPanel />}
    </>
  );
}

/** Dock/undock the secondary panel stack between the right column and the left edge. */
function DockBtn({ ws }: { ws: Workspace }) {
  const left = ws.panel2Dock === "left";
  return (
    <button
      title={left ? "Dock these panels back in the right column" : "Dock these panels to the left of the stage"}
      onClick={() => set((s) => ({ ws: { ...s.ws, panel2Dock: left ? "right" : "left" } }))}
      className="mb-0.5 ml-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] text-ink-400 hover:bg-ink-700 hover:text-ink-100"
    >
      {left ? "dock right ▸" : "◂ dock left"}
    </button>
  );
}

function Panel2Tabs({ ws }: { ws: Workspace }) {
  return (
    <div className="flex h-8 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-ink-700 bg-ink-900 px-1.5">
      {PANEL2_TABS.map((t) => (
        <button
          key={t.id}
          onClick={() => set((s) => ({ ws: { ...s.ws, tab2: t.id } }))}
          className={cx("rounded-t-md px-2 py-1.5 text-[11px] font-semibold transition-colors", ws.tab2 === t.id ? "bg-ink-800 text-white shadow-[inset_0_2px_0_0_#6d7cff]" : "text-ink-400 hover:text-ink-100")}
        >
          {t.label}
        </button>
      ))}
      <DockBtn ws={ws} />
    </div>
  );
}

function RightColumn({ ws, panel2H, setPanel2H }: { ws: Workspace; panel2H: number; setPanel2H: (n: number) => void }) {
  const patch = (p: Partial<Workspace>) => set((s) => ({ ws: { ...s.ws, ...p } }));
  const dockedLeft = ws.panel2Dock === "left";
  return (
    <div className="flex min-h-0 shrink-0 flex-col border-l border-ink-700 bg-ink-800" style={{ width: ws.rightW }}>
      <Tabs tabs={[{ id: "properties", label: "Properties" }, { id: "library", label: "Library" }]} value={ws.tab1} onChange={(t) => patch({ tab1: t })} />
      <div className="min-h-0 flex-1 bg-ink-800">{ws.tab1 === "properties" ? <Properties /> : <Library />}</div>
      {ws.showPanel2 && !dockedLeft && (
        <>
          <Resizer dir="h" onDrag={(d) => setPanel2H(Math.max(120, Math.min(560, panel2H - d)))} />
          <div className="flex shrink-0 flex-col" style={{ height: panel2H }}>
            <Panel2Tabs ws={ws} />
            <div className="min-h-0 flex-1 overflow-auto bg-ink-800">
              <Panel2Body tab={ws.tab2} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Secondary panel stack docked as its own column left of the stage. */
function LeftPanel({ ws }: { ws: Workspace }) {
  return (
    <div className="flex min-h-0 shrink-0 flex-col border-r border-ink-700 bg-ink-800" style={{ width: ws.panel2W ?? 300 }}>
      <Panel2Tabs ws={ws} />
      <div className="min-h-0 flex-1 overflow-auto bg-ink-800">
        <Panel2Body tab={ws.tab2} />
      </div>
    </div>
  );
}

function Toast() {
  const t = useStore((s) => s.toast);
  if (!t) return null;
  return (
    <div key={t.id} className="pop pointer-events-none fixed bottom-10 left-1/2 z-[300] flex -translate-x-1/2 items-center gap-2 rounded-full border border-ink-600 bg-ink-800/95 px-4 py-2 text-[12px] text-ink-100 shadow-2xl shadow-black/60 backdrop-blur">
      <Info size={14} className="text-accent" />
      {t.msg}
    </div>
  );
}

function Editor() {
  const ws = useStore((s) => s.ws);
  const panel2 = useRef(310);
  const [, force] = useForce();
  return (
    <div className="flex h-full flex-col">
      <MenuBar />
      <div className="flex min-h-0 flex-1">
        {ws.showTools && <Toolbar />}
        {ws.showRight && ws.showPanel2 && ws.panel2Dock === "left" && (
          <>
            <LeftPanel ws={ws} />
            <Resizer dir="v" onDrag={(d) => set((s) => ({ ws: { ...s.ws, panel2W: Math.max(200, Math.min(560, (s.ws.panel2W ?? 300) + d)) } }))} />
          </>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            <Stage />
          </div>
          {ws.showTimeline && (
            <>
              <Resizer dir="h" onDrag={(d) => set((s) => ({ ws: { ...s.ws, timelineH: Math.max(120, Math.min(window.innerHeight - 260, s.ws.timelineH - d)) } }))} />
              <div className="shrink-0" style={{ height: ws.timelineH }}>
                <Timeline />
              </div>
            </>
          )}
        </div>
        {ws.showRight && (
          <>
            <Resizer dir="v" onDrag={(d) => set((s) => ({ ws: { ...s.ws, rightW: Math.max(220, Math.min(560, s.ws.rightW - d)) } }))} />
            <RightColumn ws={ws} panel2H={panel2.current} setPanel2H={(n) => { panel2.current = n; force(); }} />
          </>
        )}
      </div>
    </div>
  );
}

function useForce(): [number, () => void] {
  const [n, setN] = useState(0);
  return [n, () => setN((x) => x + 1)];
}

export default function App() {
  const screen = useStore((s) => s.screen);
  const playing = useStore((s) => s.playing);

  // global shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const s = getState();
      if (s.screen !== "editor" || s.modal) return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable) return;
      const combo = eventCombo(e);
      if (!combo) return;
      const cmd = findCmd(combo, s.shortcuts);
      if (cmd) {
        e.preventDefault();
        cmd.run();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // playback clock
  useEffect(() => {
    if (!playing) {
      stopAudio();
      return;
    }
    const s0 = getState();
    if (!s0.editStack.length) playAudioFrom(s0.doc.layers, s0.frame, sceneFps(s0.doc, activeScene(s0.doc)), s0.mute);
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (t: number) => {
      const s = getState();
      // each scene may carry its own frame rate
      acc += Math.min(0.25, (t - last) / 1000) * sceneFps(s.doc, activeScene(s.doc));
      last = t;
      while (acc >= 1) {
        acc -= 1;
        // work area restricts main-timeline playback to its range (symbols use their own length)
        const range = playRange(s.doc.workArea, s.editStack.length > 0, curLength(s));
        const wa = s.doc.workArea && !s.editStack.length ? s.doc.workArea : null;
        const waStart = range.start;
        const len = range.len;
        let nf = getState().frame + 1;
        if (wa && getState().frame < waStart) nf = waStart;
        if (nf >= len) {
          // sequence playback walks the scene list instead of looping one scene
          const scenes = s.seqPlay && !s.editStack.length ? s.doc.scenes ?? [] : [];
          const idx = scenes.findIndex((sc) => sc.id === s.doc.activeSceneId);
          const nextScene = idx >= 0 ? scenes[idx + 1] : undefined;
          if (nextScene) {
            showSceneForPlayback(nextScene.id);
            playAudioFrom(nextScene.layers, 0, sceneFps(s.doc, nextScene), s.mute);
            nf = 0;
          } else if (wa && s.loop) {
            playAudioFrom(s.doc.layers, waStart, sceneFps(s.doc, activeScene(s.doc)), s.mute);
            nf = waStart;
          } else if (s.loop) {
            const first = s.seqPlay ? scenes[0] : undefined;
            if (first) {
              showSceneForPlayback(first.id);
              playAudioFrom(first.layers, 0, sceneFps(s.doc, first), s.mute);
            } else if (!s.editStack.length) {
              playAudioFrom(s.doc.layers, 0, sceneFps(s.doc, activeScene(s.doc)), s.mute);
            }
            nf = 0;
          } else {
            set({ playing: false, seqPlay: false });
            return;
          }
        }
        set({ frame: nf });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      stopAudio();
    };
  }, [playing]);

  // auto-recovery snapshots + unload guard
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastDoc = getState().doc;
    const unsub = subscribe(() => {
      const s = getState();
      if (s.doc === lastDoc) return;
      lastDoc = s.doc;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const st = getState();
        if (st.docOpen && isDirty(st)) {
          writeRecovery(st.doc);
          pushHistory(st.doc, "Autosave");
        } else if (st.docOpen) clearRecovery();
      }, Math.max(0.5, getPrefs().autosaveSeconds) * 1000);
    });
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (getState().docOpen && isDirty()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      unsub();
      window.removeEventListener("beforeunload", beforeUnload);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // drop files anywhere to import
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length || getState().screen !== "editor") return;
      e.preventDefault();
      Array.from(e.dataTransfer.files).forEach(importFile);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <div className="h-full w-full">
      {screen === "start" ? <StartScreen /> : <Editor />}
      <Modals />
      <ContextMenuHost />
      <Toast />
    </div>
  );
}
