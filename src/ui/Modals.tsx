import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Keyboard, Loader2, RotateCcw, Search } from "lucide-react";
import * as A from "../actions";
import { getState, mutate, set, toast, useStore } from "../store";
import { COMMANDS, comboFor, eventCombo, findCmd } from "../commands";
import { Btn, ColorField, Modal, NumField, Select, cx } from "./common";
import type { SymbolType } from "../model/types";
import {
  docLength, exportGIF, exportHTML5, exportPNG, exportSequence, exportSVG, exportWebM, videoSupport, type Token,
} from "../io/exporters";
import TestMovie from "./TestMovie";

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
  const ok = w >= 16 && w <= 8192 && h >= 16 && h <= 8192 && fps >= 1 && fps <= 120 && grid >= 2;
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
          <Select value={target} onChange={setTarget} className="flex-1" options={[{ v: "html5", l: "HTML5 Canvas" }, { v: "webgl", l: "WebGL 2D (uses the same renderer)" }, { v: "video", l: "Video / animated GIF" }]} />
        </div>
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
type Fmt = "png" | "jpg" | "svg" | "png-seq" | "svg-seq" | "gif" | "webm" | "html5";
const FORMATS: { id: Fmt; label: string; ext: string; note: string }[] = [
  { id: "png", label: "PNG image", ext: ".png", note: "Single frame, optional transparency." },
  { id: "jpg", label: "JPEG image", ext: ".jpg", note: "Single frame, flattened on the stage color." },
  { id: "svg", label: "SVG", ext: ".svg", note: "Single frame as resolution-independent vector. Tint colour effects are not represented." },
  { id: "png-seq", label: "PNG sequence", ext: ".zip", note: "Numbered PNG frames bundled in a ZIP archive." },
  { id: "svg-seq", label: "SVG sequence", ext: ".zip", note: "Numbered SVG frames bundled in a ZIP archive." },
  { id: "gif", label: "Animated GIF", ext: ".gif", note: "256-colour median-cut palette, loops forever." },
  { id: "webm", label: "Video (WebM)", ext: ".webm", note: "Recorded in real time with the browser's encoder, includes audio layers. MP4/H.264 is not available in-browser." },
  { id: "html5", label: "HTML5 player", ext: ".html", note: "Self-contained page with the animation baked to frames and a canvas player." },
];

function ExportModal() {
  const s = getState();
  const doc = s.doc;
  const total = docLength(doc);
  const [fmt, setFmt] = useState<Fmt>("png");
  const [range, setRange] = useState<"current" | "all" | "custom">("all");
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(total);
  const [scale, setScale] = useState(1);
  const [transparent, setTransparent] = useState(false);
  const [quality, setQuality] = useState(0.85);
  const [loop, setLoop] = useState(true);
  const [audio, setAudio] = useState(true);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState(0);
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const tok = useRef<Token>({ cancelled: false });
  const vs = videoSupport();

  const single = fmt === "png" || fmt === "jpg" || fmt === "svg";
  const f0 = single || range === "current" ? s.frame : range === "all" ? 0 : Math.max(0, Math.min(total, from) - 1);
  const f1 = single || range === "current" ? s.frame : range === "all" ? total - 1 : Math.max(f0, Math.min(total, to) - 1);
  const n = f1 - f0 + 1;
  const px = `${Math.round(doc.w * scale)}×${Math.round(doc.h * scale)}`;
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
      else ({ size, count } = await exportHTML5(doc, f0, f1, scale, quality, loop, onP, tok.current));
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
            {fmt === "html5" && <label className="flex items-center gap-2 self-end text-[11px] text-ink-200"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} className="accent-[#6d7cff]" /> Loop playback</label>}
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
          <b>Known limitations.</b> No .fla/.swf import/export or ActionScript; no merge-drawing (shapes are independent objects); no bone/IK rigging, 3D or virtual camera; frame actions are limited to stop / play / goto; MP4/H.264 export isn't possible in-browser (WebM, GIF, PNG/SVG sequences and an HTML5 player are provided). Canvas filters need a Chromium or Firefox browser.
        </div>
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
  return null;
}
