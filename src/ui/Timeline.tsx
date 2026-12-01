import { useEffect, useRef, useState } from "react";
import {
  Eye, EyeOff, Lock, Unlock, Square, Plus, Trash2, Copy, Play, Pause, SkipBack, SkipForward, StepBack, StepForward,
  Repeat, Ghost, Music, Layers, Flag, Volume2, VolumeX, ShieldBan, Spline,
} from "lucide-react";
import * as A from "../actions";
import * as P from "../advanced";
import { activeLayer, beginGesture, curLayers, endGesture, getState, set, useStore } from "../store";
import { togglePlay } from "../commands";
import { keyAt, timelineLength } from "../engine/timeline";
import { getSound, PEAK_RES, onAssetChange } from "../engine/assets";
import type { AudioClip, Keyframe, Layer, LayerType } from "../model/types";
import { Btn, IconBtn, NumField, cx, openContextMenu } from "./common";

const LAYER_W = 224;
const ROW = 24;
const HEAD = 24;
const FRAME_MARKERS = ["#ff5f56", "#ffbd2e", "#27c93f", "#4b9bff", "#b06bff"];

function LayerIcon({ l }: { l: Layer }) {
  const c = "shrink-0 text-ink-400";
  if (l.type === "audio") return <Music size={12} className={c} />;
  if (l.type === "guide") return <Spline size={12} className={c} />;
  if (l.type === "mask") return <Layers size={12} className="shrink-0 text-amber-400" />;
  if (l.type === "masked") return <Layers size={12} className="shrink-0 text-sky-400" />;
  return <Square size={12} className={c} />;
}

function Waveform({ clip, fps, fw }: { clip: AudioClip; fps: number; fw: number }) {
  const [, force] = useState(0);
  useEffect(() => onAssetChange(() => force((n) => n + 1)), []);
  const snd = getSound(clip.soundId);
  const len = A.clipEndFrame(clip, fps) - clip.start;
  const peaks = snd?.peaks;
  const bars: string[] = [];
  if (peaks) {
    const perFrame = PEAK_RES / fps;
    for (let f = 0; f < len; f++) {
      let m = 0;
      for (let i = Math.floor(f * perFrame); i < Math.min(peaks.length, Math.ceil((f + 1) * perFrame)); i++) m = Math.max(m, peaks[i]);
      const h = Math.max(1, m * 9);
      const x = f * fw + fw / 2;
      bars.push(`M${x} ${11 - h}V${11 + h}`);
    }
  }
  return (
    <div
      className="absolute top-0.5 flex items-center overflow-hidden rounded-sm border border-emerald-500/60 bg-emerald-900/40"
      style={{ left: clip.start * fw, width: Math.max(fw, len * fw), height: ROW - 4 }}
      title={snd?.name}
    >
      <svg width={len * fw} height={ROW - 4} className="shrink-0">
        <path d={bars.join("")} stroke="#34d399" strokeWidth={Math.max(1, fw - 3)} />
      </svg>
    </div>
  );
}

export default function Timeline() {
  const doc = useStore((s) => s.doc);
  const stack = useStore((s) => s.editStack);
  const frame = useStore((s) => s.frame);
  const activeId = useStore((s) => s.activeLayerId);
  const selIds = useStore((s) => s.selIds);
  const sel = useStore((s) => s.selFrames);
  const playing = useStore((s) => s.playing);
  const loop = useStore((s) => s.loop);
  const mute = useStore((s) => s.mute);
  const onion = useStore((s) => s.onion);
  const fw = useStore((s) => s.tlZoom);
  const layers = curLayers(getState());
  void stack;
  const total = timelineLength(layers);
  const fps = doc.fps;
  const shown = Math.max(total + 40, 100, Math.ceil(frame + 40));
  const scroller = useRef<HTMLDivElement>(null);
  const framesArea = useRef<HTMLDivElement>(null);
  const dragRef = useRef<null | { mode: "cells" | "scrub"; startL: number; startF: number }>(null);
  const waDrag = useRef<null | { mode: "start" | "end" | "move"; f0: number; f1: number; grab: number }>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);

  // follow playhead
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const x = LAYER_W + frame * fw;
    if (x < el.scrollLeft + LAYER_W + 4 || x > el.scrollLeft + el.clientWidth - 30) el.scrollLeft = Math.max(0, x - LAYER_W - 60);
  }, [frame, playing, fw]);

  const pos = (clientX: number, clientY: number) => {
    const r = framesArea.current!.getBoundingClientRect();
    const f = Math.max(0, Math.floor((clientX - r.left) / fw));
    const li = Math.max(0, Math.min(layers.length - 1, Math.floor((clientY - r.top) / ROW)));
    return { f, li };
  };

  const wa = doc.workArea ?? null;
  const waStart = wa ? Math.max(0, Math.round(wa.start)) : 0;
  const waEnd = wa ? Math.max(waStart, Math.round(wa.end)) : 0;

  const startWaDrag = (e: React.PointerEvent, mode: "start" | "end" | "move") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { f } = pos(e.clientX, e.clientY);
    if (!wa) P.setWorkArea(f, f);
    waDrag.current = { mode, f0: wa ? waStart : f, f1: wa ? waEnd : f, grab: f };
    const move = (ev: PointerEvent) => {
      const d = waDrag.current;
      if (!d) return;
      const nf = pos(ev.clientX, ev.clientY).f;
      if (d.mode === "start") P.setWorkArea(Math.min(nf, d.f1), d.f1);
      else if (d.mode === "end") P.setWorkArea(d.f0, Math.max(nf, d.f0));
      else {
        const delta = nf - d.grab;
        const first = Math.max(0, d.f0 + delta);
        P.setWorkArea(first, first + (d.f1 - d.f0));
      }
    };
    const up = () => {
      waDrag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const startCells = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { f, li } = pos(e.clientX, e.clientY);
    const s = getState();
    const ls = curLayers(s);
    const layer = ls[li];
    if (!layer) return;
    A.setActiveLayer(layer.id);
    if (e.shiftKey && s.selFrames) {
      A.selectFrames({ l0: Math.min(s.selFrames.l0, li), l1: Math.max(s.selFrames.l1, li), f0: Math.min(s.selFrames.f0, f), f1: Math.max(s.selFrames.f1, f) });
    } else {
      A.selectFrames({ l0: li, l1: li, f0: f, f1: f });
    }
    A.setFrame(f);
    dragRef.current = { mode: "cells", startL: li, startF: f };
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragUp);
  };
  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { f } = pos(e.clientX, e.clientY);
    A.setFrame(f);
    set({ playing: false });
    dragRef.current = { mode: "scrub", startL: 0, startF: f };
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragUp);
  };
  function onDragMove(e: PointerEvent) {
    const d = dragRef.current;
    if (!d || !framesArea.current) return;
    const { f, li } = pos(e.clientX, e.clientY);
    if (d.mode === "scrub") A.setFrame(f);
    else {
      A.selectFrames({ l0: Math.min(d.startL, li), l1: Math.max(d.startL, li), f0: Math.min(d.startF, f), f1: Math.max(d.startF, f) });
      A.setFrame(f);
    }
  }
  function onDragUp() {
    dragRef.current = null;
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragUp);
  }

  const frameMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const s = getState();
    const { f, li } = pos(e.clientX, e.clientY);
    const ls = curLayers(s);
    if (!ls[li]) return;
    const inSel = s.selFrames && li >= s.selFrames.l0 && li <= s.selFrames.l1 && f >= s.selFrames.f0 && f <= s.selFrames.f1;
    if (!inSel) {
      A.setActiveLayer(ls[li].id);
      A.selectFrames({ l0: li, l1: li, f0: f, f1: f });
      A.setFrame(f);
    }
    openContextMenu(e.clientX, e.clientY, [
      { label: "Create Motion Tween", onClick: () => A.addTween("motion") },
      { label: "Create Shape Tween", onClick: () => A.addTween("shape") },
      { label: "Remove Tween", onClick: A.removeTween },
      { sep: true },
      { label: "Insert Frame", shortcut: "F5", onClick: A.insertFrame },
      { label: "Remove Frames", shortcut: "Shift+F5", onClick: A.removeFrame },
      { label: "Insert Keyframe", shortcut: "F6", onClick: () => A.insertKey(false) },
      { label: "Insert Blank Keyframe", shortcut: "F7", onClick: () => A.insertKey(true) },
      { label: "Clear Keyframe", shortcut: "Shift+F6", onClick: A.clearKey },
      { sep: true },
      { label: "Cut Frames", shortcut: "Ctrl+Alt+X", onClick: () => A.copyFrames(true) },
      { label: "Copy Frames", shortcut: "Ctrl+Alt+C", onClick: () => A.copyFrames(false) },
      { label: "Paste Frames", shortcut: "Ctrl+Alt+V", disabled: !s.clipFrames, onClick: A.pasteFrames },
      { sep: true },
      { label: "Convert Tween to Frame-by-Frame", onClick: A.convertTweenToFrames },
      { label: "Reverse Frames", onClick: A.reverseFrames },
      { sep: true },
      {
        label: "Frame Label…",
        onClick: () => {
          const kf = keyAt(ls[li], f);
          const cur = kf?.label ?? "";
          const next = window.prompt("Frame label", cur);
          if (next !== null) A.setFrameMeta({ label: next.trim() });
        },
      },
      {
        label: "Frame Comment…",
        onClick: () => {
          const kf = keyAt(ls[li], f);
          const cur = kf?.comment ?? "";
          const next = window.prompt("Frame comment", cur);
          if (next !== null) A.setFrameMeta({ comment: next });
        },
      },
      { label: "Set Work Area from Selection", disabled: !s.selFrames, onClick: () => s.selFrames && P.setWorkArea(s.selFrames.f0, s.selFrames.f1) },
      { label: "Clear Work Area", disabled: !wa, onClick: P.clearWorkArea },
    ]);
  };

  const layerMenu = (e: React.MouseEvent, l: Layer) => {
    e.preventDefault();
    A.setActiveLayer(l.id);
    const setType = (t: LayerType) => () => A.updateLayer(l.id, { type: t }, "Layer Type");
    openContextMenu(e.clientX, e.clientY, [
      { label: "New Layer", onClick: () => A.addLayer("normal") },
      { label: "New Audio Layer", onClick: () => A.addLayer("audio") },
      { label: "Duplicate Layer", onClick: () => A.duplicateLayer(l.id) },
      { label: "Rename…", onClick: () => setRenaming(l.id) },
      { sep: true },
      ...(l.type !== "audio"
        ? ([
            { label: "Normal", checked: l.type === "normal", onClick: setType("normal") },
            { label: "Guide (not exported)", checked: l.type === "guide", onClick: setType("guide") },
            { label: "Mask (clips layers below)", checked: l.type === "mask", onClick: setType("mask") },
            { label: "Masked (clipped by mask above)", checked: l.type === "masked", onClick: setType("masked") },
            { sep: true },
          ] as const)
        : []),
      { label: "Delete Layer", danger: true, disabled: layers.length <= 1, onClick: () => A.deleteLayer(l.id) },
    ]);
  };

  // frames that hold a property key of the selected object, per layer
  const propKeyFramesByLayer = new Map<string, number[]>();
  {
    const oid = selIds[0];
    if (oid) {
      for (const l of layers) {
        if (l.type === "audio") continue;
        const frames = new Set<number>();
        for (const k of l.keys) {
          const tracks = k.propKeys?.[oid];
          if (!tracks) continue;
          for (const list of Object.values(tracks)) for (const pk of list ?? []) frames.add(pk.frame);
        }
        if (frames.size) propKeyFramesByLayer.set(l.id, [...frames].sort((a, b) => a - b));
      }
    }
  }
  const layerIdx = layers.findIndex((l) => l.id === activeId);
  const allVisible = layers.every((l) => l.visible);
  const allLocked = layers.every((l) => l.locked);
  const allOutline = layers.every((l) => l.outline);
  const cur = activeLayer();
  const curKf = cur ? cur.keys.find((k) => frame >= k.start && frame < k.start + k.len) : undefined;

  const gridBg = {
    backgroundImage: `linear-gradient(to right, rgba(255,255,255,.07) 1px, transparent 1px), linear-gradient(to right, rgba(255,255,255,.07) 1px, transparent 1px)`,
    backgroundSize: `${fw}px 100%, ${fw * 5}px 100%`,
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-ink-850">
      {/* toolbar */}
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-ink-700 px-2">
        <IconBtn title="First frame (Home)" onClick={() => A.setFrame(0)}><SkipBack size={14} /></IconBtn>
        <IconBtn title="Previous frame (,)" onClick={() => A.stepFrame(-1)}><StepBack size={14} /></IconBtn>
        <button
          title="Play / Pause (Enter)"
          onClick={togglePlay}
          className={cx("grid h-6 w-8 place-items-center rounded", playing ? "bg-accent text-white" : "bg-ink-700 text-ink-100 hover:bg-ink-600")}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <IconBtn title="Next frame (.)" onClick={() => A.stepFrame(1)}><StepForward size={14} /></IconBtn>
        <IconBtn title="Last frame (End)" onClick={A.gotoEnd}><SkipForward size={14} /></IconBtn>
        <IconBtn title="Loop playback" active={loop} onClick={() => set({ loop: !loop })}><Repeat size={14} /></IconBtn>
        <IconBtn title={mute ? "Unmute audio" : "Mute audio"} active={mute} onClick={() => set({ mute: !mute })}>
          {mute ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </IconBtn>
        <div className="mx-2 flex items-center gap-2 rounded bg-ink-900 px-2 py-0.5 font-mono text-[11px] text-ink-100">
          <span title="Current frame">{frame + 1}</span>
          <span className="text-ink-500">/</span>
          <span title="Total frames">{total}</span>
          <span className="text-ink-500">·</span>
          <span title="Time">{(frame / fps).toFixed(2)}s</span>
        </div>
        <NumField className="w-[104px]" label="FPS" value={fps} min={1} max={120} step={1} decimals={0} onChange={(v) => A.setDocProps({ fps: v })} />
        <span className="mx-1 h-4 w-px bg-ink-700" />
        <IconBtn title="Onion skin (Alt+O)" active={onion.on} onClick={() => set({ onion: { ...onion, on: !onion.on } })}><Ghost size={14} /></IconBtn>
        <Btn variant="ghost" active={onion.outline} title="Onion skin outlines" onClick={() => set({ onion: { ...onion, outline: !onion.outline } })} className="px-1.5">Outline</Btn>
        <NumField className="w-[58px]" label="◀" value={onion.before} min={0} max={10} decimals={0} onChange={(v) => set({ onion: { ...onion, before: v } })} />
        <NumField className="w-[58px]" label="▶" value={onion.after} min={0} max={10} decimals={0} onChange={(v) => set({ onion: { ...onion, after: v } })} />
        <label className="flex items-center gap-1" title="Colour of previous frames">
          <span className="text-[10px] text-ink-400">◀</span>
          <input
            type="color"
            value={onion.colorBefore ?? "#3b82f6"}
            onChange={(e) => set({ onion: { ...onion, colorBefore: e.target.value } })}
            className="h-4 w-5 cursor-pointer rounded border border-ink-700 bg-transparent"
          />
        </label>
        <label className="flex items-center gap-1" title="Colour of following frames">
          <span className="text-[10px] text-ink-400">▶</span>
          <input
            type="color"
            value={onion.colorAfter ?? "#22c55e"}
            onChange={(e) => set({ onion: { ...onion, colorAfter: e.target.value } })}
            className="h-4 w-5 cursor-pointer rounded border border-ink-700 bg-transparent"
          />
        </label>
        <NumField
          className="w-[74px]"
          label="Opacity"
          value={onion.opacity ?? 0.6}
          min={0.05}
          max={1}
          step={0.05}
          onChange={(v) => set({ onion: { ...onion, opacity: v } })}
        />
        <div className="ml-auto flex items-center gap-1">
          <IconBtn title="New layer (Ctrl+Shift+N)" onClick={() => A.addLayer("normal")}><Plus size={14} /></IconBtn>
          <IconBtn title="New audio layer" onClick={() => A.addLayer("audio")}><Music size={13} /></IconBtn>
          <IconBtn title="Duplicate layer" onClick={() => A.duplicateLayer()}><Copy size={13} /></IconBtn>
          <IconBtn title="Delete layer" onClick={() => A.deleteLayer()}><Trash2 size={13} /></IconBtn>
          <span className="mx-1 h-4 w-px bg-ink-700" />
          <span className="text-[10px] text-ink-400">Zoom</span>
          <input type="range" min={6} max={36} value={fw} onChange={(e) => set({ tlZoom: +e.target.value })} className="h-3 w-20 accent-[#6d7cff]" />
        </div>
      </div>

      {/* grid */}
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: LAYER_W + shown * fw + 20, minHeight: "100%" }}>
          {/* header */}
          <div className="sticky top-0 z-30 flex bg-ink-850" style={{ height: HEAD }}>
            <div className="sticky left-0 z-40 flex shrink-0 items-center border-b border-r border-ink-700 bg-ink-850 px-2 text-[10px] uppercase tracking-wide text-ink-400" style={{ width: LAYER_W }}>
              <span className="flex-1">Layers</span>
              <button title="Show/hide all" className="grid h-5 w-6 place-items-center hover:text-white" onClick={() => layers.forEach((l) => A.updateLayer(l.id, { visible: !allVisible }, "Visibility"))}>
                {allVisible ? <Eye size={12} /> : <EyeOff size={12} />}
              </button>
              <button title="Lock/unlock all" className="grid h-5 w-6 place-items-center hover:text-white" onClick={() => layers.forEach((l) => A.updateLayer(l.id, { locked: !allLocked }, "Lock"))}>
                {allLocked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
              <button title="Outline all" className="grid h-5 w-6 place-items-center hover:text-white" onClick={() => layers.forEach((l) => A.updateLayer(l.id, { outline: !allOutline }, "Outline"))}>
                <Square size={12} className={allOutline ? "text-accent" : ""} />
              </button>
            </div>
            <div className="relative cursor-pointer border-b border-ink-700" style={{ width: shown * fw, ...gridBg }} onPointerDown={startScrub}>
              {onion.on && (
                <div className="absolute inset-y-0 bg-sky-400/20" style={{ left: Math.max(0, frame - onion.before) * fw, width: (frame - Math.max(0, frame - onion.before) + onion.after + 1) * fw }} />
              )}
              <div className="pointer-events-none absolute inset-y-0 z-[1] bg-playhead" style={{ left: frame * fw, width: fw }} />
              <div className="pointer-events-none absolute bottom-0 z-[1] h-0 w-0 border-x-[5px] border-b-[5px] border-x-transparent border-b-playhead" style={{ left: frame * fw + fw / 2 - 5, bottom: -5 }} />
              {wa && (
                <div
                  className="absolute bottom-0 z-[3] h-[6px] cursor-grab bg-amber-400/70"
                  title={`Work area: frames ${waStart + 1}–${waEnd + 1} · drag to move, edges to resize`}
                  style={{ left: waStart * fw, width: (waEnd - waStart + 1) * fw }}
                  onPointerDown={(e) => startWaDrag(e, "move")}
                >
                  <span className="absolute inset-y-0 -left-1 w-2 cursor-ew-resize rounded-l bg-amber-300" onPointerDown={(e) => startWaDrag(e, "start")} />
                  <span className="absolute inset-y-0 -right-1 w-2 cursor-ew-resize rounded-r bg-amber-300" onPointerDown={(e) => startWaDrag(e, "end")} />
                </div>
              )}
              {Array.from({ length: Math.ceil(shown / 5) }, (_, i) => (
                <span key={i} className="pointer-events-none absolute top-1 pl-1 text-[9px] text-ink-400" style={{ left: i * 5 * fw }}>
                  {i * 5 + 1}
                </span>
              ))}
            </div>
          </div>

          {/* rows */}
          <div className="flex">
            <div className="sticky left-0 z-20 shrink-0 bg-ink-850" style={{ width: LAYER_W }}>
              {layers.map((l, i) => (
                <div
                  key={l.id}
                  draggable={renaming !== l.id}
                  onDragStart={(e) => e.dataTransfer.setData("application/x-ani-layer", l.id)}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes("application/x-ani-layer")) {
                      e.preventDefault();
                      setDropIdx(i);
                    }
                  }}
                  onDragLeave={() => setDropIdx(null)}
                  onDrop={(e) => {
                    const id = e.dataTransfer.getData("application/x-ani-layer");
                    setDropIdx(null);
                    if (id && id !== l.id) A.moveLayer(id, i);
                  }}
                  onPointerDown={() => A.setActiveLayer(l.id)}
                  onContextMenu={(e) => layerMenu(e, l)}
                  className={cx(
                    "flex items-center gap-1 border-b border-r border-ink-700 pr-1 text-[11px]",
                    l.id === activeId ? "bg-accent-soft/60 text-white" : "text-ink-200 hover:bg-ink-800",
                    dropIdx === i && "shadow-[inset_0_2px_0_0_#6d7cff]",
                  )}
                  style={{ height: ROW, paddingLeft: l.type === "masked" ? 18 : 6 }}
                >
                  <span className="h-3 w-1 shrink-0 rounded-full" style={{ background: l.color }} />
                  <LayerIcon l={l} />
                  {renaming === l.id ? (
                    <input
                      autoFocus
                      defaultValue={l.name}
                      onBlur={(e) => {
                        A.updateLayer(l.id, { name: e.target.value.trim() || l.name }, "Rename Layer");
                        setRenaming(null);
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
                      }}
                      className="h-5 min-w-0 flex-1 rounded border border-accent bg-ink-900 px-1 text-[11px] outline-none"
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate" onDoubleClick={() => setRenaming(l.id)} title="Double-click to rename · drag to reorder">
                      {l.name}
                    </span>
                  )}
                  <button className={cx("grid h-5 w-6 place-items-center", l.visible ? "text-ink-300 hover:text-white" : "text-ink-500")} title="Visibility" onClick={() => A.updateLayer(l.id, { visible: !l.visible }, "Visibility")}>
                    {l.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <button className={cx("grid h-5 w-6 place-items-center", l.locked ? "text-amber-300" : "text-ink-500 hover:text-white")} title="Lock" onClick={() => A.updateLayer(l.id, { locked: !l.locked }, "Lock")}>
                    {l.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                  <button className="grid h-5 w-6 place-items-center" title="Outline mode" onClick={() => A.updateLayer(l.id, { outline: !l.outline }, "Outline")}>
                    <Square size={12} fill={l.outline ? "none" : l.color} stroke={l.color} />
                  </button>
                </div>
              ))}
            </div>
            <div ref={framesArea} className="relative" style={{ width: shown * fw }} onPointerDown={startCells} onContextMenu={frameMenu}>
              {layers.map((l, i) => {
                const inSel = sel && i >= sel.l0 && i <= sel.l1;
                return (
                  <div key={l.id} className={cx("relative border-b border-ink-700/80", l.id === activeId ? "bg-white/[0.035]" : "")} style={{ height: ROW, ...gridBg }}>
                    {l.type === "audio" ? (
                      l.clips.map((c) => <Waveform key={c.id} clip={c} fps={fps} fw={fw} />)
                    ) : (
                      l.keys.map((k) => <Span key={k.id} k={k} fw={fw} layer={l} />)
                    )}
                    {(propKeyFramesByLayer.get(l.id) ?? []).map((f) => (
                      <span
                        key={f}
                        title={`Property keyframe at frame ${f + 1}`}
                        className="pointer-events-none absolute top-0.5 z-[2] h-1.5 w-1.5 rotate-45 border border-sky-200/80 bg-sky-400/90"
                        style={{ left: f * fw + fw / 2 - 3 }}
                      />
                    ))}
                    {inSel && <div className="pointer-events-none absolute inset-y-0 bg-accent/30 ring-1 ring-inset ring-accent/70" style={{ left: sel.f0 * fw, width: (sel.f1 - sel.f0 + 1) * fw }} />}
                  </div>
                );
              })}
              <div className="pointer-events-none absolute -top-6 bottom-0 z-10 w-px bg-playhead" style={{ left: frame * fw + fw / 2 }}>
                <div className="absolute -left-[5px] top-0 h-0 w-0 border-x-[5.5px] border-t-[8px] border-x-transparent border-t-playhead" style={{ top: 0 }} />
              </div>
              <div className="pointer-events-none absolute -top-6 bottom-0 z-[5] bg-playhead/15" style={{ left: frame * fw, width: fw }} />
            </div>
          </div>
        </div>
      </div>

      {/* footer info */}
      <div className="flex h-6 shrink-0 items-center gap-3 border-t border-ink-700 px-3 text-[10px] text-ink-400">
        <span>{layers[layerIdx]?.name ?? "—"}</span>
        {curKf?.tween && <span className="rounded bg-ink-700 px-1.5 text-ink-200">{curKf.tween.kind === "motion" ? "Motion tween" : "Shape tween"}</span>}
        {curKf && !curKf.objs.length && layers[layerIdx]?.type !== "audio" && <span className="flex items-center gap-1"><ShieldBan size={10} /> blank keyframe</span>}
        {curKf && cur && cur.type !== "audio" && (
          <div className="flex items-center gap-1">
            <input
              value={curKf.label}
              placeholder="label"
              title="Frame label (used by gotoFrame actions)"
              onFocus={() => beginGesture()}
              onBlur={() => endGesture("Frame Label")}
              onChange={(e) => A.setFrameMeta({ label: e.target.value })}
              className="h-5 w-24 rounded border border-ink-700 bg-ink-900 px-1 text-[10px] outline-none focus:border-accent"
            />
            <input
              value={curKf.comment ?? ""}
              placeholder="comment"
              title="Frame comment"
              onFocus={() => beginGesture()}
              onBlur={() => endGesture("Frame Comment")}
              onChange={(e) => A.setFrameMeta({ comment: e.target.value })}
              className="h-5 w-36 rounded border border-ink-700 bg-ink-900 px-1 text-[10px] outline-none focus:border-accent"
            />
            {FRAME_MARKERS.map((c) => (
              <button
                key={c}
                title={`Marker ${c}`}
                onClick={() => A.setFrameMeta({ marker: curKf.marker === c ? null : c })}
                className={cx("h-3 w-3 rounded-full border", curKf.marker === c ? "border-white" : "border-transparent hover:border-ink-300")}
                style={{ background: c }}
              />
            ))}
          </div>
        )}
        <span className="ml-auto">F5 frame · F6 keyframe · F7 blank keyframe · right-click for more</span>
      </div>
    </div>
  );
}

function Span({ k, fw, layer }: { k: Keyframe; fw: number; layer: Layer }) {
  const blank = k.objs.length === 0;
  const tw = k.tween;
  const hasNext = layer.keys.some((x) => x.start === k.start + k.len);
  const bg = tw
    ? hasNext
      ? tw.kind === "motion"
        ? "bg-[#33437f]"
        : "bg-[#2f6a46]"
      : "bg-red-900/60"
    : blank
      ? "bg-ink-750"
      : "bg-ink-500/80";
  return (
    <div
      className={cx("absolute inset-y-0 border-r border-black/50", bg)}
      style={{ left: k.start * fw, width: k.len * fw }}
      title={
        tw && !hasNext
          ? "Broken tween: needs an end keyframe"
          : [k.label && `Label: ${k.label}`, k.comment && `Comment: ${k.comment}`, k.marker && `Marker: ${k.marker}`].filter(Boolean).join("\n") || undefined
      }
    >
      {k.marker && <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: k.marker }} />}
      {k.comment && <span className="pointer-events-none absolute bottom-0.5 right-1 text-[9px] font-bold text-sky-200/90">c</span>}
      <span
        className={cx("absolute left-[2px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border", blank ? "border-ink-200 bg-transparent" : "border-ink-100 bg-ink-100")}
        style={{ left: Math.max(1, fw / 2 - 5) }}
      />
      {tw && hasNext && k.len > 1 && (
        <div className="absolute inset-y-0 flex items-center" style={{ left: fw, right: 4 }}>
          <div className="h-px flex-1 bg-white/60" />
          <div className="h-0 w-0 border-y-4 border-l-[6px] border-y-transparent border-l-white/70" />
        </div>
      )}
      {!tw && k.len > 1 && <span className="absolute right-[2px] top-1/2 h-3 w-1.5 -translate-y-1/2 rounded-[1px] border border-ink-300/70" />}
      {k.label && <Flag size={10} className="absolute left-1 top-0 text-amber-300" style={{ left: fw + 1 }} />}
      {k.action && <span className="absolute right-3 top-0 text-[9px] font-bold text-amber-300">a</span>}
    </div>
  );
}
