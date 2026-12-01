import { useEffect, useRef, useState } from "react";
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowLeftRight, ArrowUpDown, Download, FlipHorizontal,
  FlipVertical, Plus, RotateCcw, Trash2, Upload, X,
} from "lucide-react";
import * as A from "../actions";
import { beginGesture, endGesture, getState, jumpHistory, selectedObjs, set, toast, useStore } from "../store";
import { fillCss, hex6, parseColor, toHex, withAlpha } from "../engine/color";
import type { Fill, Gradient, PatternFill } from "../model/types";
import { isGradientFill, isPatternFill } from "../model/types";
import { mkPatternFill } from "../model/factory";
import { getImageData } from "../engine/assets";
import { deleteColorSet, saveColorSet, setColorSetColors } from "../completion";
import { Btn, Check, ColorField, IconBtn, NumField, Row, Select, cx } from "./common";
import { downloadBlob } from "../io/project";
import { pickFile } from "../commands";

// ----------------------------------------------------------------- colour maths
function rgb2hsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx];
}
function hsv2rgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const [r, g, b, a] = parseColor(value);
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgb2hsv(r, g, b));
  useEffect(() => {
    const cur = hsv2rgb(...hsv).map(Math.round);
    if (Math.abs(cur[0] - r) + Math.abs(cur[1] - g) + Math.abs(cur[2] - b) > 3) {
      const n = rgb2hsv(r, g, b);
      setHsv([n[1] === 0 || n[2] === 0 ? hsv[0] : n[0], n[1], n[2]]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const pad = useRef<HTMLDivElement>(null);
  const emit = (h: number, s: number, v: number, al = a) => {
    setHsv([h, s, v]);
    const [rr, gg, bb] = hsv2rgb(h, s, v);
    onChange(toHex(rr, gg, bb, al));
  };
  const pick = (e: React.PointerEvent) => {
    const el = pad.current!.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (e.clientX - el.left) / el.width));
    const v = 1 - Math.max(0, Math.min(1, (e.clientY - el.top) / el.height));
    emit(hsv[0], s, v);
  };
  return (
    <div className="space-y-2">
      <div
        ref={pad}
        className="relative h-28 w-full cursor-crosshair touch-none overflow-hidden rounded"
        style={{ background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${hsv[0]},100%,50%))` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          pick(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && pick(e)}
        onPointerUp={() => endGesture("Color")}
      >
        <div className="pointer-events-none absolute h-3 w-3 -translate-x-1.5 -translate-y-1.5 rounded-full border-2 border-white shadow ring-1 ring-black/50" style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }} />
      </div>
      <input
        type="range" min={0} max={360} value={hsv[0]}
        onPointerDown={() => beginGesture()} onPointerUp={() => endGesture("Color")}
        onChange={(e) => emit(+e.target.value, hsv[1], hsv[2])}
        className="h-3 w-full appearance-none rounded-full [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white"
        style={{ background: "linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)" }}
      />
      <div className="checker rounded-full">
        <input
          type="range" min={0} max={100} value={Math.round(a * 100)}
          onPointerDown={() => beginGesture()} onPointerUp={() => endGesture("Color")}
          onChange={(e) => onChange(withAlpha(value, +e.target.value / 100))}
          className="h-3 w-full appearance-none rounded-full [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white"
          style={{ background: `linear-gradient(to right, transparent, ${hex6(value)})` }}
        />
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        <NumField label="H" value={Math.round(hsv[0])} min={0} max={360} decimals={0} onChange={(v) => emit(v, hsv[1], hsv[2])} />
        <NumField label="S" suffix="%" value={Math.round(hsv[1] * 100)} min={0} max={100} decimals={0} onChange={(v) => emit(hsv[0], v / 100, hsv[2])} />
        <NumField label="V" suffix="%" value={Math.round(hsv[2] * 100)} min={0} max={100} decimals={0} onChange={(v) => emit(hsv[0], hsv[1], v / 100)} />
        <NumField label="A" value={Math.round(a * 100)} min={0} max={100} decimals={0} onChange={(v) => onChange(withAlpha(value, v))} />
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        <NumField label="R" value={Math.round(r)} min={0} max={255} decimals={0} onChange={(v) => onChange(toHex(v, g, b, a))} />
        <NumField label="G" value={Math.round(g)} min={0} max={255} decimals={0} onChange={(v) => onChange(toHex(r, v, b, a))} />
        <NumField label="B" value={Math.round(b)} min={0} max={255} decimals={0} onChange={(v) => onChange(toHex(r, g, v, a))} />
        <NumField label="A" value={Math.round(a * 100)} min={0} max={100} decimals={0} onChange={(v) => onChange(withAlpha(value, v / 100))} />
      </div>
      <div className="flex items-center gap-1.5">
        <span className="w-6 shrink-0 text-[10px] text-ink-400">HEX</span>
        <input
          value={hex6(value).toUpperCase()}
          onChange={(e) => {
            const raw = e.target.value.trim();
            if (/^#?[0-9a-f]{6}$/i.test(raw)) onChange(withAlpha(raw.startsWith("#") ? raw : `#${raw}`, a));
          }}
          className="h-6 min-w-0 flex-1 rounded border border-ink-700 bg-ink-900 px-1.5 font-mono text-[11px] outline-none focus:border-accent"
          spellCheck={false}
        />
        <span className="text-[10px] text-ink-500">{Math.round(a * 100)}%</span>
      </div>
      <ColorField value={value} onChange={onChange} alpha />
    </div>
  );
}

// ----------------------------------------------------------------- gradient editor
function GradientEditor({ g, onChange }: { g: Gradient; onChange: (g: Gradient) => void }) {
  const [selIdx, setSelIdx] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const dragIdx = useRef<number | null>(null);
  const idx = Math.min(selIdx, g.stops.length - 1);
  const css = `linear-gradient(to right, ${[...g.stops].sort((p, q) => p.o - q.o).map((s) => `${s.c} ${s.o * 100}%`).join(",")})`;
  const posOf = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  return (
    <div className="space-y-2">
      <div className="relative pb-3 pt-1">
        <div className="checker h-5 rounded">
          <div
            ref={bar}
            className="h-5 cursor-copy rounded border border-white/20"
            style={{ background: css }}
            onPointerDown={(e) => {
              if (e.target !== e.currentTarget || g.stops.length >= 8) return;
              const o = posOf(e);
              const sorted = [...g.stops].sort((p, q) => p.o - q.o);
              const after = sorted.find((s) => s.o >= o) ?? sorted[sorted.length - 1];
              const before = [...sorted].reverse().find((s) => s.o <= o) ?? sorted[0];
              const t = after.o === before.o ? 0 : (o - before.o) / (after.o - before.o);
              const [r1, g1, b1, a1] = parseColor(before.c);
              const [r2, g2, b2, a2] = parseColor(after.c);
              const c = toHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t, a1 + (a2 - a1) * t);
              onChange({ ...g, stops: [...g.stops, { o, c }] });
              setSelIdx(g.stops.length);
            }}
          />
        </div>
        {g.stops.map((s, i) => (
          <div
            key={i}
            className={cx("absolute top-[18px] -ml-[6px] h-4 w-3 cursor-ew-resize touch-none", i === idx ? "z-10" : "")}
            style={{ left: `calc(${s.o * 100}% )` }}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              dragIdx.current = i;
              setSelIdx(i);
              beginGesture();
            }}
            onPointerMove={(e) => {
              if (dragIdx.current !== i) return;
              const o = posOf(e);
              onChange({ ...g, stops: g.stops.map((x, k) => (k === i ? { ...x, o } : x)) });
            }}
            onPointerUp={() => {
              dragIdx.current = null;
              endGesture("Gradient");
            }}
          >
            <div className="mx-auto h-0 w-0 border-x-[5px] border-b-[5px] border-x-transparent" style={{ borderBottomColor: i === idx ? "#6d7cff" : "#cdd0de" }} />
            <div className={cx("mx-auto h-2.5 w-3 rounded-sm border", i === idx ? "border-accent" : "border-ink-200")} style={{ background: s.c }} />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <ColorField value={g.stops[idx].c} alpha onChange={(c) => onChange({ ...g, stops: g.stops.map((x, k) => (k === idx ? { ...x, c } : x)) })} />
        <IconBtn title="Remove stop" disabled={g.stops.length <= 2} onClick={() => { onChange({ ...g, stops: g.stops.filter((_, k) => k !== idx) }); setSelIdx(0); }}><Trash2 size={13} /></IconBtn>
      </div>
      <Row>
        <NumField className="w-24" label="Pos" suffix="%" value={Math.round(g.stops[idx].o * 100)} min={0} max={100} decimals={0} onChange={(v) => onChange({ ...g, stops: g.stops.map((x, k) => (k === idx ? { ...x, o: v / 100 } : x)) })} />
        {g.type === "linear" && <NumField className="w-24" label="∠" suffix="°" value={g.angle} decimals={0} onChange={(v) => onChange({ ...g, angle: v })} />}
      </Row>
      <Row>
        <span className="w-12 text-[10px] uppercase tracking-wide text-ink-400">Spread</span>
        <Select
          className="flex-1"
          value={g.type === "radial" ? "pad" : g.spread ?? "pad"}
          onChange={(v) => onChange({ ...g, spread: v as Gradient["spread"] })}
          options={
            g.type === "radial"
              ? [{ v: "pad", l: "Pad (radial spread not supported)" }]
              : [{ v: "pad", l: "Pad" }, { v: "repeat", l: "Repeat" }, { v: "reflect", l: "Reflect" }]
          }
        />
      </Row>
      {g.type === "radial" && (
        <Row>
          <NumField className="w-24" label="Fx" suffix="%" value={Math.round((g.fx ?? 0) * 100)} min={-95} max={95} decimals={0} onChange={(v) => onChange({ ...g, fx: v / 100 })} />
          <NumField className="w-24" label="Fy" suffix="%" value={Math.round((g.fy ?? 0) * 100)} min={-95} max={95} decimals={0} onChange={(v) => onChange({ ...g, fy: v / 100 })} />
        </Row>
      )}
      <div className="text-[10px] uppercase tracking-wide text-ink-300">Transform (drag the handles on stage)</div>
      <Row>
        <NumField className="w-24" label="X" suffix="%" value={Math.round((g.gx ?? 0) * 100)} min={-200} max={200} decimals={0} onChange={(v) => onChange({ ...g, gx: v / 100 })} />
        <NumField className="w-24" label="Y" suffix="%" value={Math.round((g.gy ?? 0) * 100)} min={-200} max={200} decimals={0} onChange={(v) => onChange({ ...g, gy: v / 100 })} />
        <NumField className="w-24" label="Scale" suffix="×" value={Math.round((g.gr ?? 1) * 100) / 100} min={0.05} max={20} decimals={2} onChange={(v) => onChange({ ...g, gr: v })} />
      </Row>
      {(g.gx || g.gy || (g.gr !== undefined && g.gr !== 1)) ? (
        <Btn onClick={() => onChange({ ...g, gx: 0, gy: 0, gr: 1 })}>Reset gradient transform</Btn>
      ) : null}
    </div>
  );
}

// ----------------------------------------------------------------- colour panel
export function ColorPanel() {
  const fill = useStore((s) => s.fill);
  const stroke = useStore((s) => s.stroke);
  const target = useStore((s) => s.colorTarget);
  const isFill = target === "fill";
  const value: Fill = isFill ? fill : stroke;
  const kind = value === null ? "none" : typeof value === "string" ? "solid" : value.type;
  const apply = (v: Fill) =>
    isFill ? A.applyFill(v) : A.applyStroke(typeof v === "string" || v === null ? v : isPatternFill(v) ? v.color : v.stops[0].c);
  const mkGrad = (type: "linear" | "radial"): Gradient => {
    if (isGradientFill(value)) return { ...value, type };
    const c = typeof value === "string" ? value : "#4f80ff";
    return { type, angle: 90, stops: [{ o: 0, c }, { o: 1, c: "#000000" }] };
  };
  const mkPattern = (base: PatternFill | null, ink: string): PatternFill =>
    base ?? mkPatternFill({ color: ink, bg: "#ffffff" });
  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center gap-3">
        <div className="relative h-11 w-11 shrink-0">
          <button title="Stroke color" onClick={() => set({ colorTarget: "stroke" })} className={cx("checker absolute bottom-0 right-0 h-7 w-7 overflow-hidden rounded border-2", !isFill ? "border-accent" : "border-ink-500")}>
            <div className="h-full w-full" style={{ background: stroke ?? "transparent" }}>
              {!stroke && <div className="absolute left-0 top-1/2 h-px w-full -rotate-45 bg-red-500" />}
            </div>
          </button>
          <button title="Fill color" onClick={() => set({ colorTarget: "fill" })} className={cx("checker absolute left-0 top-0 z-10 h-7 w-7 overflow-hidden rounded border-2", isFill ? "border-accent" : "border-ink-500")}>
            <div className="h-full w-full" style={{ background: fillCss(fill) }}>
              {!fill && <div className="absolute left-0 top-1/2 h-px w-full -rotate-45 bg-red-500" />}
            </div>
          </button>
        </div>
        <div className="flex gap-1">
          <IconBtn title="Swap fill and stroke" onClick={() => {
            const s = getState();
            const f = typeof s.fill === "string" ? s.fill : null;
            const st = s.stroke;
            A.applyFill(st);
            A.applyStroke(f);
          }}><ArrowLeftRight size={13} /></IconBtn>
          <IconBtn title="Black stroke, white fill" onClick={() => { A.applyFill("#ffffff"); A.applyStroke("#000000"); }}><RotateCcw size={13} /></IconBtn>
        </div>
        <div className="ml-auto flex items-center gap-1 text-[10px] text-ink-400">editing <b className="text-ink-100">{isFill ? "fill" : "stroke"}</b></div>
      </div>
      <div className="flex gap-1">
        {(isFill ? (["none", "solid", "linear", "radial", "pattern"] as const) : (["none", "solid"] as const)).map((k) => (
          <Btn key={k} variant="ghost" active={kind === k} className="flex-1 capitalize" onClick={() => {
            if (k === "none") apply(null);
            else if (k === "solid") apply(isPatternFill(value) ? value.color : value && typeof value === "object" ? value.stops[0].c : typeof value === "string" ? value : "#4f80ff");
            else if (k === "pattern") apply(mkPattern(isPatternFill(value) ? value : null, typeof value === "string" ? value : "#4f80ff"));
            else apply(mkGrad(k));
          }}>{k}</Btn>
        ))}
      </div>
      {kind === "solid" && <ColorPicker value={value as string} onChange={apply} />}
      <RecentColors onPick={apply} />
      {(kind === "linear" || kind === "radial") && <GradientEditor g={value as Gradient} onChange={apply} />}
      {kind === "pattern" && isPatternFill(value) && (
        <div className="space-y-2 rounded-lg bg-ink-850 p-2">
          <div className="flex items-center gap-2">
            <span className="w-12 text-[10px] uppercase tracking-wide text-ink-400">Motif</span>
            <Select
              value={value.pattern}
              onChange={(v) => apply({ ...value, pattern: v as PatternFill["pattern"] })}
              options={[
                { v: "stripes", l: "Stripes" }, { v: "checker", l: "Checker" }, { v: "dots", l: "Dots" },
                { v: "grid", l: "Grid" }, { v: "zigzag", l: "Zigzag" }, { v: "bitmap", l: "Bitmap (library)" },
              ]}
            />
          </div>
          {value.pattern === "bitmap" ? (
            <div className="space-y-1">
              <span className="text-[10px] uppercase tracking-wide text-ink-400">Bitmap tile</span>
              <div className="flex flex-wrap gap-1">
                {getState().doc.media && Object.entries(getState().doc.media)
                  .filter(([, m]) => m.type === "image")
                  .slice(0, 12)
                  .map(([id, m]) => (
                    <button
                      key={id}
                      title={m.name}
                      onClick={() => apply({ ...value, assetId: id })}
                      className={cx("h-8 w-8 overflow-hidden rounded border", value.assetId === id ? "border-accent" : "border-ink-600 hover:border-ink-300")}
                    >
                      <img src={getImageData(id) ?? ""} alt={m.name} className="h-full w-full object-cover" />
                    </button>
                  ))}
                {Object.values(getState().doc.media ?? {}).filter((m) => m.type === "image").length === 0 && (
                  <span className="text-[10px] text-ink-500">Import an image to use as a pattern tile.</span>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="w-12 text-[10px] uppercase tracking-wide text-ink-400">Ink</span>
              <ColorField value={value.color} onChange={(c) => apply({ ...value, color: c })} />
              <span className="text-[10px] uppercase tracking-wide text-ink-400">Base</span>
              <ColorField value={value.bg} alpha onChange={(c) => apply({ ...value, bg: c })} />
            </div>
          )}
          <div className="flex items-center gap-2">
            <NumField className="w-[92px]" label="Size" suffix="×" value={value.scale} min={0.25} max={8} step={0.25} onChange={(v) => apply({ ...value, scale: v })} />
            <NumField className="w-[92px]" label="Angle" suffix="°" value={value.angle} min={-180} max={180} decimals={0} onChange={(v) => apply({ ...value, angle: v })} />
          </div>
        </div>
      )}
    </div>
  );
}

function RecentColors({ onPick }: { onPick: (c: string) => void }) {
  const recent = useStore((s) => s.recentColors);
  if (!recent.length) return null;
  return (
    <div className="space-y-1">
      <div className="text-[10px] uppercase tracking-wide text-ink-400">Recent</div>
      <div className="flex flex-wrap gap-1">
        {recent.map((c, i) => (
          <button
            key={`${c}-${i}`}
            title={c}
            onClick={() => onPick(c)}
            className="h-4 w-4 rounded border border-ink-600"
            style={{ background: c }}
          />
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------- colour sets
/** Named colour sets saved inside the document (saved with the project). */
function ColorSets() {
  const sets = useStore((s) => s.doc.colorSets) ?? [];
  const doc = useStore((s) => s.doc);
  const target = useStore((s) => s.colorTarget);
  return (
    <div className="space-y-1.5 rounded-lg bg-ink-850 p-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wide text-ink-400">Colour sets</span>
        <button
          title="Save the current swatch list as a named set"
          onClick={() => {
            const name = window.prompt("Name for this colour set", `Set ${sets.length + 1}`);
            if (name === null) return;
            saveColorSet(name, getState().doc.swatches);
          }}
          className="flex items-center gap-1 rounded bg-ink-700 px-1.5 py-0.5 text-[10px] hover:bg-ink-600"
        >
          <Plus size={10} /> From swatches
        </button>
      </div>
      {sets.length === 0 && <p className="text-[10px] text-ink-500">Add swatches, then save them as a named set.</p>}
      {sets.map((cs) => (
        <div key={cs.id} className="rounded border border-ink-700 p-1">
          <div className="mb-1 flex items-center gap-1">
            <span className="truncate text-[10px] font-semibold text-ink-200">{cs.name}</span>
            <span className="text-[9px] text-ink-500">{cs.colors.length}</span>
            <button
              title="Replace this set with the current swatches"
              onClick={() => setColorSetColors(cs.id, doc.swatches)}
              className="ml-auto text-[9px] text-ink-400 hover:text-accent"
            >
              update
            </button>
            <button title="Delete set" onClick={() => deleteColorSet(cs.id)} className="text-ink-500 hover:text-red-300">
              <X size={10} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {cs.colors.map((c, i) => (
              <button
                key={`${cs.id}-${i}-${c}`}
                title={`${c}${target === "stroke" ? " (stroke)" : ""} — click to apply, Shift+click for stroke`}
                onClick={(e) => (e.shiftKey || target === "stroke" ? A.applyStroke(c) : A.applyFill(c))}
                className="h-4 w-4 rounded border border-white/20"
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------- swatches
export function SwatchesPanel() {
  const swatches = useStore((s) => s.doc.swatches);
  const target = useStore((s) => s.colorTarget);
  const fill = useStore((s) => s.fill);
  const stroke = useStore((s) => s.stroke);
  const cur = target === "fill" ? (typeof fill === "string" ? fill : null) : stroke;
  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-8 gap-1.5">
        {swatches.map((c) => (
          <button
            key={c}
            title={`${c}\nClick: ${target}  ·  Shift+click: stroke  ·  Right-click: delete`}
            onClick={(e) => (e.shiftKey ? A.applyStroke(c) : target === "fill" ? A.applyFill(c) : A.applyStroke(c))}
            onContextMenu={(e) => {
              e.preventDefault();
              A.removeSwatch(c);
            }}
            className={cx("checker aspect-square overflow-hidden rounded border", cur === c ? "border-accent ring-1 ring-accent" : "border-white/20")}
          >
            <div className="h-full w-full" style={{ background: c }} />
          </button>
        ))}
        <button title="Add current color" disabled={!cur} onClick={() => cur && A.addSwatch(cur)} className="grid aspect-square place-items-center rounded border border-dashed border-ink-500 text-ink-400 hover:border-accent hover:text-accent disabled:opacity-30">
          <Plus size={12} />
        </button>
      </div>
      <ColorSets />
      <div className="flex gap-1.5">
        <Btn onClick={() => downloadBlob(new Blob([JSON.stringify({ swatches: getState().doc.swatches }, null, 2)], { type: "application/json" }), "swatches.json")}><Download size={12} /> Export</Btn>
        <Btn onClick={() => pickFile(".json", async (f) => {
          try {
            const j = JSON.parse(await f.text());
            const list: string[] = (j.swatches ?? j).filter((x: unknown) => typeof x === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(x));
            if (!list.length) throw new Error();
            list.forEach(A.addSwatch);
            toast(`Imported ${list.length} swatches`);
          } catch {
            toast("That file is not a valid swatch palette");
          }
        })}><Upload size={12} /> Import</Btn>
      </div>
      <p className="text-[10px] leading-relaxed text-ink-500">Swatches are saved inside the document. Right-click a swatch to remove it.</p>
    </div>
  );
}

// ----------------------------------------------------------------- align / transform
export function AlignPanel() {
  const [toStage, setToStage] = useState(true);
  const n = useStore((s) => s.selIds.length);
  const b = (title: string, icon: React.ReactNode, fn: () => void, dis = false) => (
    <IconBtn key={title} title={title} disabled={dis || !n} onClick={fn} className="h-8 w-full bg-ink-700/60">{icon}</IconBtn>
  );
  return (
    <div className="space-y-3 p-3">
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wider text-ink-400">Align</div>
        <div className="grid grid-cols-6 gap-1">
          {b("Align left", <AlignStartVertical size={15} />, () => A.alignObjs("left", toStage))}
          {b("Align horizontal center", <AlignCenterVertical size={15} />, () => A.alignObjs("hcenter", toStage))}
          {b("Align right", <AlignEndVertical size={15} />, () => A.alignObjs("right", toStage))}
          {b("Align top", <AlignStartHorizontal size={15} />, () => A.alignObjs("top", toStage))}
          {b("Align vertical center", <AlignCenterHorizontal size={15} />, () => A.alignObjs("vcenter", toStage))}
          {b("Align bottom", <AlignEndHorizontal size={15} />, () => A.alignObjs("bottom", toStage))}
        </div>
      </div>
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wider text-ink-400">Distribute</div>
        <div className="grid grid-cols-6 gap-1">
          {b("Distribute horizontally", <AlignHorizontalDistributeCenter size={15} />, () => A.distribute("h"), n < 3)}
          {b("Distribute vertically", <AlignVerticalDistributeCenter size={15} />, () => A.distribute("v"), n < 3)}
        </div>
      </div>
      <Check checked={toStage} onChange={setToStage} label="Align to stage" />
      <div className="flex gap-1.5">
        <Btn disabled={!n} onClick={() => A.flip("h")}><FlipHorizontal size={12} /> Flip H</Btn>
        <Btn disabled={!n} onClick={() => A.flip("v")}><FlipVertical size={12} /> Flip V</Btn>
      </div>
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wider text-ink-400">Arrange</div>
        <div className="grid grid-cols-4 gap-1">
          <Btn disabled={!n} onClick={() => A.arrange("front")}>Front</Btn>
          <Btn disabled={!n} onClick={() => A.arrange("forward")}>Forward</Btn>
          <Btn disabled={!n} onClick={() => A.arrange("backward")}>Backward</Btn>
          <Btn disabled={!n} onClick={() => A.arrange("back")}>Back</Btn>
        </div>
      </div>
    </div>
  );
}

export function TransformPanel() {
  useStore((s) => s.doc);
  useStore((s) => s.selIds);
  useStore((s) => s.frame);
  const [lock, setLock] = useState(true);
  const objs = selectedObjs(getState());
  const o = objs.length === 1 ? objs[0] : null;
  if (!o) return <div className="p-4 text-center text-[11px] text-ink-500">Select a single object to see its transform.</div>;
  return (
    <div className="space-y-2 p-3">
      <Row>
        <NumField label="W" suffix="%" value={Math.abs(o.sx) * 100} step={1} onChange={(v) => A.updateSelected("Scale", (ob) => { const k = ob.sy / (ob.sx || 1); ob.sx = Math.sign(ob.sx || 1) * v / 100; if (lock) ob.sy = ob.sx * k; })} />
        <NumField label="H" suffix="%" value={Math.abs(o.sy) * 100} step={1} onChange={(v) => A.updateSelected("Scale", (ob) => { const k = ob.sx / (ob.sy || 1); ob.sy = Math.sign(ob.sy || 1) * v / 100; if (lock) ob.sx = ob.sy * k; })} />
        <IconBtn title="Constrain proportions" active={lock} onClick={() => setLock(!lock)}><ArrowUpDown size={12} className="rotate-45" /></IconBtn>
      </Row>
      <Row>
        <NumField label="∠" suffix="°" value={o.rot} step={1} onChange={(v) => A.updateSelected("Rotate", (ob) => (ob.rot = v))} />
        <NumField label="S" suffix="°" title="Skew X" value={o.skx} step={1} min={-80} max={80} onChange={(v) => A.updateSelected("Skew", (ob) => (ob.skx = v))} />
      </Row>
      <Btn onClick={() => A.updateSelected("Reset Transform", (ob) => { ob.sx = 1; ob.sy = 1; ob.rot = 0; ob.skx = 0; })}><RotateCcw size={12} /> Reset transform</Btn>
    </div>
  );
}

export function HistoryPanel() {
  const hist = useStore((s) => s.hist);
  const idx = useStore((s) => s.histIdx);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("[data-cur='1']")?.scrollIntoView({ block: "nearest" });
  }, [idx, hist.length]);
  return (
    <div ref={ref} className="h-full overflow-auto p-1">
      {hist.map((h, i) => (
        <button
          key={i}
          data-cur={i === idx ? "1" : "0"}
          onClick={() => jumpHistory(i)}
          className={cx("flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px]", i === idx ? "bg-accent text-white" : i > idx ? "text-ink-500 hover:bg-ink-800" : "text-ink-200 hover:bg-ink-800")}
        >
          <span className="w-5 text-right font-mono text-[10px] opacity-60">{i}</span>
          {h.label}
        </button>
      ))}
      <div className="px-2 py-2 text-[10px] text-ink-500">{hist.length - 1} undoable steps · up to 300 kept</div>
    </div>
  );
}


// ------------------------------------------------------------ stage / viewport
export function ViewPanel() {
  const viewOpts = useStore((s) => s.viewOpts);
  const view = useStore((s) => s.view);
  const show = useStore((s) => s.show);
  const doc = useStore((s) => s.doc);
  const setOpt = (patch: Partial<typeof viewOpts>) => set({ viewOpts: { ...viewOpts, ...patch } });
  const togg = (k: keyof typeof show) => set({ show: { ...show, [k]: !show[k] } });
  const swatch = (value: string, onChange: (c: string) => void, label: string) => (
    <label className="flex items-center gap-1 text-[10px] text-ink-400">
      {label}
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-5 w-8 rounded border border-ink-700 bg-ink-900"
      />
    </label>
  );
  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <div className="border-b border-ink-700 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">
        Stage &amp; viewport
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        <NumField
          label="Zoom %"
          value={Math.round(view.zoom * 100)}
          min={5}
          max={3200}
          decimals={0}
          onChange={(v) => A.setZoom(v / 100, A.stageSize.w / 2, A.stageSize.h / 2)}
        />
        <Row>
          <Btn onClick={() => A.fitView()}>Fit stage</Btn>
          <Btn onClick={() => A.fitSelectionView()}>Fit selection</Btn>
          <Btn variant="ghost" onClick={() => A.centerStage()}>Centre</Btn>
        </Row>
        <Row>
          {swatch(viewOpts.pasteboard, (c) => setOpt({ pasteboard: c }), "pasteboard")}
          {swatch(doc.bg, (c) => A.setDocProps({ bg: c }), "stage bg")}
        </Row>
        <Row>
          <NumField
            label="grid"
            value={doc.grid.size}
            min={2}
            max={400}
            decimals={0}
            onChange={(v) => A.setGrid(v)}
          />
          {swatch(doc.grid.color, (c) => A.setGrid(doc.grid.size, c), "grid")}
        </Row>
        <Row>
          <NumField label="snap px" value={viewOpts.snapTol} min={1} max={60} decimals={0} onChange={(v) => setOpt({ snapTol: v })} />
          <Select
            value={viewOpts.units}
            onChange={(v) => setOpt({ units: v as typeof viewOpts.units })}
            options={[{ v: "px", l: "px" }, { v: "in", l: "in" }, { v: "cm", l: "cm" }, { v: "mm", l: "mm" }]}
            className="w-20"
          />
        </Row>
        <Select
          value={viewOpts.quality}
          onChange={(v) => setOpt({ quality: v as typeof viewOpts.quality })}
          options={[{ v: "full", l: "Quality: full colour" }, { v: "outline", l: "Quality: outline (wireframe)" }]}
        />
        <div className="grid grid-cols-2 gap-1">
          {([
            ["rulers", "Rulers"], ["grid", "Grid"], ["guides", "Guides"], ["snapGrid", "Snap grid"],
            ["snapGuides", "Snap guides"], ["snapObjects", "Snap objects"], ["camera", "Camera frame"],
            ["safe", "Safe areas"], ["bones", "Skeleton"],
          ] as [keyof typeof show, string][]).map(([k, label]) => (
            <Btn key={k} variant="ghost" active={!!show[k]} onClick={() => togg(k)} className="justify-start text-[10px]">
              {label}
            </Btn>
          ))}
        </div>
        <Row>
          <Btn variant="ghost" active={viewOpts.quality === "outline"} onClick={A.toggleOutlineView}>Outline view</Btn>
          <Btn variant="ghost" active={viewOpts.guideLock} onClick={A.toggleGuideLock}>Lock guides</Btn>
        </Row>
        <div className="rounded bg-ink-850 p-2 text-[10px] leading-relaxed text-ink-400">
          {doc.guides.length} guide{doc.guides.length === 1 ? "" : "s"} · drag off the rulers to add, double-click to lock, drag back to remove.
          Snap tolerance is measured in screen pixels, so it feels the same at every zoom.
        </div>
      </div>
    </div>
  );
}
