import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Box, FilePlus2, Folder, FolderOpen, Image as ImageIcon, Link2, MousePointerClick, Music, Play, Pause, Search, Trash2, Upload, Film, Download } from "lucide-react";
import * as A from "../actions";
import { getState, set, toast, useStore } from "../store";
import { getImageData, getSoundData } from "../engine/assets";
import { IconBtn, Select, cx, openContextMenu } from "./common";
import { SymbolThumb, symbolLength } from "./thumbs";
import { pickFile } from "../commands";
import { exportAsset, libraryFolders, relinkAsset, renameLibraryFolder, setMediaFolder, setSymbolFolder } from "../completion";
import type { SymbolType } from "../model/types";

type Item = { kind: "sym" | "img" | "snd"; id: string; name: string; type: string; folder?: string; missing?: boolean };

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
        {item.kind === "img" && !item.missing && <img src={getImageData(item.id) ?? ""} alt={item.name} className="max-h-[96px] max-w-[200px] rounded object-contain" />}
        {item.kind === "img" && item.missing && (
          <div className="flex flex-col items-center gap-1 text-amber-300">
            <AlertTriangle size={22} />
            <span className="text-[10px]">Missing bitmap — relink the file</span>
          </div>
        )}
        {item.kind === "snd" && <Music size={36} className={item.missing ? "text-amber-300" : "text-emerald-400"} />}
      </div>
      {(item.kind === "sym" && len > 1) || (item.kind === "snd" && !item.missing) ? (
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

const askName = (title: string, def = "") => window.prompt(title, def);

export default function Library() {
  const doc = useStore((s) => s.doc);
  const sel = useStore((s) => s.libSel);
  const [q, setQ] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);

  const folders = libraryFolders(doc);
  const all: Item[] = [
    ...Object.values(doc.symbols).map((s) => ({ kind: "sym" as const, id: s.id, name: s.name, type: s.type, folder: s.folder })),
    ...Object.values(doc.media).map((m) => ({
      kind: m.type === "image" ? ("img" as const) : ("snd" as const),
      id: m.id,
      name: m.name,
      type: m.type,
      folder: m.folder,
      missing: m.missing,
    })),
  ];
  // A folder shows its own items plus everything in its subfolders.
  const inFolder = (f?: string) => !folder || (f ?? "") === folder || (f ?? "").startsWith(folder + "/");
  const items = all
    .filter((i) => i.name.toLowerCase().includes(q.toLowerCase()) && inFolder(i.folder))
    .sort((a, b) => (a.folder ?? "").localeCompare(b.folder ?? "") || a.name.localeCompare(b.name));
  const cur = all.find((i) => i.id === sel) ?? null;
  const missingCount = all.filter((i) => i.missing).length;

  const usage = (i: Item) => (i.kind === "sym" ? A.symbolUsage(i.id) : A.mediaUsage(i.id));
  const remove = (i: Item) => {
    const n = usage(i);
    if (n > 0 && !window.confirm(`"${i.name}" is used ${n} time${n > 1 ? "s" : ""}. Deleting it removes every instance. Continue?`)) return;
    if (i.kind === "sym") A.deleteSymbol(i.id);
    else A.deleteMedia(i.id);
  };

  const moveTo = (i: Item) => {
    const next = askName(`Folder for “${i.name}” (use / for subfolders, empty to move out)`, i.folder ?? "");
    if (next === null) return;
    if (i.kind === "sym") setSymbolFolder(i.id, next.trim());
    else setMediaFolder(i.id, next.trim());
    toast(next.trim() ? `Moved to ${next.trim()}` : "Moved out of folders");
  };

  const relink = (i: Item) => {
    pickFile("image/*,audio/*", (f) => void relinkAsset(i.id, f), false);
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
            { sep: true as const },
            ...typeItems,
            { sep: true as const },
          ]
        : i.kind === "img"
          ? [{ label: "Place on Stage", onClick: () => A.addBitmap(i.id) }, { sep: true as const }]
          : [{ label: "Add to Timeline at Playhead", onClick: () => A.addAudioToTimeline(i.id) }, { sep: true as const }]),
      { label: "Move to Folder…", onClick: () => moveTo(i) },
      ...(i.folder ? [{ label: "Remove from Folder", onClick: () => (i.kind === "sym" ? setSymbolFolder(i.id, "") : setMediaFolder(i.id, "")) }] : []),
      ...(i.kind === "sym" ? [] : [{ label: i.missing ? "Relink…" : "Replace File…", onClick: () => relink(i) }]),
      ...(i.kind === "sym" ? [] : [{ label: "Export Asset…", onClick: () => exportAsset(i.id) }]),
      { sep: true as const },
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
      {folders.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-b border-ink-700 bg-ink-850 px-1.5 py-1">
          <button
            onClick={() => setFolder(null)}
            className={cx("flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]", !folder ? "bg-accent text-white" : "text-ink-300 hover:bg-ink-700")}
          >
            <FolderOpen size={10} /> All
          </button>
          {folders.map((f) => (
            <button
              key={f}
              onClick={() => setFolder(f)}
              onContextMenu={(e) => {
                e.preventDefault();
                openContextMenu(e.clientX, e.clientY, [
                  { label: "Rename Folder…", onClick: () => { const n = askName(`Rename “${f}” to`, f); if (n) renameLibraryFolder(f, n); } },
                  { label: "Show Only This Folder", onClick: () => setFolder(f) },
                ]);
              }}
              title={`${f} — right-click to rename`}
              className={cx("flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]", folder === f ? "bg-accent text-white" : "text-ink-300 hover:bg-ink-700")}
            >
              <Folder size={10} /> {f}
            </button>
          ))}
        </div>
      )}
      {missingCount > 0 && (
        <button
          onClick={() => toast(`${missingCount} library item${missingCount > 1 ? "s are" : " is"} missing — right-click and choose Relink…`)}
          className="flex items-center gap-1.5 border-b border-amber-500/30 bg-amber-500/10 px-2 py-1 text-left text-[10px] text-amber-200"
        >
          <AlertTriangle size={11} /> {missingCount} missing asset{missingCount > 1 ? "s" : ""} · relink to restore
        </button>
      )}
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
                {i.missing ? <AlertTriangle size={14} className="text-amber-300" /> : i.kind === "img" ? <ImageIcon size={14} className="text-sky-300" /> : <Music size={14} className="text-emerald-300" />}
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
                {i.folder && <span className="truncate text-ink-500">· {i.folder}</span>}
                <span>· used {usage(i)}×</span>
                {i.missing && <span className="text-amber-300">· missing</span>}
              </div>
            </div>
            {i.missing && (
              <button
                title="Relink this asset to a file"
                onClick={(e) => { e.stopPropagation(); relink(i); }}
                className="rounded bg-amber-500/20 p-1 text-amber-200 hover:bg-amber-500/30"
              >
                <Link2 size={12} />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1 border-t border-ink-700 p-1.5">
        <IconBtn title="New symbol (Ctrl+F8)" onClick={() => set({ modal: "newSymbol" })}><FilePlus2 size={14} /></IconBtn>
        <IconBtn title="Import image or audio to library" onClick={() => pickFile("image/*,audio/*", (f) => (f.type.startsWith("audio/") ? void A.importAudio(f, false) : void A.importImage(f, false)), true)}><Upload size={14} /></IconBtn>
        <IconBtn
          title={cur ? (cur.kind === "sym" ? "Move symbol to a folder" : "Move asset to a folder") : "Select an item first"}
          disabled={!cur}
          onClick={() => cur && moveTo(cur)}
        >
          <Folder size={14} />
        </IconBtn>
        <IconBtn title={cur && cur.kind !== "sym" ? "Export this asset to a file" : "Select a bitmap or sound first"} disabled={!cur || cur.kind === "sym"} onClick={() => cur && exportAsset(cur.id)}>
          <Download size={14} />
        </IconBtn>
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
