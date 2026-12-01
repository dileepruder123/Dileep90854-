import { useMemo, useState } from "react";
import { Clapperboard, FolderOpen, Play, RotateCcw, Search, Sparkles, Upload, FilePlus2, ArrowRight } from "lucide-react";
import { loadDocument, newDocument, openDemo, set, toast, useStore } from "../store";
import { PRESETS, type Preset } from "../model/factory";
import { getRecents, loadRecent, parseProject, readRecovery, clearRecovery } from "../io/project";
import { openFileObject, pickFile } from "../commands";
import { cx } from "./common";

const CATS = ["All", "Web", "TV", "Social", "Character", "Game"];
const FEATURES = [
  "Vector drawing & Bézier editing", "Frame-by-frame + motion & shape tweens", "Symbols: graphic · movie clip · button",
  "Layers, masks, guides & onion skin", "Audio import with waveforms", "Export PNG · SVG · GIF · WebM · HTML5",
];

export default function StartScreen() {
  const docOpen = useStore((s) => s.docOpen);
  const docName = useStore((s) => s.doc.name);
  const [cat, setCat] = useState("All");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Preset>(PRESETS[0]);
  const [name, setName] = useState("Untitled-1");
  const [w, setW] = useState(PRESETS[0].w);
  const [h, setH] = useState(PRESETS[0].h);
  const [fps, setFps] = useState(PRESETS[0].fps);
  const [bg, setBg] = useState("#ffffff");
  const [over, setOver] = useState(false);
  const recents = useMemo(() => getRecents(), []);
  const recovery = useMemo(() => readRecovery(), []);

  const list = PRESETS.filter((p) => (cat === "All" || p.cat === cat) && (p.name + p.desc + p.cat).toLowerCase().includes(q.toLowerCase()));
  const choose = (p: Preset) => {
    setSel(p);
    setW(p.w);
    setH(p.h);
    setFps(p.fps);
  };
  const valid = w >= 16 && w <= 8192 && h >= 16 && h <= 8192 && fps >= 1 && fps <= 120;

  return (
    <div
      className="relative flex h-full overflow-auto bg-ink-950"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) void openFileObject(f);
      }}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-40 -top-40 h-[480px] w-[480px] rounded-full bg-violet-600/20 blur-[120px]" />
        <div className="absolute -bottom-40 right-0 h-[520px] w-[520px] rounded-full bg-sky-500/10 blur-[130px]" />
      </div>
      <div className="relative mx-auto grid w-full max-w-[1180px] grid-cols-1 gap-8 p-8 lg:grid-cols-[320px_1fr]">
        {/* left column */}
        <div className="space-y-6">
          <div>
            <div className="mb-4 flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-lg shadow-indigo-900/50">
                <Clapperboard size={22} />
              </span>
              <div>
                <h1 className="text-[22px] font-bold leading-none tracking-tight text-white">Animation Studio</h1>
                <p className="mt-1 text-[11px] text-ink-400">Vector animation for the browser</p>
              </div>
            </div>
            <p className="text-[13px] leading-relaxed text-ink-300">
              Draw, rig and animate with an Adobe&nbsp;Animate-style workspace — timeline, tweens, symbols and a real export pipeline. Everything runs locally in your browser.
            </p>
          </div>

          <div className="space-y-2">
            {docOpen && (
              <button onClick={() => set({ screen: "editor" })} className="flex w-full items-center gap-3 rounded-xl bg-accent px-4 py-3 text-left text-white shadow-lg shadow-indigo-900/40 transition hover:brightness-110">
                <ArrowRight size={18} />
                <div>
                  <div className="text-[13px] font-semibold">Continue editing</div>
                  <div className="text-[11px] opacity-80">{docName}</div>
                </div>
              </button>
            )}
            <button onClick={openDemo} className="flex w-full items-center gap-3 rounded-xl border border-ink-700 bg-ink-850 px-4 py-3 text-left transition hover:border-accent hover:bg-ink-800">
              <Sparkles size={18} className="text-amber-300" />
              <div>
                <div className="text-[13px] font-semibold text-ink-100">Open the bouncing-ball demo</div>
                <div className="text-[11px] text-ink-400">Tweens, symbols, filters & gradients</div>
              </div>
            </button>
            <button onClick={() => pickFile(".anistudio,application/json", (f) => void openFileObject(f))} className="flex w-full items-center gap-3 rounded-xl border border-ink-700 bg-ink-850 px-4 py-3 text-left transition hover:border-accent hover:bg-ink-800">
              <FolderOpen size={18} className="text-sky-300" />
              <div>
                <div className="text-[13px] font-semibold text-ink-100">Open project…</div>
                <div className="text-[11px] text-ink-400">.anistudio file — or drop one anywhere here</div>
              </div>
            </button>
            {recovery && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
                <RotateCcw size={16} className="shrink-0 text-amber-300" />
                <div className="min-w-0 flex-1 text-[11px] text-amber-100">Unsaved work was recovered from your last session.</div>
                <button
                  className="rounded bg-amber-400 px-2 py-1 text-[11px] font-semibold text-black hover:brightness-110"
                  onClick={async () => {
                    try {
                      loadDocument(await parseProject(recovery), { saved: false });
                      toast("Recovered unsaved work");
                    } catch (e) {
                      toast((e as Error).message);
                      clearRecovery();
                    }
                  }}
                >
                  Restore
                </button>
              </div>
            )}
          </div>

          <div>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Recent</h3>
            {recents.length === 0 ? (
              <p className="rounded-lg border border-dashed border-ink-700 p-3 text-[11px] text-ink-500">Projects you save appear here.</p>
            ) : (
              <div className="space-y-1">
                {recents.map((r) => (
                  <button
                    key={r.id}
                    onClick={async () => {
                      const t = loadRecent(r.id);
                      if (!t) return toast("That project is no longer stored in this browser");
                      try {
                        loadDocument(await parseProject(t));
                      } catch (e) {
                        toast((e as Error).message);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-ink-850"
                  >
                    <Play size={12} className="text-ink-500" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ink-100">{r.name}</span>
                    <span className="text-[10px] text-ink-500">{r.w}×{r.h}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FEATURES.map((f) => (
              <span key={f} className="rounded-full border border-ink-700 bg-ink-850 px-2.5 py-1 text-[10px] text-ink-300">{f}</span>
            ))}
          </div>
        </div>

        {/* right column */}
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto flex items-center gap-2 text-[16px] font-semibold text-white"><FilePlus2 size={18} className="text-accent" /> New document</h2>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search presets…" className="h-8 w-48 rounded-lg border border-ink-700 bg-ink-850 pl-8 pr-2 text-[12px] outline-none focus:border-accent" />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CATS.map((c) => (
              <button key={c} onClick={() => setCat(c)} className={cx("rounded-full px-3 py-1 text-[11px] font-medium", cat === c ? "bg-accent text-white" : "bg-ink-800 text-ink-300 hover:bg-ink-700")}>
                {c}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {list.map((p) => {
              const k = 54 / Math.max(p.w, p.h);
              return (
                <button
                  key={p.id}
                  onClick={() => choose(p)}
                  onDoubleClick={() => newDocument({ name, w: p.w, h: p.h, fps: p.fps, bg })}
                  className={cx("group flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition", sel.id === p.id ? "border-accent bg-accent/10" : "border-ink-700 bg-ink-850 hover:border-ink-500")}
                >
                  <div className="grid h-[66px] w-full place-items-center rounded-lg bg-ink-900">
                    <div className="rounded-[3px] border border-ink-400 bg-white/90 shadow" style={{ width: Math.max(10, p.w * k), height: Math.max(8, p.h * k) }} />
                  </div>
                  <div>
                    <div className="text-[12px] font-semibold text-ink-100">{p.name}</div>
                    <div className="text-[10px] text-ink-400">{p.w}×{p.h} · {p.fps} fps</div>
                  </div>
                  <div className="text-[10px] text-ink-500">{p.desc}</div>
                </button>
              );
            })}
            {list.length === 0 && <p className="col-span-full rounded-lg border border-dashed border-ink-700 p-6 text-center text-[12px] text-ink-500">No presets match “{q}”. Use custom size below.</p>}
          </div>

          <div className="rounded-xl border border-ink-700 bg-ink-850 p-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <Field label="Name" className="col-span-2 sm:col-span-2"><input value={name} onChange={(e) => setName(e.target.value)} className="inp" /></Field>
              <Field label="Width"><input type="number" value={w} min={16} max={8192} onChange={(e) => setW(+e.target.value)} className="inp" /></Field>
              <Field label="Height"><input type="number" value={h} min={16} max={8192} onChange={(e) => setH(+e.target.value)} className="inp" /></Field>
              <Field label="FPS">
                <select value={fps} onChange={(e) => setFps(+e.target.value)} className="inp">
                  {[12, 15, 24, 25, 30, 48, 60].concat([12, 15, 24, 25, 30, 48, 60].includes(fps) ? [] : [fps]).map((f) => <option key={f}>{f}</option>)}
                </select>
              </Field>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <label className="flex items-center gap-2 text-[11px] text-ink-300">
                Stage color
                <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} className="h-6 w-8 cursor-pointer" />
              </label>
              {!valid && <span className="text-[11px] text-red-300">Size must be 16–8192 px and FPS 1–120.</span>}
              <button
                disabled={!valid}
                onClick={() => newDocument({ name: name.trim() || "Untitled-1", w, h, fps, bg })}
                className="ml-auto flex h-9 items-center gap-2 rounded-lg bg-accent px-5 text-[13px] font-semibold text-white shadow-lg shadow-indigo-900/40 transition hover:brightness-110 disabled:opacity-40"
              >
                <Upload size={14} className="rotate-90" /> Create
              </button>
            </div>
          </div>
        </div>
      </div>
      {over && (
        <div className="fadein absolute inset-4 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-accent/10 text-lg font-semibold text-white backdrop-blur-sm">
          Drop a .anistudio project to open it
        </div>
      )}
      <style>{`.inp{height:32px;width:100%;border-radius:8px;border:1px solid #2c2d36;background:#131317;padding:0 10px;font-size:12px;color:#e8eaf2;outline:none}.inp:focus{border-color:#6d7cff}`}</style>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-400">{label}</span>
      {children}
    </label>
  );
}
