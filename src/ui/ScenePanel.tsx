import type { ReactNode } from "react";
import {
  ArrowDown, ArrowUp, Copy, Layers3, Pencil, Plus, Trash2,
} from "lucide-react";
import {
  activateScene, addScene, deleteScene, duplicateScene,
  moveScene, renameScene, toast, useStore,
} from "../store";
import { SceneSettings } from "./ProPanels";

function ActionButton({
  title,
  onClick,
  disabled = false,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="grid h-7 w-7 place-items-center rounded border border-ink-700 bg-ink-850 text-ink-300 hover:border-ink-500 hover:bg-ink-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
    >
      {children}
    </button>
  );
}

export default function ScenePanel() {
  const scenes = useStore((s) => s.doc.scenes ?? []);
  const activeSceneId = useStore((s) => s.doc.activeSceneId ?? "");
  const editingSymbol = useStore((s) => s.editStack.length > 0);
  const activeScene = scenes.find((scene) => scene.id === activeSceneId) ?? scenes[0];
  const activeIndex = activeScene ? scenes.findIndex((scene) => scene.id === activeScene.id) : -1;
  const disabled = editingSymbol || !activeScene;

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

      {editingSymbol && (
        <div className="mx-2 mt-2 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-200">
          Exit symbol editing to manage document scenes.
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1 overflow-auto p-2">
        {scenes.map((scene) => {
          const active = scene.id === activeSceneId;
          return (
            <button
              type="button"
              key={scene.id}
              onClick={() => activateScene(scene.id)}
              disabled={editingSymbol}
              className={`flex w-full items-center gap-2 rounded border px-2 py-2 text-left transition-colors ${active ? "border-accent/70 bg-accent/15 text-white" : "border-transparent bg-ink-850 text-ink-300 hover:border-ink-600 hover:bg-ink-700"} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded ${active ? "bg-accent text-white" : "bg-ink-700 text-ink-300"}`}>
                <Layers3 size={13} />
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{scene.name}</span>
              <span className="shrink-0 text-[9px] text-ink-500">{scene.layers.length} layers</span>
              <span className="w-3 text-center text-[9px] text-accent">{active ? "●" : ""}</span>
            </button>
          );
        })}
      </div>

      <SceneSettings />

      <div className="flex items-center justify-between border-t border-ink-700 px-2 py-2">
        <span className="truncate text-[10px] text-ink-500">
          {scenes.length} scene{scenes.length === 1 ? "" : "s"}
          {activeScene ? ` · Active: ${activeScene.name}` : ""}
        </span>
        <div className="flex gap-1">
          <ActionButton title="Move scene up" onClick={() => activeScene && moveScene(activeScene.id, -1)} disabled={disabled || activeIndex <= 0}>
            <ArrowUp size={13} />
          </ActionButton>
          <ActionButton title="Move scene down" onClick={() => activeScene && moveScene(activeScene.id, 1)} disabled={disabled || activeIndex < 0 || activeIndex >= scenes.length - 1}>
            <ArrowDown size={13} />
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
