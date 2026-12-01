import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Keyboard, Loader2, RotateCcw, Search, Upload } from "lucide-react";
import * as A from "../actions";
import { getState, mutate, set, toast, useStore } from "../store";
import { COMMANDS, comboFor, eventCombo, findCmd, pickFile } from "../commands";
import { Btn, ColorField, Modal, NumField, Select, cx } from "./common";
import type { SymbolType } from "../model/types";
import {
  docLength, exportGIF, exportHTML5, exportPNG, exportSequence, exportSVG, exportSpriteSheet,
  exportVectorHTML5, exportWebM, videoSupport, type Token,
} from "../io/exporters";
import TestMovie from "./TestMovie";
import { resetPrefs, setPrefs, usePrefs } from "../prefs";
import { deleteExportProfile, runBatchExport, saveExportProfile } from "../completion";
import { frameSize } from "../model/aspect";
import { listHistory, parseProject, backupProjectFile, safeName, downloadBlob } from "../io/project";
import { missingAssets, validateDoc } from "../model/migrate";
import { loadDocument } from "../store";
import { Check as _Check } from "./common";
import { Check } from "./common";
import type { FilterDef as _FilterDef } from "../model/types";

// ------------------------------------------------------------------ document settings
function DocSettings() {
  const d = getState().doc;
  const [name, setName] = useState(d.name);
  const [w, setW] = useState(d.w);
  const [h, setH] = useState(d.h);
  const [fps, setFps] = useState(d.fps);
  const [bg, setBg] = useState(d.bg);
  const [grid, setGrid] = useState(d.grid.size);
  const [target, setTarget] = useState(d.target);
  const meta = d.meta;
  const [units, setUnits] = useState(meta?.units ?? "px");
  const [ppi, setPpi] = useState(meta?.resolution ?? 72);
  const [transparentStage, setTransparentStage] = useState(meta?.transparent ?? false);
  const [loopPlay, setLoopPlay] = useState(meta?.loop ?? true);
  const [exportScale, setExportScale] = useState(meta?.exportScale ?? 1);
  const [profile, setProfile] = useState(meta?.colorProfile ?? "sRGB");
  const [author, setAuthor] = useState(meta?.author ?? "");
  const [pixelAspect, setPixelAspect] = useState(meta?.pixelAspect ?? 1);
  const [displayAspect, setDisplayAspect] = useState(meta?.displayAspect ?? +(w / h).toFixed(4));
  const ok = w >= 16 && w <= 8192 && h >= 16 && h <= 8192 && fps >= 1 && fps <= 120 && grid >= 2;
  // Output size the exporters will produce with these aspect settings.
  const outSize = frameSize({ ...d, w: Math.round(w), h: Math.round(h), meta: { ...(d.meta ?? {}), pixelAspect, displayAspect } } as typeof d, 1);
  return (
    <Modal
      title="Document Settings"
      onClose={() => set({ modal: null })}
      footer={
        <>
          <Btn onClick={() => set({ modal: null })}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!ok}
            onClick={() => {
              mutate("Document Settings", (doc) => {
                doc.name = name.trim() || doc.name;
                doc.w = Math.round(w);
                doc.h = Math.round(h);
                doc.fps = Math.round(fps);
                doc.bg = bg;
                doc.grid.size = grid;
                doc.target = target;
                doc.meta = {
                  units, resolution: Math.round(ppi), transparent: transparentStage,
                  orientation: w >= h ? "landscape" : "portrait", loop: loopPlay,
                  defaultLayerType: doc.meta?.defaultLayerType ?? "normal",
                  defaultSymbolType: doc.meta?.defaultSymbolType ?? "movieclip",
                  exportScale, colorProfile: profile,
                  createdAt: doc.meta?.createdAt ?? new Date().toISOString(),
                  modifiedAt: new Date().toISOString(), author,
                  pixelAspect, displayAspect,
                };
              });
              set({ modal: null, fitTick: getState().fitTick + 1 });
            }}
          >
            Apply
          </Btn>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-[11px] text-ink-400">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="h-7 w-full rounded border border-ink-700 bg-ink-900 px-2 text-[12px] outline-none focus:border-accent" />
        </label>
        <div className="grid grid-cols-3 gap-3">
          <NumField label="W" suffix="px" value={w} min={16} max={8192} decimals={0} onChange={setW} />
          <NumField label="H" suffix="px" value={h} min={16} max={8192} decimals={0} onChange={setH} />
          <NumField label="F" suffix="fps" value={fps} min={1} max={120} decimals={0} onChange={setFps} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <ColorField label="Stage" value={bg} onChange={setBg} />
          <NumField label="G" suffix="px grid" value={grid} min={2} max={500} decimals={0} onChange={setGrid} />
        </div>
        <div className="flex items-center gap-2">
          <span className="w-12 text-[11px] text-ink-400">Target</span>
          <Select value={target} onChange={setTarget} className="flex-1" options={[{ v: "html5", l: "HTML5 Canvas" }, { v: "video", l: "Video / animated GIF" }]} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <span className="mb-1 block text-[11px] text-ink-400">Units</span>
            <Select value={units} onChange={setUnits} className="w-full" options={[{ v: "px", l: "Pixels" }, { v: "in", l: "Inches" }, { v: "cm", l: "Centimetres" }, { v: "mm", l: "Millimetres" }]} />
          </div>
          <NumField label="PPI" value={ppi} min={36} max={600} decimals={0} onChange={setPpi} />
          <NumField label="Export ×" value={exportScale} min={0.1} max={8} step={0.25} onChange={setExportScale} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <NumField label="Pixel aspect" value={pixelAspect} min={0.05} max={10} step={0.05} onChange={setPixelAspect} />
          <NumField label="Display aspect" value={displayAspect} min={0.05} max={10} step={0.05} onChange={setDisplayAspect} />
        </div>
        <p className="rounded border border-ink-700 p-2 text-[10px] leading-relaxed text-ink-500">
          Pixel aspect &gt; 1 widens every pixel (anamorphic); display aspect is the final frame ratio,
          defaulting to {w} × {h} = {(w / h).toFixed(3)}. Output size becomes{" "}
          <b className="text-ink-200">
            {outSize.w} × {outSize.h}
          </b>{" "}
          px in image, GIF, video, sprite-sheet and HTML5 exports (and in the SVG viewBox). The editing
          stage keeps design-resolution square pixels so drawing and hit-testing stay exact.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="mb-1 block text-[11px] text-ink-400">Colour profile</span>
            <Select value={profile} onChange={setProfile} className="w-full" options={[{ v: "sRGB", l: "sRGB" }, { v: "Display P3", l: "Display P3 (metadata)" }, { v: "Adobe RGB", l: "Adobe RGB (metadata)" }]} />
          </div>
          <label className="block">
            <span className="mb-1 block text-[11px] text-ink-400">Author</span>
            <input value={author} onChange={(e) => setAuthor(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="h-7 w-full rounded border border-ink-700 bg-ink-900 px-2 text-[12px] outline-none focus:border-accent" />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4 rounded border border-ink-700 p-2">
          <Check checked={transparentStage} onChange={setTransparentStage} label="Transparent stage (default for image exports)" />
          <Check checked={loopPlay} onChange={setLoopPlay} label="Loop playback by default" />
        </div>
        <p className="text-[10px] leading-relaxed text-ink-500">
          Units, PPI and colour profile are document metadata (Canvas is always sRGB); they are saved with the project and used to
          derive metadata defaults. Transparent stage pre-selects transparency in the Export dialog. Orientation is derived from the
          stage size.
        </p>
        {!ok && <p className="text-[11px] text-red-300">Stage must be 16–8192 px, frame rate 1–120 fps.</p>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ symbols
const TYPES: { v: SymbolType; l: string; d: string }[] = [
  { v: "movieclip", l: "Movie Clip", d: "Own timeline that plays independently" },
  { v: "graphic", l: "Graphic", d: "Synced to the parent timeline, supports loop & frame picker" },
  { v: "button", l: "Button", d: "Up · Over · Down frames, reacts in Test Movie" },
];
function TypePicker({ value, onChange }: { value: SymbolType; onChange: (t: SymbolType) => void }) {
  return (
    <div className="space-y-1.5">
      {TYPES.map((t) => (
        <button key={t.v} onClick={() => onChange(t.v)} className={cx("flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left", value === t.v ? "border-accent bg-accent/10" : "border-ink-700 hover:border-ink-500")}>
          <span className={cx("h-3 w-3 rounded-full border-2", value === t.v ? "border-accent bg-accent" : "border-ink-500")} />
          <div>
            <div className="text-[12px] font-semibold text-ink-100">{t.l}</div>
            <div className="text-[10px] text-ink-400">{t.d}</div>
          </div>
        </button>
      ))}
    </div>
  );
}
function nextSymbolName() {
  const n = Object.keys(getState().doc.symbols).length + 1;
  return `Symbol ${n}`;
}
function ConvertModal() {
  const [name, setName] = useState(nextSymbolName);
  const [type, setType] = useState<SymbolType>("movieclip");
  const [reg, setReg] = useState<[number, number]>([0.5, 0.5]);
  const submit = () => A.convertToSymbol(name.trim() || "Symbol", type, reg);
  return (
    <Modal title="Convert to Symbol" onClose={() => set({ modal: null })} footer={<><Btn onClick={() => set({ modal: null })}>Cancel</Btn><Btn variant="primary" onClick={submit}>OK</Btn></>}>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-[11px] text-ink-400">Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") submit(); }} className="h-7 w-full rounded border border-ink-700 bg-ink-900 px-2 text-[12px] outline-none focus:border-accent" />
        </label>
        <div className="flex gap-4">
          <div className="flex-1"><TypePicker value={type} onChange={setType} /></div>
          <div>
            <span className="mb-1 block text-[11px] text-ink-400">Registration</span>
            <div className="grid grid-cols-3 gap-1">
              {[0, 0.5, 1].flatMap((y) => [0, 0.5, 1].map((x) => (
                <button key={`${x}${y}`} onClick={() => setReg([x, y])} className={cx("h-7 w-7 rounded border", reg[0] === x && reg[1] === y ? "border-accent bg-accent" : "border-ink-600 bg-ink-900 hover:border-ink-400")} />
              )))}
            </div>
            <p className="mt-1 w-24 text-[10px] text-ink-500">Pivot for rotation & scaling.</p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
function NewSymbolModal() {
  const [name, setName] = useState(nextSymbolName);
  const [type, setType] = useState<SymbolType>("movieclip");
  const submit = () => A.newSymbol(name.trim() || "Symbol", type);
  return (
    <Modal title="Create New Symbol" onClose={() => set({ modal: null })} footer={<><Btn onClick={() => set({ modal: null })}>Cancel</Btn><Btn variant="primary" onClick={submit}>OK</Btn></>}>
      <div className="space-y-3">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") submit(); }} className="h-7 w-full rounded border border-ink-700 bg-ink-900 px-2 text-[12px] outline-none focus:border-accent" />
        <TypePicker value={type} onChange={setType} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ export
type Fmt = "png" | "jpg" | "svg" | "png-seq" | "svg-seq" | "gif" | "webm" | "html5" | "vector-html5" | "spritesheet";
const FORMATS: { id: Fmt; label: string; ext: string; note: string }[] = [
  { id: "png", label: "PNG image", ext: ".png", note: "Single frame, optional transparency." },
  { id: "jpg", label: "JPEG image", ext: ".jpg", note: "Single frame, flattened on the stage color." },
  { id: "svg", label: "SVG", ext: ".svg", note: "Single frame as resolution-independent vector. Tint colour effects are not represented." },
  { id: "png-seq", label: "PNG sequence", ext: ".zip", note: "Numbered PNG frames bundled in a ZIP archive." },
  { id: "svg-seq", label: "SVG sequence", ext: ".zip", note: "Numbered SVG frames bundled in a ZIP archive." },
  { id: "gif", label: "Animated GIF", ext: ".gif", note: "256-colour median-cut palette, loops forever." },
  { id: "webm", label: "Video (WebM)", ext: ".webm", note: "Recorded in real time with the browser's encoder, includes audio layers. MP4/H.264 is not available in-browser." },
  { id: "html5", label: "HTML5 player", ext: ".html", note: "Self-contained page with the animation baked to frames and a canvas player." },
  { id: "vector-html5", label: "Vector HTML5", ext: ".zip", note: "index.html + runtime.js + assets: real vector paths, buttons and audio redrawn every frame. Not a timeline-editable CreateJS project." },
  { id: "spritesheet", label: "Sprite sheet", ext: ".zip", note: "PNG texture atlas plus sheet.json (TexturePacker-style) and manifest.json grid metadata." },
];

function ExportModal() {
  const s = getState();
  const doc = s.doc;
  const total = docLength(doc);
  const [fmt, setFmt] = useState<Fmt>("png");
  const [range, setRange] = useState<"current" | "all" | "custom">("all");
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(total);
  const [scale, setScale] = useState(doc.meta?.exportScale ?? 1);
  const [transparent, setTransparent] = useState(doc.meta?.transparent ?? false);
  const [quality, setQuality] = useState(0.85);
  const [loop, setLoop] = useState(true);
  const [audio, setAudio] = useState(true);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState(0);
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const tok = useRef<Token>({ cancelled: false });
  const vs = videoSupport();
  const [, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);
  const profiles = getState().doc.exportProfiles ?? [];
  const [batchMsg, setBatchMsg] = useState("");

  const single = fmt === "png" || fmt === "jpg" || fmt === "svg";
  const f0 = single || range === "current" ? s.frame : range === "all" ? 0 : Math.max(0, Math.min(total, from) - 1);
  const f1 = single || range === "current" ? s.frame : range === "all" ? total - 1 : Math.max(f0, Math.min(total, to) - 1);
  const n = f1 - f0 + 1;
  const fs = frameSize(doc, scale);
  const px = `${fs.w}×${fs.h}`;
  const fmtInfo = FORMATS.find((f) => f.id === fmt)!;
  const bigWarn = !single && fmt !== "svg-seq" && doc.w * scale * doc.h * scale * n > 400_000_000;

  useEffect(() => () => { tok.current.cancelled = true; }, []);

  const run = async () => {
    tok.current = { cancelled: false };
    setBusy(true);
    setResult(null);
    setProg(0);
    const onP = (p: number, m?: string) => {
      setProg(p);
      if (m) setMsg(m);
    };
    try {
      let size = 0;
      let count = 1;
      if (fmt === "png" || fmt === "jpg") size = await exportPNG(doc, f0, scale, transparent, fmt === "jpg", quality);
      else if (fmt === "svg") size = exportSVG(doc, f0);
      else if (fmt === "png-seq") ({ size, count } = await exportSequence(doc, f0, f1, scale, transparent, "png", onP, tok.current));
      else if (fmt === "svg-seq") ({ size, count } = await exportSequence(doc, f0, f1, scale, false, "svg", onP, tok.current));
      else if (fmt === "gif") ({ size, count } = await exportGIF(doc, f0, f1, scale, onP, tok.current));
      else if (fmt === "webm") ({ size, count } = await exportWebM(doc, f0, f1, scale, audio, onP, tok.current));
      else if (fmt === "html5") ({ size, count } = await exportHTML5(doc, f0, f1, scale, quality, loop, onP, tok.current));
      else if (fmt === "vector-html5") ({ size, count } = await exportVectorHTML5(doc, f0, f1, scale, { loop, transparent, autoplay: true }, onP, tok.current));
      else ({ size, count } = await exportSpriteSheet(doc, f0, f1, scale, { padding: 2 }, onP, tok.current));
      setProg(1);
      setResult({ ok: true, text: `Exported ${count} frame${count > 1 ? "s" : ""} · ${(size / 1024).toFixed(size > 1024 * 1024 ? 0 : 1)} KB. Check your downloads.` });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message === "Cancelled" ? "Export cancelled." : `Export failed: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Export"
      width={640}
      onClose={() => { tok.current.cancelled = true; set({ modal: null }); }}
      footer={
        <>
          {busy ? <Btn variant="danger" onClick={() => (tok.current.cancelled = true)}>Cancel export</Btn> : <Btn onClick={() => set({ modal: null })}>Close</Btn>}
          <Btn variant="primary" disabled={busy || (fmt === "webm" && !vs.ok) || (n > 1 && f1 < f0)} onClick={run}>
            {busy ? <><Loader2 size={12} className="animate-spin" /> Exporting…</> : `Export ${fmtInfo.label}`}
          </Btn>
        </>
      }
    >
      <div className="grid grid-cols-[170px_1fr] gap-4">
        <div className="space-y-1">
          {FORMATS.map((f) => (
            <button key={f.id} disabled={busy} onClick={() => { setFmt(f.id); setResult(null); }} className={cx("flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-[12px]", fmt === f.id ? "bg-accent text-white" : "text-ink-200 hover:bg-ink-700")}>
              {f.label}
              <span className="text-[10px] opacity-60">{f.ext}</span>
            </button>
          ))}
        </div>
        <div className="space-y-3">
          <p className="rounded-lg bg-ink-850 p-2.5 text-[11px] leading-relaxed text-ink-300">{fmtInfo.note}</p>
          {!single && (
            <div>
              <div className="mb-1 text-[11px] text-ink-400">Frame range</div>
              <div className="flex flex-wrap items-center gap-2">
                {([["all", "Entire movie"], ["current", "Current frame"], ["custom", "Range"]] as const).map(([v, l]) => (
                  <Btn key={v} variant="ghost" active={range === v} onClick={() => setRange(v)}>{l}</Btn>
                ))}
                {range === "custom" && (
                  <>
                    <NumField className="w-20" label="▶" value={from} min={1} max={total} decimals={0} onChange={setFrom} />
                    <NumField className="w-20" label="■" value={to} min={1} max={total} decimals={0} onChange={setTo} />
                  </>
                )}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {fmt !== "svg" && fmt !== "svg-seq" && (
              <div>
                <div className="mb-1 text-[11px] text-ink-400">Scale · {px}px</div>
                <div className="flex gap-1">
                  {[0.25, 0.5, 1, 2].map((v) => <Btn key={v} variant="ghost" active={scale === v} onClick={() => setScale(v)}>{v}×</Btn>)}
                </div>
              </div>
            )}
            {(fmt === "png" || fmt === "png-seq") && (
              <label className="flex items-center gap-2 self-end text-[11px] text-ink-200"><input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} className="accent-[#6d7cff]" /> Transparent background</label>
            )}
            {(fmt === "jpg" || fmt === "html5") && (
              <div>
                <div className="mb-1 text-[11px] text-ink-400">Quality · {Math.round(quality * 100)}%</div>
                <input type="range" min={0.3} max={1} step={0.05} value={quality} onChange={(e) => setQuality(+e.target.value)} className="w-full accent-[#6d7cff]" />
              </div>
            )}
            {(fmt === "html5" || fmt === "vector-html5") && <label className="flex items-center gap-2 self-end text-[11px] text-ink-200"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} className="accent-[#6d7cff]" /> Loop playback</label>}
            {fmt === "vector-html5" && <label className="flex items-center gap-2 self-end text-[11px] text-ink-200"><input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} className="accent-[#6d7cff]" /> Transparent background</label>}
            {fmt === "webm" && <label className="flex items-center gap-2 self-end text-[11px] text-ink-200"><input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} className="accent-[#6d7cff]" /> Include audio layers</label>}
          </div>
          {fmt === "webm" && !vs.ok && <p className="flex items-center gap-2 rounded-lg bg-red-500/15 p-2 text-[11px] text-red-200"><AlertTriangle size={14} /> This browser has no WebM recording support. Try GIF or an image sequence.</p>}
          {fmt === "webm" && vs.ok && <p className="text-[10px] text-ink-500">Codec: {vs.mime} · duration ≈ {(n / doc.fps).toFixed(1)}s (recorded live).</p>}
          {bigWarn && <p className="flex items-center gap-2 rounded-lg bg-amber-500/15 p-2 text-[11px] text-amber-200"><AlertTriangle size={14} /> This export is very large and may exhaust browser memory — lower the scale or range.</p>}
          <div className="rounded-lg border border-ink-700 p-2.5 text-[11px] text-ink-300">
            Output: <b className="text-ink-100">{single ? `frame ${f0 + 1}` : `${n} frame${n > 1 ? "s" : ""} (${f0 + 1}–${f1 + 1})`}</b> · {fmt.startsWith("svg") ? "vector" : px + " px"} · {doc.fps} fps
          </div>
          {(busy || result) && (
            <div className="space-y-1.5">
              {busy && (
                <>
                  <div className="h-2 overflow-hidden rounded-full bg-ink-700"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.round(prog * 100)}%` }} /></div>
                  <div className="text-[11px] text-ink-400">{msg || "Working…"} · {Math.round(prog * 100)}%</div>
                </>
              )}
              {result && (
                <div className={cx("flex items-start gap-2 rounded-lg p-2.5 text-[11px]", result.ok ? "bg-emerald-500/15 text-emerald-200" : "bg-red-500/15 text-red-200")}>
                  {result.ok ? <CheckCircle2 size={14} className="mt-px shrink-0" /> : <AlertTriangle size={14} className="mt-px shrink-0" />}
                  {result.text}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 space-y-1.5 rounded-lg border border-ink-700 p-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-wide text-ink-400">Export profiles</span>
          <span className="text-[10px] text-ink-500">{profiles.length} saved</span>
          <Btn
            className="ml-auto"
            disabled={busy}
            onClick={() => {
              const name = window.prompt("Profile name", `${fmtInfo.label} ${Math.round(scale * 100)}%`);
              if (name === null) return;
              saveExportProfile(name, { format: fmt, scale, from: f0 + 1, to: f1 + 1, transparent, quality });
              setBatchMsg(`Saved profile “${name.trim() || fmtInfo.label}”`);
              refresh();
            }}
          >
            Save current settings
          </Btn>
          <Btn
            variant="primary"
            disabled={busy || profiles.length === 0}
            onClick={async () => {
              tok.current = { cancelled: false };
              setBusy(true);
              setResult(null);
              setBatchMsg("Running batch…");
              const res = await runBatchExport(profiles, (i, total, label) => setBatchMsg(`Exporting ${i + 1}/${total} · ${label}`));
              setBusy(false);
              setBatchMsg(res.failed.length ? `${res.ok} exported · failed: ${res.failed.join(" | ")}` : `${res.ok} profile${res.ok === 1 ? "" : "s"} exported`);
              setResult({ ok: res.failed.length === 0, text: res.failed.length ? `Batch finished with ${res.failed.length} error(s).` : `Batch exported ${res.ok} file${res.ok === 1 ? "" : "s"}. Check your downloads.` });
            }}
          >
            Batch export all
          </Btn>
        </div>
        {profiles.length === 0 && <p className="text-[10px] text-ink-500">Save the current format, range and scale as a profile to build a one-click batch.</p>}
        {profiles.map((p) => (
          <div key={p.id} className="flex items-center gap-1.5 rounded bg-ink-850 px-1.5 py-1 text-[10px]">
            <span className="flex-1 truncate text-ink-200">{p.name}</span>
            <span className="text-ink-500">{p.format} · {p.from}-{p.to} · {p.scale}×</span>
            <button
              className="text-ink-400 hover:text-accent"
              onClick={() => {
                setFmt(p.format as Fmt);
                setScale(p.scale);
                setTransparent(p.transparent);
                setQuality(p.quality);
                setRange("custom");
                setFrom(Math.max(1, p.from));
                setTo(Math.min(total, Math.max(p.from, p.to)));
              }}
            >
              load
            </button>
            <button className="text-ink-500 hover:text-red-300" onClick={() => { deleteExportProfile(p.id); refresh(); }}>remove</button>
          </div>
        ))}
        {batchMsg && <p className="text-[10px] text-ink-400">{batchMsg}</p>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ shortcuts
function ShortcutsModal() {
  const overrides = useStore((s) => s.shortcuts);
  const [q, setQ] = useState("");
  const [capturing, setCapturing] = useState<string | null>(null);
  const [warn, setWarn] = useState("");

  const save = (o: Record<string, string>) => {
    set({ shortcuts: o });
    try {
      localStorage.setItem("anistudio:shortcuts", JSON.stringify(o));
    } catch {
      /* ignore */
    }
  };

  // Conflict scan: any combo bound to more than one command (possible after an
  // imported shortcut file or a hand-edited profile).
  const bound = new Map<string, string[]>();
  for (const c of COMMANDS) {
    const combo = comboFor(c, overrides);
    if (!combo) continue;
    bound.set(combo, [...(bound.get(combo) ?? []), c.label]);
  }
  const conflicts = [...bound.entries()].filter(([, list]) => list.length > 1);

  const exportShortcuts = () => {
    const data = JSON.stringify({ version: 1, app: "Animation Studio", shortcuts: overrides }, null, 2);
    downloadBlob(new Blob([data], { type: "application/json" }), "anistudio-shortcuts.json");
  };

  const importShortcuts = () => {
    pickFile(".json", async (f) => {
      try {
        const raw = JSON.parse(await f.text()) as { shortcuts?: Record<string, string> };
        const src = raw.shortcuts ?? (raw as Record<string, string>);
        const clean: Record<string, string> = {};
        for (const [id, combo] of Object.entries(src)) {
          if (typeof combo !== "string") continue;
          if (!COMMANDS.some((c) => c.id === id)) continue;
          clean[id] = combo;
        }
        const n = Object.keys(clean).length;
        if (!n) throw new Error("no known commands");
        save({ ...getState().shortcuts, ...clean });
        setWarn(`Imported ${n} binding${n === 1 ? "" : "s"} — check the conflict list above.`);
      } catch (err) {
        setWarn(`That file is not a shortcut profile (${(err as Error).message}).`);
      }
    });
  };

  useEffect(() => {
    if (!capturing) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return setCapturing(null);
      const combo = e.key === "Backspace" && !e.ctrlKey && !e.altKey ? "" : eventCombo(e);
      if (combo === "" && e.key !== "Backspace") return;
      const o = { ...getState().shortcuts };
      if (combo) {
        const other = findCmd(combo, o);
        if (other && other.id !== capturing) {
          o[other.id] = "";
          setWarn(`“${combo}” was used by “${other.label}” — that binding was cleared.`);
        } else setWarn("");
      }
      o[capturing] = combo;
      save(o);
      setCapturing(null);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [capturing]);

  const cats = Array.from(new Set(COMMANDS.map((c) => c.cat)));
  return (
    <Modal
      title="Keyboard Shortcuts"
      width={620}
      onClose={() => set({ modal: null })}
      footer={<><Btn onClick={() => { save({}); setWarn(""); toast("Shortcuts reset to defaults"); }}><RotateCcw size={12} /> Reset to defaults</Btn><Btn variant="primary" onClick={() => set({ modal: null })}>Done</Btn></>}
    >
      <div className="mb-3 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Filter commands…" className="h-7 w-full rounded border border-ink-700 bg-ink-900 pl-7 pr-2 text-[12px] outline-none focus:border-accent" />
        </div>
        <span className="flex items-center gap-1 text-[10px] text-ink-500"><Keyboard size={12} /> click a key, press the new combo · Backspace clears</span>
      </div>
      {warn && <p className="mb-2 rounded bg-amber-500/15 p-2 text-[11px] text-amber-200">{warn}</p>}
      <div className={cx("mb-2 rounded p-2 text-[11px]", conflicts.length ? "bg-red-500/15 text-red-200" : "bg-emerald-500/10 text-emerald-200")}>
        {conflicts.length ? (
          <>
            <b>{conflicts.length} conflicting binding{conflicts.length === 1 ? "" : "s"}:</b>{" "}
            {conflicts.map(([combo, list]) => `${combo} → ${list.join(" / ")}`).join(" · ")}
          </>
        ) : (
          "No shortcut conflicts — every combo is bound once."
        )}
      </div>
      <div className="mb-2 flex gap-1.5">
        <Btn onClick={exportShortcuts}><Download size={12} /> Export shortcuts</Btn>
        <Btn onClick={importShortcuts}><Upload size={12} /> Import shortcuts</Btn>
      </div>
      {cats.map((cat) => {
        const list = COMMANDS.filter((c) => c.cat === cat && c.label.toLowerCase().includes(q.toLowerCase()));
        if (!list.length) return null;
        return (
          <div key={cat} className="mb-3">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-400">{cat}</div>
            {list.map((c) => {
              const combo = comboFor(c, overrides);
              return (
                <div key={c.id} className="flex items-center justify-between rounded px-2 py-1 hover:bg-ink-750">
                  <span className="text-[12px] text-ink-100">{c.label}</span>
                  <button onClick={() => { setCapturing(c.id); setWarn(""); }} className={cx("min-w-[88px] rounded border px-2 py-0.5 text-center font-mono text-[11px]", capturing === c.id ? "border-accent bg-accent/20 text-white" : combo ? "border-ink-600 bg-ink-900 text-ink-200 hover:border-accent" : "border-dashed border-ink-600 text-ink-500 hover:border-accent")}>
                    {capturing === c.id ? "press keys…" : combo || "unassigned"}
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
    </Modal>
  );
}

// ------------------------------------------------------------------ about
function About() {
  return (
    <Modal title="About Animation Studio" width={560} onClose={() => set({ modal: null })} footer={<Btn variant="primary" onClick={() => set({ modal: null })}>Close</Btn>}>
      <div className="space-y-3 text-[12px] leading-relaxed text-ink-300">
        <p>A browser-based vector animation editor modelled on the workflow of Adobe Animate. Documents use an open, versioned JSON format (<code className="text-ink-100">.anistudio</code>); nothing leaves your machine.</p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
          {["Selection, subselection, transform, lasso", "Pen, pencil, fluid & classic brush, shapes", "Layers, masks, guides, outline mode", "Keyframes, blank keyframes, held frames", "Motion tweens with editable paths & Bézier easing", "Shape tweens (shapes & Bézier nodes)", "Graphic / movie clip / button symbols", "Library, frame picker, edit-in-place", "Onion skinning & playback", "Gradients, tint, blur, shadow & glow", "Audio import with waveforms", "Undo history up to 300 steps, auto-recovery", "Rulers, guides, grid & snapping", "Customisable keyboard shortcuts"].map((f) => (
            <div key={f} className="flex gap-1.5"><span className="text-emerald-400">✓</span>{f}</div>
          ))}
        </div>
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-100">
          <b>Known limitations.</b> No .fla/.swf import/export or ActionScript execution; boolean/merge shape operations are not
          implemented (shapes stay independent objects); 3D transforms, VR/360 documents and Asset Warp solvers are not
          implemented; MP4/H.264 cannot be encoded in-browser (WebM, GIF, PNG/SVG sequences, sprite sheets and both HTML5
          publishers are provided); Image Trace is single-colour silhouette tracing; the vector HTML5 output is a
          display-list player, not a timeline-editable CreateJS project. Canvas filters need a Chromium or Firefox browser.
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ preferences
function PrefsModal() {
  const prefs = usePrefs((p) => p);
  return (
    <Modal
      title="Preferences"
      width={520}
      onClose={() => set({ modal: null })}
      footer={
        <>
          <Btn onClick={() => { resetPrefs(); toast("Preferences reset to defaults."); }}>Reset defaults</Btn>
          <Btn variant="primary" onClick={() => set({ modal: null })}>Done</Btn>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4 text-[11px] text-ink-200">
        <div className="space-y-2">
          <div className="text-[10px] font-semibold uppercase text-ink-400">Storage & history</div>
          <NumField label="Autosave" suffix="s" value={prefs.autosaveSeconds} min={0.5} max={60} step={0.5} onChange={(v) => setPrefs({ autosaveSeconds: v })} />
          <NumField label="Undo levels" value={prefs.maxUndo} min={20} max={2000} decimals={0} onChange={(v) => setPrefs({ maxUndo: Math.round(v) })} />
          <p className="text-[10px] leading-relaxed text-ink-500">
            Autosave writes a recovery snapshot and pushes a browser-local version snapshot while the document is dirty.
          </p>
        </div>
        <div className="space-y-2">
          <div className="text-[10px] font-semibold uppercase text-ink-400">Drawing</div>
          <ColorField label="New shape fill" value={prefs.defaultFill} onChange={(c) => setPrefs({ defaultFill: c })} />
          <NumField label="Timeline zoom" suffix="px/frame" value={prefs.timelineZoom} min={6} max={40} decimals={0} onChange={(v) => setPrefs({ timelineZoom: Math.round(v) })} />
          <p className="text-[10px] leading-relaxed text-ink-500">Timeline zoom applies to newly opened editors; changing it here does not move the current view.</p>
        </div>
        <div className="col-span-2 space-y-1.5 rounded border border-ink-700 p-2">
          <div className="text-[10px] font-semibold uppercase text-ink-400">Startup & playback</div>
          <Check checked={prefs.loopOnOpen} onChange={(v) => setPrefs({ loopOnOpen: v })} label="Loop playback when a document opens" />
          <Check checked={prefs.muteOnOpen} onChange={(v) => setPrefs({ muteOnOpen: v })} label="Start muted" />
          <Check checked={prefs.onionOn} onChange={(v) => setPrefs({ onionOn: v })} label="Onion skin on for new documents" />
        </div>
        <div className="col-span-2 rounded border border-ink-700 p-2">
          <div className="mb-1 text-[10px] font-semibold uppercase text-ink-400">Recent colours</div>
          <div className="flex flex-wrap gap-1">
            {prefs.recentColors.length === 0 && <span className="text-[10px] text-ink-500">Colours you pick are collected here.</span>}
            {prefs.recentColors.map((c) => (
              <span key={c} title={c} className="h-5 w-5 rounded border border-ink-600" style={{ background: c }} />
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ version history
function HistoryModal() {
  const doc = useStore((s) => s.doc);
  const [entries, setEntries] = useState(() => listHistory(doc.id));
  const restore = async (json: string) => {
    try {
      const parsed = await parseProject(json);
      loadDocument(parsed, { saved: false });
      toast("Snapshot restored (undo history starts fresh).");
    } catch (e) {
      toast(`Restore failed: ${(e as Error).message}`);
    }
  };
  return (
    <Modal
      title="Project Version History"
      width={560}
      onClose={() => set({ modal: null })}
      footer={
        <>
          <Btn onClick={() => setEntries(listHistory(doc.id))}>Refresh</Btn>
          <Btn variant="primary" onClick={() => set({ modal: null })}>Close</Btn>
        </>
      }
    >
      <div className="space-y-2 text-[11px] text-ink-200">
        <p className="rounded bg-ink-850 p-2 text-[10px] text-ink-400">
          Snapshots are stored in this browser (last 20 per document). Restoring replaces the open document; save it under a new
          name if you want to keep both versions.
        </p>
        {entries.length === 0 && <p className="text-[11px] text-ink-500">No snapshots yet — one is written on each save and autosave.</p>}
        <div className="max-h-72 divide-y divide-ink-700 overflow-auto rounded border border-ink-700">
          {entries.map((e, i) => (
            <div key={i} className="flex items-center gap-2 px-2 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] text-ink-100">{e.label}</div>
                <div className="text-[10px] text-ink-500">{new Date(e.ts).toLocaleString()} · {(e.json.length / 1024).toFixed(0)} KB</div>
              </div>
              <Btn onClick={() => void restore(e.json)}>Restore</Btn>
              <Btn variant="ghost" onClick={() => downloadBlob(new Blob([e.json], { type: "application/json" }), `${safeName(doc.name)}-${new Date(e.ts).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.anistudio`)}>Download</Btn>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ validation
function ValidateModal() {
  const doc = useStore((s) => s.doc);
  const issues = validateDoc(doc);
  const missing = missingAssets(doc);
  const errors = issues.filter((i) => i.level === "error");
  return (
    <Modal
      title="Validate Project"
      width={560}
      onClose={() => set({ modal: null })}
      footer={
        <>
          <Btn onClick={() => backupProjectFile(doc)}>Download backup</Btn>
          <Btn variant="primary" onClick={() => set({ modal: null })}>Close</Btn>
        </>
      }
    >
      <div className="space-y-3 text-[11px] text-ink-200">
        <div className={cx("rounded p-2", errors.length ? "bg-red-500/15 text-red-200" : "bg-emerald-500/15 text-emerald-200")}>
          {errors.length ? `${errors.length} blocking issue(s) — saving is disabled until fixed.` : "Document structure is valid. Saving and exporting are safe."}
        </div>
        {issues.length > 0 && (
          <div className="max-h-40 space-y-1 overflow-auto rounded border border-ink-700 p-2">
            {issues.map((i, n) => (
              <div key={n} className={i.level === "error" ? "text-red-300" : "text-amber-300"}>
                [{i.level}] {i.where}: {i.message}
              </div>
            ))}
          </div>
        )}
        <div>
          <div className="mb-1 text-[10px] font-semibold uppercase text-ink-400">Missing assets ({missing.length})</div>
          {missing.length === 0 ? (
            <p className="text-[10px] text-ink-500">Every bitmap, sound and symbol reference resolves.</p>
          ) : (
            <div className="space-y-1">
              <div className="max-h-32 space-y-0.5 overflow-auto rounded border border-ink-700 p-2 text-[10px]">
                {missing.map((m, i) => <div key={i}>{m.kind} “{m.id}” referenced by {m.where}</div>)}
              </div>
              <Btn
                onClick={() => pickFile("image/*,audio/*", (f: File) => {
                  void (f.type.startsWith("audio/") ? A.importAudio(f, false) : A.importImage(f, false));
                  toast(`Imported ${f.name} — it now appears in the Library.`);
                }, true)}
              >
                Relink / re-import assets…
              </Btn>
            </div>
          )}
        </div>
        <p className="text-[10px] text-ink-500">
          Validation checks scene/layer/keyframe structure, tween spans, object ids and media references. Media bytes live outside the
          document, so missing files are reported here rather than silently dropped.
        </p>
      </div>
    </Modal>
  );
}

export default function Modals() {
  const modal = useStore((s) => s.modal);
  if (modal === "docSettings") return <DocSettings />;
  if (modal === "convert") return <ConvertModal />;
  if (modal === "newSymbol") return <NewSymbolModal />;
  if (modal === "export") return <ExportModal />;
  if (modal === "shortcuts") return <ShortcutsModal />;
  if (modal === "about") return <About />;
  if (modal === "testMovie") return <TestMovie onClose={() => set({ modal: null })} />;
  if (modal === "prefs") return <PrefsModal />;
  if (modal === "history") return <HistoryModal />;
  if (modal === "validate") return <ValidateModal />;
  return null;
}
