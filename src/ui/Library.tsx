import { useEffect, useRef, useState } from "react";
import { Box, FilePlus2, Image as ImageIcon, MousePointerClick, Music, Play, Pause, Search, Trash2, Upload, Film } from "lucide-react";
import * as A from "../actions";
import { getState, set, useStore } from "../store";
import { getImageData, getSoundData } from "../engine/assets";
import { IconBtn, Select, cx, openContextMenu } from "./common";
import { SymbolThumb, symbolLength } from "./thumbs";
import { pickFile } from "../commands";
import type { SymbolType } from "../model/types";

type Item = { kind: "sym" | "img" | "snd"; id: string; name: string; type: string };

function Preview({ item }: { item: Item | null }) {
  const doc = useStore((s) => s.doc);
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    setPlaying(false);
    setClock(0);
    audio.current?.pause();
  }, [item?.id]);
  useEffect(() => {
    if (!playing || item?.kind !== "sym") return;
    let raf = 0;
    const t0 = performance.now();
    const loop = (t: number) => {
      setClock(((t - t0) / 1000) * doc.fps);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, item?.id, item?.kind, doc.fps]);

  if (!item) return <div className="grid h-[104px] place-items-center border-b border-ink-700 bg-ink-900 text-[11px] text-ink-500">Select an item to preview</div>;
  const len = item.kind === "sym" ? symbolLength(doc, item.id) : 1;
  return (
    <div className="relative border-b border-ink-700 bg-ink-900">
      <div className="grid h-[104px] place-items-center">
        {item.kind === "sym" && <SymbolThumb doc={doc} symbolId={item.id} frame={playing ? Math.floor(clock) % len : 0} clock={clock} w={150} h={96} />}
        {item.kind === "img" && <img src={getImageData(item.id) ?? ""} alt={item.name} className="max-h-[96px] max-w-[200px] rounded object-contain" />}
        {item.kind === "snd" && <Music size={36} className="text-emerald-400" />}
      </div>
      {(item.kind === "sym" && len > 1) || item.kind === "snd" ? (
        <button
          className="absolute bottom-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-white"
          onClick={() => {
            if (item.kind === "snd") {
              const d = getSoundData(item.id);
              if (!d) return;
              if (!audio.current) audio.current = new Audio();
              audio.current.src = d.data;
              void audio.current.play();
            } else setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={12} /> : <Play size={12} />}
        </button>
      ) : null}
    </div>
  );
}

export default function Library() {
  const doc = useStore((s) => s.doc);
  const sel = useStore((s) => s.libSel);
  const [q, setQ] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);

  const items: Item[] = [
    ...Object.values(doc.symbols).map((s) => ({ kind: "sym" as const, id: s.id, name: s.name, type: s.type })),
    ...Object.values(doc.media).map((m) => ({ kind: m.type === "image" ? ("img" as const) : ("snd" as const), id: m.id, name: m.name, type: m.type })),
  ]
    .filter((i) => i.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const cur = items.find((i) => i.id === sel) ?? null;

  const usage = (i: Item) => (i.kind === "sym" ? A.symbolUsage(i.id) : A.mediaUsage(i.id));
  const remove = (i: Item) => {
    const n = usage(i);
    if (n > 0 && !window.confirm(`"${i.name}" is used ${n} time${n > 1 ? "s" : ""}. Deleting it removes every instance. Continue?`)) return;
    if (i.kind === "sym") A.deleteSymbol(i.id);
    else A.deleteMedia(i.id);
  };

  const menu = (e: React.MouseEvent, i: Item) => {
    e.preventDefault();
    set({ libSel: i.id });
    const typeItems =
      i.kind === "sym"
        ? (["graphic", "movieclip", "button"] as SymbolType[]).map((t) => ({
            label: `Type: ${t === "movieclip" ? "Movie Clip" : t[0].toUpperCase() + t.slice(1)}`,
            checked: i.type === t,
            onClick: () => A.setSymbolType(i.id, t),
          }))
        : [];
    openContextMenu(e.clientX, e.clientY, [
      ...(i.kind === "sym"
        ? [
            { label: "Edit Symbol", onClick: () => A.enterSymbol(i.id) },
            { label: "Place on Stage", onClick: () => A.addInstance(i.id) },
            { label: "Swap Selected Instance(s) with This", disabled: !getState().selIds.length, onClick: () => A.swapSymbol(i.id) },
            { label: "Duplicate", onClick: () => A.duplicateSymbol(i.id) },
            { sep: true },
            ...typeItems,
            { sep: true },
          ]
        : i.kind === "img"
          ? [{ label: "Place on Stage", onClick: () => A.addBitmap(i.id) }, { sep: true }]
          : [{ label: "Add to Timeline at Playhead", onClick: () => A.addAudioToTimeline(i.id) }, { sep: true }]),
      { label: "Rename", onClick: () => setRenaming(i.id) },
      { label: "Delete", danger: true, onClick: () => remove(i) },
    ]);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Preview item={cur} />
      <div className="flex items-center gap-1 border-b border-ink-700 p-1.5">
        <div className="relative flex-1">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Search library…" className="h-6 w-full rounded border border-ink-700 bg-ink-900 pl-6 pr-2 text-[11px] outline-none focus:border-accent" />
        </div>
        <span className="text-[10px] text-ink-500">{items.length} items</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-1">
        {items.length === 0 && (
          <div className="mx-3 mt-6 rounded-lg border border-dashed border-ink-600 p-4 text-center text-[11px] leading-relaxed text-ink-400">
            Your library is empty.
            <br />
            Select artwork and press <b className="text-ink-200">F8</b> to convert it to a symbol, or import images & audio.
          </div>
        )}
        {items.map((i) => (
          <div
            key={i.id}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("application/x-ani-lib", `${i.kind}:${i.id}`)}
            onClick={() => set({ libSel: i.id })}
            onDoubleClick={() => i.kind === "sym" && A.enterSymbol(i.id)}
            onContextMenu={(e) => menu(e, i)}
            className={cx("flex cursor-grab items-center gap-2 rounded px-1.5 py-1 active:cursor-grabbing", sel === i.id ? "bg-accent-soft/70 text-white" : "hover:bg-ink-800")}
          >
            {i.kind === "sym" ? (
              <SymbolThumb doc={doc} symbolId={i.id} w={40} h={30} />
            ) : (
              <div className="grid h-[30px] w-10 shrink-0 place-items-center rounded-sm bg-ink-900">
                {i.kind === "img" ? <ImageIcon size={14} className="text-sky-300" /> : <Music size={14} className="text-emerald-300" />}
              </div>
            )}
            <div className="min-w-0 flex-1">
              {renaming === i.id ? (
                <input
                  autoFocus
                  defaultValue={i.name}
                  onBlur={(e) => {
                    if (i.kind === "sym") A.renameSymbol(i.id, e.target.value);
                    else A.renameMedia(i.id, e.target.value);
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
                  }}
                  className="h-5 w-full rounded border border-accent bg-ink-900 px-1 text-[11px] outline-none"
                />
              ) : (
                <div className="truncate text-[11px] font-medium">{i.name}</div>
              )}
              <div className="flex items-center gap-1 text-[10px] text-ink-400">
                {i.kind === "sym" ? (i.type === "movieclip" ? <Film size={9} /> : i.type === "button" ? <MousePointerClick size={9} /> : <Box size={9} />) : null}
                <span>{i.kind === "sym" ? (i.type === "movieclip" ? "Movie Clip" : i.type) : i.kind === "img" ? "Bitmap" : "Sound"}</span>
                <span>· used {usage(i)}×</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1 border-t border-ink-700 p-1.5">
        <IconBtn title="New symbol (Ctrl+F8)" onClick={() => set({ modal: "newSymbol" })}><FilePlus2 size={14} /></IconBtn>
        <IconBtn title="Import image or audio to library" onClick={() => pickFile("image/*,audio/*", (f) => (f.type.startsWith("audio/") ? void A.importAudio(f, false) : void A.importImage(f, false)), true)}><Upload size={14} /></IconBtn>
        {cur?.kind === "sym" && (
          <>
            <button onClick={() => A.addInstance(cur.id)} className="ml-1 rounded bg-ink-700 px-2 py-1 text-[10px] hover:bg-ink-600">Place</button>
            <Select
              value={cur.type as SymbolType}
              onChange={(v) => A.setSymbolType(cur.id, v)}
              options={[{ v: "graphic", l: "Graphic" }, { v: "movieclip", l: "Movie Clip" }, { v: "button", l: "Button" }]}
              className="ml-1"
            />
          </>
        )}
        <IconBtn title="Delete selected item" className="ml-auto" disabled={!cur} onClick={() => cur && remove(cur)}><Trash2 size={14} /></IconBtn>
      </div>
    </div>
  );
}
