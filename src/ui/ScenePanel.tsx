import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Clipboard, Clapperboard, Copy, Download, Layers3, Pencil, Play,
  Plus, Trash2, Upload,
} from "lucide-react";
import {
  activateScene, addScene, copyScene, deleteScene, downloadSceneFile, duplicateScene, importSceneFromJSON, moveScene,
  nextScene, pasteScene, playSequence, prevScene, renameScene, toast, useStore,
} from "../store";
import { moveSceneTo } from "../advanced";
import { pickFile } from "../commands";
import { renderFrameToCanvas } from "../engine/render";
import { sceneBackground, sceneFps, sceneLength } from "../engine/scenes";
import { SceneSettings } from "./ProPanels";

function ActionButton({
  title,
  onClick,
  disabled = false,
  children,
  tone = "default",
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  tone?: "default" | "primary";
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-7 w-7 place-items-center rounded border text-ink-300 hover:text-white disabled:cursor-not-allowed disabled:opacity-35 ${
        tone === "primary"
          ? "border-accent/60 bg-accent/20 hover:border-accent hover:bg-accent/35"
          : "border-ink-700 bg-ink-850 hover:border-ink-500 hover:bg-ink-700"
      }`}
    >
      {children}
    </button>
  );
}

/** Live thumbnail of a scene's first frame. */
function SceneThumb({ sceneId, active }: { sceneId: string; active: boolean }) {
  const doc = useStore((s) => s.doc);
  const scene = useMemo(() => doc.scenes?.find((sc) => sc.id === sceneId), [doc.scenes, sceneId]);
  const symbols = doc.symbols;
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 76;

  useEffect(() => {
    const c = ref.current;
    if (!c || !scene) return;
    const scale = W / doc.w;
    const h = Math.max(1, Math.round(doc.h * scale));
    c.width = W;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    try {
      const tmp = renderFrameToCanvas({ ...doc, layers: scene.layers, bg: sceneBackground(doc, scene) }, 0, scale);
      ctx.drawImage(tmp, 0, 0);
    } catch {
      ctx.fillStyle = sceneBackground(doc, scene);
      ctx.fillRect(0, 0, W, h);
    }
    // symbols only affect what a scene draws, not its structure; re-render when
    // the scene's layers or the document size/background change.
  }, [doc.w, doc.h, doc.bg, scene, scene?.layers, symbols]);

  return (
    <canvas
      ref={ref}
      className={`h-[42px] w-[76px] shrink-0 rounded border object-cover ${active ? "border-accent/70" : "border-ink-700"}`}
      style={{ width: W, height: Math.round((doc.h / doc.w) * W) > 60 ? 60 : Math.round((doc.h / doc.w) * W) }}
      aria-hidden
    />
  );
}

export default function ScenePanel() {
  const scenes = useStore((s) => s.doc.scenes ?? []);
  const activeSceneId = useStore((s) => s.doc.activeSceneId ?? "");
  const doc = useStore((s) => s.doc);
  const editingSymbol = useStore((s) => s.editStack.length > 0);
  const clip = useStore((s) => s.sceneClip);
  const seqPlay = useStore((s) => s.seqPlay);
  const playing = useStore((s) => s.playing);
  const activeScene = scenes.find((scene) => scene.id === activeSceneId) ?? scenes[0];
  const activeIndex = activeScene ? scenes.findIndex((scene) => scene.id === activeScene.id) : -1;
  const disabled = editingSymbol || !activeScene;
  const [dragId, setDragId] = useState<string | null>(null);

  const rename = () => {
    if (!activeScene) return;
    const next = window.prompt("Enter scene name", activeScene.name);
    if (next !== null) renameScene(activeScene.id, next);
  };

  const remove = () => {
    if (!activeScene) return;
    if (scenes.length <= 1) {
      toast("A document must contain at least one scene.");
      return;
    }
    if (window.confirm(`Delete scene "${activeScene.name}"? You can use Undo to restore it.`)) {
      deleteScene(activeScene.id);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <div className="flex items-center gap-1 border-b border-ink-700 p-2">
        <button
          type="button"
          onClick={addScene}
          disabled={editingSymbol}
          className="flex h-7 flex-1 items-center justify-center gap-1 rounded bg-accent px-2 font-semibold text-white hover:brightness-110 disabled:opacity-40"
        >
          <Plus size={13} /> New Scene
        </button>
        <ActionButton title="Duplicate active scene" onClick={() => activeScene && duplicateScene(activeScene.id)} disabled={disabled}>
          <Copy size={13} />
        </ActionButton>
        <ActionButton title="Rename active scene" onClick={rename} disabled={disabled}>
          <Pencil size={13} />
        </ActionButton>
        <ActionButton title="Delete active scene" onClick={remove} disabled={disabled || scenes.length <= 1}>
          <Trash2 size={13} />
        </ActionButton>
      </div>

      <div className="flex items-center gap-1 border-b border-ink-700 px-2 py-1.5">
        <ActionButton title="Copy active scene (Ctrl+Shift+C style clipboard)" onClick={() => copyScene()} disabled={disabled}>
          <Clipboard size={13} />
        </ActionButton>
        <ActionButton title={clip ? `Paste "${clip.name}"` : "Nothing copied yet"} onClick={pasteScene} disabled={editingSymbol || !clip}>
          <Layers3 size={13} />
        </ActionButton>
        <ActionButton
          title="Import scene…"
          onClick={() => pickFile(".scene,.json,application/json", (f) => void f.text().then((t) => importSceneFromJSON(t, f.name)))}
          disabled={editingSymbol}
        >
          <Upload size={13} />
        </ActionButton>
        <ActionButton title="Export active scene…" onClick={() => downloadSceneFile()} disabled={disabled}>
          <Download size={13} />
        </ActionButton>
        <div className="flex-1" />
        <ActionButton
          title={seqPlay && playing ? "Stop sequence preview" : "Preview all scenes in order"}
          onClick={playSequence}
          disabled={editingSymbol || scenes.length < 2}
          tone="primary"
        >
          <Play size={13} />
        </ActionButton>
      </div>

      {editingSymbol && (
        <div className="mx-2 mt-2 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-200">
          Exit symbol editing to manage document scenes.
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1 overflow-auto p-2">
        {scenes.map((scene, index) => {
          const active = scene.id === activeSceneId;
          const len = sceneLength(scene);
          const fps = sceneFps(doc, scene);
          return (
            <div
              key={scene.id}
              draggable={!editingSymbol}
              onDragStart={() => setDragId(scene.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragId && dragId !== scene.id) moveSceneTo(dragId, index);
                setDragId(null);
              }}
              onDragEnd={() => setDragId(null)}
              className={`flex w-full items-center gap-2 rounded border px-2 py-1.5 text-left transition-colors ${
                active ? "border-accent/70 bg-accent/15 text-white" : "border-transparent bg-ink-850 text-ink-300 hover:border-ink-600 hover:bg-ink-700"
              } ${dragId === scene.id ? "opacity-60" : ""}`}
            >
              <button
                type="button"
                onClick={() => activateScene(scene.id)}
                onDoubleClick={() => {
                  const next = window.prompt("Enter scene name", scene.name);
                  if (next !== null) renameScene(scene.id, next);
                }}
                disabled={editingSymbol}
                className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed"
                title={`${scene.name} · ${len} frames @ ${fps}fps — click to open, double-click to rename, drag to reorder`}
              >
                <SceneThumb sceneId={scene.id} active={active} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{scene.name}</span>
                  <span className="block truncate text-[9px] text-ink-500">
                    {len}f · {fps}fps · {scene.layers.length} layers
                    {scene.transition === "fade" ? " · fade" : ""}
                  </span>
                </span>
              </button>
              <span className="w-3 text-center text-[9px] text-accent">{active ? "●" : ""}</span>
            </div>
          );
        })}
      </div>

      <SceneSettings />

      <div className="flex items-center justify-between gap-1 border-t border-ink-700 px-2 py-2">
        <span className="truncate text-[10px] text-ink-500">
          {scenes.length} scene{scenes.length === 1 ? "" : "s"}
          {clip ? ` · clipboard: ${clip.name}` : ""}
        </span>
        <div className="flex gap-1">
          <ActionButton title="Previous scene" onClick={prevScene} disabled={editingSymbol || activeIndex <= 0}>
            <ArrowLeft size={13} />
          </ActionButton>
          <ActionButton title="Next scene" onClick={nextScene} disabled={editingSymbol || activeIndex < 0 || activeIndex >= scenes.length - 1}>
            <ArrowRight size={13} />
          </ActionButton>
          <ActionButton title="Move scene up" onClick={() => activeScene && moveScene(activeScene.id, -1)} disabled={disabled || activeIndex <= 0}>
            <ArrowUp size={13} />
          </ActionButton>
          <ActionButton
            title="Move scene down"
            onClick={() => activeScene && moveScene(activeScene.id, 1)}
            disabled={disabled || activeIndex < 0 || activeIndex >= scenes.length - 1}
          >
            <ArrowDown size={13} />
          </ActionButton>
        </div>
      </div>

      <div className="flex items-center gap-1 border-t border-ink-700 px-2 py-1.5 text-[9px] text-ink-500">
        <Clapperboard size={11} />
        <span className="truncate">
          Sequence: {scenes.map((sc) => sceneLength(sc)).join(" + ")} frames · each scene keeps its own timeline, layers, bg, fps and camera
        </span>
      </div>
    </div>
  );
}
