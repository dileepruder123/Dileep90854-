import { fillCss } from "../engine/color";
import { isPatternFill } from "../model/types";
import { useRef } from "react";
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, Link2, Link2Off, Trash2, Waypoints } from "lucide-react";
import { useState } from "react";
import * as A from "../actions";
import { activeLayer, getState, selectedObjs, set, useStore, beginGesture, endGesture } from "../store";
import { boundsOfObjs, localBounds, worldAABB } from "../engine/geometry";
import { cubicBezier, EASE_PRESETS } from "../engine/easing";
import { keyAt, nextAdjacent } from "../engine/timeline";
import { getSound } from "../engine/assets";
import { applyBrushPreset, deleteBrushPreset, saveBrushPreset, splitClipAtPlayhead, trimClipToPlayhead, updateClip } from "../completion";
import { usePrefs } from "../prefs";
import type { Fill, Obj, Tween } from "../model/types";
import * as P from "../advanced";
import { Btn, Check, ColorField, NumField, Row, Section, Select, Slider, cx } from "./common";
import { SymbolThumb, symbolLength } from "./thumbs";
const FONTS = [
  "Inter, system-ui, sans-serif", "Arial, Helvetica, sans-serif", "Georgia, serif", "'Times New Roman', serif",
  "'Courier New', monospace", "Verdana, sans-serif", "'Trebuchet MS', sans-serif", "Impact, sans-serif", "'Comic Sans MS', cursive",
];
function FillChip({ fill, label, onClear }: { fill: Fill; label: string; onClear?: () => void }) {
  void onClear;
  return (
    <div className="flex items-center gap-1.5 text-[11px] text-ink-300">
      <span className="w-12 text-ink-400">{label}</span>
      <div className="checker h-5 w-12 overflow-hidden rounded border border-white/20">
        <div className="h-full w-full" style={{ background: fillCss(fill) }} />
      </div>
      <span>{isPatternFill(fill) ? "pattern" : "gradient"} — edit in Color panel</span>
    </div>
  );
}
function BezierEditor({ tw }: { tw: Tween }) {
  const bez = tw.bez ?? [0.25, 0.1, 0.25, 1];
  const W = 150;
  const H = 120;
  const pad = 18;
  const ymin = -0.4;
  const ymax = 1.4;
  const X = (x: number) => pad + x * (W - pad * 2);
  const Y = (y: number) => pad + (1 - (y - ymin) / (ymax - ymin)) * (H - pad * 2);
  const inv = (px: number, py: number): [number, number] => [
    Math.max(0, Math.min(1, (px - pad) / (W - pad * 2))),
    ymin + (1 - (py - pad) / (H - pad * 2)) * (ymax - ymin),
  ];
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<0 | 1 | null>(null);
  const pts = Array.from({ length: 41 }, (_, i) => {
    const t = i / 40;
    return `${X(t)},${Y(cubicBezier(bez[0], bez[1], bez[2], bez[3], t))}`;
  }).join(" ");
  const move = (e: React.PointerEvent) => {
    if (drag.current === null) return;
    const r = svg.current!.getBoundingClientRect();
    const [x, y] = inv(((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H);
    const n = [...bez];
    if (drag.current === 0) {
      n[0] = x;
      n[1] = y;
    } else {
      n[2] = x;
      n[3] = y;
    }
    A.updateTween({ bez: n }, "Edit Ease Curve");
  };
  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${W} ${H}`}
      className="w-full max-w-[210px] touch-none rounded border border-ink-700 bg-ink-900"
      onPointerMove={move}
      onPointerUp={() => {
        drag.current = null;
        endGesture("Edit Ease Curve");
      }}
    >
      <rect x={X(0)} y={Y(1)} width={X(1) - X(0)} height={Y(0) - Y(1)} fill="none" stroke="#3a3c48" strokeDasharray="3 3" />
      <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} stroke="#2c2d36" />
      <line x1={X(0)} y1={Y(0)} x2={X(bez[0])} y2={Y(bez[1])} stroke="#6d7cff" />
      <line x1={X(1)} y1={Y(1)} x2={X(bez[2])} y2={Y(bez[3])} stroke="#f5a623" />
      <polyline points={pts} fill="none" stroke="#e8eaf2" strokeWidth={2} />
      {[0, 1].map((i) => (
        <circle
          key={i}
          cx={X(bez[i * 2])}
          cy={Y(bez[i * 2 + 1])}
          r={5.5}
          fill={i ? "#f5a623" : "#6d7cff"}
          stroke="#fff"
          strokeWidth={1.5}
          className="cursor-grab"
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture(e.pointerId);
            drag.current = i as 0 | 1;
            beginGesture();
          }}
        />
      ))}
      <text x={4} y={H - 4} fontSize={8} fill="#7b7f93">time →</text>
    </svg>
  );
}
function TweenSection() {
  useStore((s) => s.doc);
  useStore((s) => s.frame);
  useStore((s) => s.activeLayerId);
  const s = getState();
  const l = activeLayer(s);
  const kf = l ? keyAt(l, s.frame) : null;
  if (!l || !kf || l.type === "audio") return null;
  const tw = kf.tween;
  const hasNext = !!nextAdjacent(l, kf);
  return (
    <Section title="Frame & Tween">
      <Row>
        <span className="w-12 text-[11px] text-ink-400">Label</span>
        <input
          key={kf.id + kf.label}
          defaultValue={kf.label}
          placeholder="Frame label"
          onBlur={(e) => e.target.value !== kf.label && A.setKeyProps({ label: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="h-6 min-w-0 flex-1 rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] outline-none focus:border-accent"
        />
      </Row>
      <Row>
        <span className="w-12 text-[11px] text-ink-400">Action</span>
        <Select
          className="flex-1"
          value={kf.action.startsWith("goto:") ? "goto" : kf.action || "none"}
          onChange={(v) => A.setKeyProps({ action: v === "none" ? "" : v === "goto" ? "goto:1" : v })}
          options={[{ v: "none", l: "None" }, { v: "stop", l: "stop()" }, { v: "play", l: "play()" }, { v: "goto", l: "gotoAndPlay(frame)" }]}
        />
        {kf.action.startsWith("goto:") && (
          <NumField className="w-14" value={parseInt(kf.action.slice(5)) || 1} min={1} decimals={0} onChange={(v) => A.setKeyProps({ action: "goto:" + Math.round(v) })} />
        )}
      </Row>
      <p className="text-[10px] text-ink-500">Frame actions run in Test Movie (Ctrl+Enter) and published output.</p>
      {!tw ? (
        <div className="flex gap-1.5 pt-1">
          <Btn className="flex-1" onClick={() => A.addTween("motion")} disabled={!kf.objs.length}>Motion</Btn>
          <Btn className="flex-1" onClick={P.addClassicTween} disabled={!kf.objs.length}>Classic</Btn>
          <Btn className="flex-1" onClick={() => A.addTween("shape")} disabled={!kf.objs.length}>Shape</Btn>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-ink-700 bg-ink-850 p-2">
          <div className="flex items-center justify-between">
            <span
              className={cx(
                "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                tw.kind === "motion" ? "bg-[#33437f] text-sky-100" : tw.kind === "classic" ? "bg-[#5c3b7a] text-violet-100" : "bg-[#2f6a46] text-emerald-100",
              )}
            >
              {tw.kind === "motion" ? "MOTION TWEEN" : tw.kind === "classic" ? "CLASSIC TWEEN" : "SHAPE TWEEN"}
            </span>
            <button className="text-[10px] text-red-300 hover:underline" onClick={A.removeTween}>Remove</button>
          </div>
          {!hasNext && <p className="rounded bg-red-500/15 p-1.5 text-[10px] text-red-200">Needs an end keyframe — press F6 on the last frame.</p>}
          <div className="flex flex-wrap gap-1">
            {EASE_PRESETS.map((p) => {
              const on = JSON.stringify(p.bez) === JSON.stringify(tw.bez) && (p.bez ? true : p.ease === tw.ease);
              return (
                <Btn key={p.name} variant="ghost" active={on} className="px-1.5" onClick={() => A.updateTween({ bez: p.bez, ease: p.ease }, "Ease")}>
                  {p.name}
                </Btn>
              );
            })}
          </div>
          {!tw.bez ? (
            <Row>
              <span className="w-10 text-[11px] text-ink-400">Ease</span>
              <Slider value={tw.ease} min={-100} max={100} onChange={(v) => A.updateTween({ ease: v }, "Ease")} />
              <span className="w-8 text-right font-mono text-[10px]">{tw.ease}</span>
            </Row>
          ) : (
            <BezierEditor tw={tw} />
          )}
          {!tw.bez && <Btn variant="ghost" onClick={() => A.updateTween({ bez: [0.25, 0.1, 0.25, 1] }, "Custom Ease")}>Custom curve…</Btn>}
          <Row>
            <span className="w-10 text-[11px] text-ink-400">Rotate</span>
            <Select value={tw.rotate} onChange={(v) => A.updateTween({ rotate: v })} options={[{ v: "none", l: "None" }, { v: "cw", l: "Clockwise" }, { v: "ccw", l: "Counter-CW" }]} />
            {tw.rotate !== "none" && <NumField className="w-14" label="×" value={tw.turns} min={0} max={20} decimals={0} onChange={(v) => A.updateTween({ turns: v })} />}
          </Row>
          {tw.kind === "motion" && (
            <>
              <Row>
                {tw.path ? (
                  <>
                    <Btn variant="danger" onClick={() => A.setTweenPath(null)}>Remove motion path</Btn>
                    <Check checked={tw.orient} onChange={(v) => A.updateTween({ orient: v })} label="Orient to path" />
                  </>
                ) : (
                  <Btn disabled={!hasNext} onClick={A.addMotionPath}><Waypoints size={12} /> Add motion path</Btn>
                )}
              </Row>
              {tw.path && <p className="text-[10px] text-ink-500">Drag orange anchors & handles on the stage to reshape the path.</p>}
            </>
          )}
        </div>
      )}
    </Section>
  );
}
function AudioSection() {
  useStore((s) => s.doc);
  useStore((s) => s.activeLayerId);
  const s = getState();
  const l = activeLayer(s);
  if (!l || l.type !== "audio") return null;
  return (
    <Section title="Sound">
      {l.clips.length === 0 && <p className="text-[11px] text-ink-400">No sounds on this layer. Drag a sound from the Library or use File → Import.</p>}
      {l.clips.map((c) => (
        <div key={c.id} className="space-y-1.5 rounded-lg border border-ink-700 bg-ink-850 p-2">
          <div className="truncate text-[11px] font-medium text-emerald-300">{s.doc.media[c.soundId]?.name ?? "Sound"}{getSound(c.soundId)?.duration ? ` · ${getSound(c.soundId)!.duration.toFixed(2)}s` : ""}</div>
          <Row>
            <NumField className="w-24" label="@" value={c.start + 1} min={1} decimals={0} title="Start frame" onChange={(v) => A.updateClip(l.id, c.id, { start: Math.round(v) - 1 })} />
            <Select value={c.sync} onChange={(v) => A.updateClip(l.id, c.id, { sync: v })} options={[{ v: "stream", l: "Stream" }, { v: "event", l: "Event" }]} />
          </Row>
          <Row>
            <span className="w-10 text-[11px] text-ink-400">Volume</span>
            <Slider value={c.volume} min={0} max={1.5} step={0.05} onChange={(v) => A.updateClip(l.id, c.id, { volume: v })} />
          </Row>
          <Row>
            <Check checked={c.loop} onChange={(v) => A.updateClip(l.id, c.id, { loop: v })} label="Loop" />
            <button className="ml-auto text-red-300 hover:text-red-200" title="Remove sound" onClick={() => A.removeClip(l.id, c.id)}><Trash2 size={13} /></button>
          </Row>
          <div className="space-y-1.5 rounded border border-ink-700 p-1.5">
            <div className="text-[10px] uppercase tracking-wide text-ink-400">Clip · trim &amp; mix</div>
            <Row>
              <NumField
                className="w-[86px]"
                label="In"
                suffix="s"
                value={c.inPoint ?? 0}
                min={0}
                max={getSound(c.soundId)?.duration ?? 3600}
                step={0.05}
                onChange={(v) => updateClip(c.id, { inPoint: Math.min(v, (c.outPoint ?? Infinity) - 0.05) })}
              />
              <NumField
                className="w-[86px]"
                label="Out"
                suffix="s"
                value={c.outPoint ?? getSound(c.soundId)?.duration ?? 0}
                min={0.05}
                max={getSound(c.soundId)?.duration ?? 3600}
                step={0.05}
                onChange={(v) => updateClip(c.id, { outPoint: Math.max(v, (c.inPoint ?? 0) + 0.05) })}
              />
              <NumField className="w-[74px]" label="Fade in" suffix="s" value={c.fadeIn ?? 0} min={0} max={30} step={0.05} onChange={(v) => updateClip(c.id, { fadeIn: v })} />
              <NumField className="w-[74px]" label="Fade out" suffix="s" value={c.fadeOut ?? 0} min={0} max={30} step={0.05} onChange={(v) => updateClip(c.id, { fadeOut: v })} />
            </Row>
            <Row>
              <span className="w-10 text-[11px] text-ink-400">Pan</span>
              <Slider value={c.pan ?? 0} min={-1} max={1} step={0.05} onChange={(v) => updateClip(c.id, { pan: v })} />
              <span className="w-8 text-right text-[10px] text-ink-400">{(c.pan ?? 0) === 0 ? "C" : (c.pan ?? 0) < 0 ? `L${Math.round(-(c.pan ?? 0) * 100)}` : `R${Math.round((c.pan ?? 0) * 100)}`}</span>
            </Row>
            <Row>
              <Btn onClick={() => trimClipToPlayhead(c.id, "in")}>Trim in ▶</Btn>
              <Btn onClick={() => trimClipToPlayhead(c.id, "out")}>Trim out ▶</Btn>
              <Btn onClick={() => splitClipAtPlayhead(c.id)}>Split ▶</Btn>
              <Check checked={!!c.muted} onChange={(v) => updateClip(c.id, { muted: v })} label="Mute" />
            </Row>
            <p className="text-[10px] text-ink-500">In/out trim the source, fades and pan are honoured by playback, WebM and Test Movie exports.</p>
          </div>
        </div>
      ))}
    </Section>
  );
}
function BrushPresets() {
  const presets = usePrefs((p) => p.brushPresets);
  return (
    <div className="space-y-1 rounded border border-ink-700 p-1.5">
      <div className="flex items-center gap-1">
        <span className="text-[10px] uppercase tracking-wide text-ink-400">Brush presets</span>
        <button
          className="ml-auto rounded bg-ink-700 px-1.5 py-0.5 text-[10px] hover:bg-ink-600"
          onClick={() => {
            const n = window.prompt("Preset name", `Brush ${presets.length + 1}`);
            if (n !== null) saveBrushPreset(n);
          }}
        >
          Save current
        </button>
      </div>
      {presets.length === 0 && <p className="text-[10px] text-ink-500">Save the current size, taper, smoothing and mode as a preset.</p>}
      {presets.map((p) => (
        <div key={p.id} className="flex items-center gap-1 text-[10px]">
          <button className="flex-1 truncate text-left text-ink-200 hover:text-accent" title={`Apply ${p.name}`} onClick={() => applyBrushPreset(p.id)}>
            {p.name}
          </button>
          <span className="text-ink-500">{p.size}px · {p.mode}</span>
          <button className="text-ink-500 hover:text-red-300" title="Delete preset" onClick={() => deleteBrushPreset(p.id)}>
            <Trash2 size={10} />
          </button>
        </div>
      ))}
    </div>
  );
}

function ToolSection() {
  const tool = useStore((s) => s.tool);
  const hasPressure = detectPressure();
  const o = useStore((s) => s.toolOpts);
  const mergeMode = useStore((s) => !!s.doc.meta?.mergeDrawing);
  const fill = useStore((s) => s.fill);
  const stroke = useStore((s) => s.stroke);
  const sw = useStore((s) => s.sw);
  const setO = (p: Partial<typeof o>) => set({ toolOpts: { ...o, ...p } });
  const drawing = ["rect", "oval", "star", "line", "pen", "pencil", "brush", "text", "bucket", "ink", "polylasso", "pivot", "bitmapselect"].includes(tool);
  if (!drawing && tool !== "eraser") return null;
  const title = {
    rect: "Rectangle", oval: "Oval", star: "PolyStar", line: "Line", pen: "Pen", pencil: "Pencil",
    brush: "Brush", text: "Text", bucket: "Paint Bucket", ink: "Ink Bottle", eraser: "Eraser",
    polylasso: "Polygon Lasso", pivot: "Pivot", bitmapselect: "Bitmap Selection",
  }[tool as string];
  return (
    <Section title={`Tool · ${title}`}>
      {drawing && (
        <>
          {tool !== "line" && tool !== "pencil" && tool !== "pen" && tool !== "brush" && (
            typeof fill === "object" && fill ? <FillChip fill={fill} label="Fill" /> : <ColorField label="Fill" value={fill as string | null} alpha nullable onClear={() => A.applyFill(null)} onChange={(c) => A.applyFill(c)} />
          )}
          {tool === "brush" && <ColorField label="Color" value={typeof fill === "string" ? fill : "#ffffff"} alpha onChange={(c) => A.applyFill(c)} />}
          {tool !== "brush" && tool !== "text" && tool !== "bucket" && (
            <>
              <ColorField label="Stroke" value={stroke} alpha nullable onClear={() => A.applyStroke(null)} onChange={(c) => A.applyStroke(c)} />
              <NumField label="W" suffix="px · stroke width" value={sw} min={0} max={200} step={0.5} onChange={(v) => A.applyStrokeWidth(v)} />
            </>
          )}
        </>
      )}
      {tool === "rect" && <NumField label="R" suffix="px · corner radius" value={o.radius} min={0} max={1000} onChange={(v) => setO({ radius: v })} />}
      {tool === "bucket" && (
        <>
          <NumField label="Tol" suffix="colour tolerance (0–255)" value={o.bucketTolerance} min={0} max={255} decimals={0} onChange={(v) => setO({ bucketTolerance: v })} />
          <NumField label="Gap" suffix="px · closes gaps up to this size" value={o.bucketGap} min={0} max={12} decimals={0} onChange={(v) => setO({ bucketGap: v })} />
          <NumField label="Grow" suffix="px · expand the filled area" value={o.bucketExpand} min={0} max={12} decimals={0} onChange={(v) => setO({ bucketExpand: v })} />
          <p className="text-[10px] leading-relaxed text-ink-500">
            The bucket floods the area under the pointer, bridges gaps by thickening the surrounding artwork, then traces the result into a real filled path.
          </p>
        </>
      )}
      {tool === "polylasso" && (
        <p className="text-[10px] leading-relaxed text-ink-500">
          Click to add corners, click the first point (or press Enter) to close and select, Esc cancels. Alt = only fully enclosed objects, Shift = add to the selection.
        </p>
      )}
      {tool === "pivot" && (
        <p className="text-[10px] leading-relaxed text-ink-500">
          Select an object, then click to place its pivot. Rotation and scaling then happen around that point; the numeric pivot fields stay in sync.
        </p>
      )}
      {tool === "bitmapselect" && (
        <p className="text-[10px] leading-relaxed text-ink-500">
          Click a bitmap to select it, or drag a box to select every bitmap it touches. Vector artwork and symbols are ignored.
        </p>
      )}
      {tool === "oval" && (
        <>
          <Row>
            <NumField label="A0" suffix="° start" value={o.ovalStart} min={-360} max={360} decimals={0} onChange={(v) => setO({ ovalStart: v })} />
            <NumField label="A1" suffix="° end" value={o.ovalEnd} min={-360} max={360} decimals={0} onChange={(v) => setO({ ovalEnd: v })} />
          </Row>
          <Row>
            <Btn onClick={() => setO({ ovalStart: 0, ovalEnd: 360, inner: 0 })}>Ellipse</Btn>
            <Btn onClick={() => setO({ ovalStart: 0, ovalEnd: 180, inner: 0 })}>Arc</Btn>
            <Btn onClick={() => setO({ ovalStart: 0, ovalEnd: 360, inner: 40 })}>Donut</Btn>
          </Row>
          <NumField label="I" suffix="% · inner radius" value={o.inner} min={0} max={95} decimals={0} onChange={(v) => setO({ inner: v })} />
        </>
      )}
      {tool === "star" && (
        <>
          <Row>
            <NumField label="N" suffix="sides" value={o.sides} min={3} max={40} decimals={0} onChange={(v) => setO({ sides: Math.round(v) })} />
          </Row>
          <Check checked={o.star} onChange={(v) => setO({ star: v })} label="Star (otherwise polygon)" />
          {o.star && <NumField label="D" suffix="% · point depth" value={o.depth} min={0} max={95} decimals={0} onChange={(v) => setO({ depth: v })} />}
        </>
      )}
      {tool === "brush" && (
        <>
          <NumField label="S" suffix="px · size" value={o.brushSize} min={1} max={200} decimals={0} onChange={(v) => setO({ brushSize: v })} />
          <Select value={o.brushMode} onChange={(v) => setO({ brushMode: v })} options={[{ v: "fluid", l: "Fluid brush (pressure + speed)" }, { v: "classic", l: "Classic brush (pressure only)" }]} className="w-full" />
          <p className={`text-[10px] leading-relaxed ${hasPressure ? "text-emerald-400" : "text-amber-400"}`}>
            {hasPressure
              ? "Stylus detected — pressure and tilt drive the brush width."
              : "No pressure-capable input detected (mouse/trackpad): strokes keep a constant width. Connect a pen tablet for pressure and tilt."}
          </p>
          <NumField label="T" suffix="% · end taper" value={o.brushTaper} min={0} max={100} decimals={0} onChange={(v) => setO({ brushTaper: v })} />
          <NumField label="Sp" title="Spacing between stamps, as a percentage of the brush size" suffix="% · spacing" value={o.brushSpacing} min={1} max={200} decimals={0} onChange={(v) => setO({ brushSpacing: v })} />
          {o.brushMode === "fluid" && (
            <NumField label="M" suffix="% · width smoothing" value={o.brushSmoothing} min={0} max={100} decimals={0} onChange={(v) => setO({ brushSmoothing: v })} />
          )}
          <Check checked={o.brushPressure} onChange={(v) => setO({ brushPressure: v })} label="Stylus pressure" />
          <BrushPresets />
        </>
      )}
      {tool === "pencil" && (
        <Select value={o.smooth} onChange={(v) => setO({ smooth: v })} options={[{ v: "smooth", l: "Smooth" }, { v: "straighten", l: "Straighten" }, { v: "ink", l: "Ink (keep detail)" }]} className="w-full" />
      )}
      {tool === "eraser" && (
        <>
          <Select
            value={o.eraserMode}
            onChange={(v) => setO({ eraserMode: v })}
            options={[{ v: "objects", l: "Erase objects" }, { v: "fills", l: "Erase fills" }, { v: "lines", l: "Erase lines" }, { v: "selected", l: "Erase selected only" }]}
            className="w-full"
          />
          <NumField label="S" suffix="px · size" value={o.eraserSize} min={2} max={200} decimals={0} onChange={(v) => setO({ eraserSize: v })} />
        </>
      )}
      {tool === "text" && <ColorField label="Color" value={typeof fill === "string" ? fill : "#ffffff"} alpha onChange={(c) => A.applyFill(c)} />}
      {["rect", "oval", "star", "line", "pencil", "brush"].includes(tool) && (
        <Check checked={mergeMode} onChange={(v) => A.setMergeDrawing(v)} label="Merge Drawing (fuse with shapes you touch)" />
      )}
    </Section>
  );
}
function DocSection() {
  const doc = useStore((s) => s.doc);
  return (
    <Section title="Document">
      <Row><span className="w-12 text-[11px] text-ink-400">Name</span><span className="truncate text-[11px] text-ink-100">{doc.name}</span></Row>
      <Row><span className="w-12 text-[11px] text-ink-400">Stage</span><span className="text-[11px] text-ink-100">{doc.w} × {doc.h} px</span></Row>
      <Row><span className="w-12 text-[11px] text-ink-400">Rate</span><span className="text-[11px] text-ink-100">{doc.fps} fps</span></Row>
      <ColorField label="Color" value={doc.bg} onChange={(c) => A.setDocProps({ bg: c })} />
      <Row>
        <span className="w-12 text-[11px] text-ink-400">Target</span>
        <Select value={doc.target} onChange={(v) => A.setDocProps({ target: v })} className="flex-1" options={[{ v: "html5", l: "HTML5 Canvas" }, { v: "video", l: "Video / GIF" }]} />
      </Row>
      <Btn onClick={() => set({ modal: "docSettings" })}>Document settings…</Btn>
    </Section>
  );
}
function ObjectSections({ objs }: { objs: Obj[] }) {
  const doc = useStore((s) => s.doc);
  const [lock, setLock] = useState(true);
  const o = objs[0];
  const multi = objs.length > 1;
  const u = A.updateSelected;
  const bb = boundsOfObjs(objs, doc)!;
  const lb = localBounds(o, doc);
  const w = lb.w * Math.abs(o.sx);
  const h = lb.h * Math.abs(o.sy);
  const shape = o.kind === "rect" || o.kind === "oval" || o.kind === "star" || o.kind === "path" ? o : null;
  const sym = o.kind === "symbol" ? doc.symbols[o.symbolId] : null;
  const len = sym ? symbolLength(doc, sym.id) : 1;
  const aabb = worldAABB(o, doc);
  void aabb;
  const title = multi ? `${objs.length} objects` : o.kind === "symbol" ? `Symbol instance · ${sym?.name ?? "?"}` : o.kind === "path" ? "Path" : o.kind[0].toUpperCase() + o.kind.slice(1);
  return (
    <>
      <div className="border-b border-ink-700/70 bg-ink-850 px-3 py-2 text-[11px] font-semibold text-ink-100">{title}</div>
      <Section title="Position & Size">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          <NumField label="X" value={bb.x} step={1} onChange={(v) => { const d = v - bb.x; u("Move", (ob) => (ob.x += d)); }} />
          <NumField label="Y" value={bb.y} step={1} onChange={(v) => { const d = v - bb.y; u("Move", (ob) => (ob.y += d)); }} />
          {!multi && (
            <>
              <NumField label="W" value={w} step={1} min={0.01} onChange={(v) => u("Resize", (ob) => { const b = localBounds(ob, doc); const k = ob.sy / (ob.sx || 1); ob.sx = (Math.sign(ob.sx) || 1) * v / (b.w || 1); if (lock) ob.sy = ob.sx * k; })} />
              <NumField label="H" value={h} step={1} min={0.01} onChange={(v) => u("Resize", (ob) => { const b = localBounds(ob, doc); const k = ob.sx / (ob.sy || 1); ob.sy = (Math.sign(ob.sy) || 1) * v / (b.h || 1); if (lock) ob.sx = ob.sy * k; })} />
              <NumField label="∠" suffix="°" value={o.rot} step={1} onChange={(v) => u("Rotate", (ob) => (ob.rot = v))} />
              <div className="flex items-center gap-1">
                <NumField label="S" suffix="°" title="Skew X" value={o.skx} step={1} min={-80} max={80} onChange={(v) => u("Skew", (ob) => (ob.skx = v))} />
                <button title="Lock aspect ratio" onClick={() => setLock(!lock)} className={cx("grid h-6 w-6 shrink-0 place-items-center rounded", lock ? "text-accent" : "text-ink-500")}>
                  {lock ? <Link2 size={13} /> : <Link2Off size={13} />}
                </button>
              </div>
              <NumField label="SkY" suffix="°" title="Skew Y" value={o.sky ?? 0} step={1} min={-80} max={80} onChange={(v) => u("Skew Y", (ob) => (ob.sky = v))} />
              <NumField label="pivot" title="Pivot X (local offset used for rotation/skew)" value={o.pivotX ?? 0} step={1} onChange={(v) => u("Pivot", (ob) => (ob.pivotX = v))} />
              <NumField label="pivot" title="Pivot Y" value={o.pivotY ?? 0} step={1} onChange={(v) => u("Pivot", (ob) => (ob.pivotY = v))} />
            </>
          )}
        </div>
      </Section>
      {shape && (
        <Section title="Fill & Stroke">
          {typeof shape.fill === "object" && shape.fill ? (
            <FillChip fill={shape.fill} label="Fill" />
          ) : (
            <ColorField label="Fill" value={shape.fill as string | null} alpha nullable onClear={() => A.applyFill(null)} onChange={(c) => A.applyFill(c)} />
          )}
          <ColorField label="Stroke" value={shape.stroke} alpha nullable onClear={() => A.applyStroke(null)} onChange={(c) => A.applyStroke(c)} />
          <NumField label="W" suffix="px · stroke width" value={shape.sw} min={0} max={200} step={0.5} onChange={(v) => A.applyStrokeWidth(v)} />
        </Section>
      )}
      {!multi && shape && shape.stroke && shape.sw > 0 && (
        <Section title="Stroke Style">
          <Row>
            <span className="w-12 text-[11px] text-ink-400">Align</span>
            <Select
              className="flex-1"
              value={shape.strokeStyle?.align ?? "center"}
              onChange={(v) => A.setStrokeStyle({ align: v as "center" | "inside" | "outside" })}
              options={[{ v: "center", l: "Centre" }, { v: "inside", l: "Inside" }, { v: "outside", l: "Outside" }]}
            />
          </Row>
          <Row>
            <span className="w-12 text-[11px] text-ink-400">Taper</span>
            <Select
              className="flex-1"
              value={shape.strokeStyle?.taper ?? "none"}
              onChange={(v) => A.setStrokeStyle({ taper: v as "none" | "both" | "start" | "end", ...(v === "none" ? {} : { minWidth: shape.strokeStyle?.minWidth ?? 0.15 }) })}
              options={[{ v: "none", l: "Uniform width" }, { v: "both", l: "Both ends" }, { v: "start", l: "Start only" }, { v: "end", l: "End only" }]}
            />
          </Row>
          {shape.strokeStyle?.taper && shape.strokeStyle.taper !== "none" && (
            <NumField
              label="Tip"
              suffix="× width at the tapered end"
              value={shape.strokeStyle.minWidth ?? 0.15}
              min={0.02}
              max={1}
              step={0.05}
              onChange={(v) => A.setStrokeStyle({ minWidth: v })}
            />
          )}
          <Row>
            <span className="w-12 text-[11px] text-ink-400">Cap</span>
            <Select
              className="flex-1"
              value={shape.strokeStyle?.cap ?? "round"}
              onChange={(v) => A.setStrokeStyle({ cap: v as "butt" | "round" | "square" })}
              options={[{ v: "round", l: "Round" }, { v: "butt", l: "Butt" }, { v: "square", l: "Square" }]}
            />
          </Row>
          <Row>
            <span className="w-12 text-[11px] text-ink-400">Join</span>
            <Select
              className="flex-1"
              value={shape.strokeStyle?.join ?? "round"}
              onChange={(v) => A.setStrokeStyle({ join: v as "miter" | "round" | "bevel" })}
              options={[{ v: "round", l: "Round" }, { v: "miter", l: "Miter" }, { v: "bevel", l: "Bevel" }]}
            />
          </Row>
          {shape.strokeStyle?.join === "miter" && (
            <NumField label="Miter" value={shape.strokeStyle.miter ?? 10} min={1} max={40} decimals={0} onChange={(v) => A.setStrokeStyle({ miter: v })} />
          )}
          <Row>
            <span className="w-12 text-[11px] text-ink-400">Dash</span>
            <input
              value={(shape.strokeStyle?.dash ?? []).join(" ")}
              placeholder="e.g. 8 4"
              onChange={(e) => {
                const parts = e.target.value.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
                A.setStrokeStyle({ dash: parts.length ? parts : undefined });
              }}
              className="h-6 min-w-0 flex-1 rounded border border-ink-700 bg-ink-900 px-1 font-mono text-[11px] outline-none focus:border-accent"
            />
          </Row>
          <p className="text-[10px] text-ink-500">Inside/outside alignment and tapers are exported as real geometry (SVG paths / vector HTML5).</p>
        </Section>
      )}
      {!multi && o.kind === "rect" && (
        <Section title="Rectangle Options">
          <Row>
            <NumField label="R" suffix="px · corner radius" value={o.r} min={0} max={2000} onChange={(v) => u("Corner Radius", (ob) => ob.kind === "rect" && (ob.r = v))} />
            <Btn
              variant="ghost"
              active={!o.rc}
              onClick={() => u("Uniform Corners", (ob) => ob.kind === "rect" && delete ob.rc)}
              title="Use one radius for every corner"
            >
              Uniform
            </Btn>
          </Row>
          <Row>
            {(["TL", "TR", "BR", "BL"] as const).map((label, i) => (
              <NumField
                key={label}
                label={label}
                value={(o.rc ?? [o.r, o.r, o.r, o.r])[i]}
                min={0}
                max={2000}
                onChange={(v) =>
                  u("Corner Radii", (ob) => {
                    if (ob.kind !== "rect") return;
                    const cur: [number, number, number, number] = ob.rc ? [...ob.rc] : [ob.r, ob.r, ob.r, ob.r];
                    cur[i] = v;
                    ob.rc = cur;
                  })
                }
              />
            ))}
          </Row>
        </Section>
      )}
      {!multi && o.kind === "oval" && (
        <Section title="Oval Options">
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            <NumField label="S" suffix="°" title="Start angle" value={o.a0} step={1} onChange={(v) => u("Oval", (ob) => ob.kind === "oval" && (ob.a0 = v))} />
            <NumField label="E" suffix="°" title="End angle" value={o.a1} step={1} onChange={(v) => u("Oval", (ob) => ob.kind === "oval" && (ob.a1 = v))} />
          </div>
          <NumField label="I" suffix="% · inner radius" value={o.inner} min={0} max={95} onChange={(v) => u("Oval", (ob) => ob.kind === "oval" && (ob.inner = v))} />
        </Section>
      )}
      {!multi && o.kind === "star" && (
        <Section title="PolyStar Options">
          <NumField label="N" suffix="sides" value={o.sides} min={3} max={40} decimals={0} onChange={(v) => u("PolyStar", (ob) => ob.kind === "star" && (ob.sides = Math.round(v)))} />
          <Check checked={o.star} onChange={(v) => u("PolyStar", (ob) => ob.kind === "star" && (ob.star = v))} label="Star" />
          {o.star && <NumField label="D" suffix="% · depth" value={o.depth} min={0} max={95} onChange={(v) => u("PolyStar", (ob) => ob.kind === "star" && (ob.depth = v))} />}
        </Section>
      )}
      {!multi && o.kind === "path" && (
        <Section title="Path">
          <Row><span className="text-[11px] text-ink-400">{o.nodes.length} anchor points · {o.closed ? "closed" : "open"}</span></Row>
          <Row>
            <Btn onClick={() => set({ tool: "subselect" })}>Edit nodes (A)</Btn>
            <Check checked={o.closed} onChange={(v) => u("Close Path", (ob) => ob.kind === "path" && (ob.closed = v))} label="Closed" />
          </Row>
        </Section>
      )}
      {!multi && o.kind === "text" && (
        <Section title="Text">
          <textarea
            value={o.text}
            onChange={(e) => u("Edit Text", (ob) => ob.kind === "text" && (ob.text = e.target.value))}
            onKeyDown={(e) => e.stopPropagation()}
            rows={2}
            className="w-full resize-none rounded border border-ink-700 bg-ink-900 p-1.5 text-[11px] outline-none focus:border-accent"
          />
          <Select value={o.font} onChange={(v) => u("Font", (ob) => ob.kind === "text" && (ob.font = v))} options={FONTS.map((f) => ({ v: f, l: f.split(",")[0].replace(/'/g, "") }))} className="w-full" />
          <Row>
            <NumField label="Sz" value={o.size} min={4} max={600} decimals={0} onChange={(v) => u("Font Size", (ob) => ob.kind === "text" && (ob.size = v))} />
            <ColorField value={o.color} alpha onChange={(c) => A.applyFill(c)} />
          </Row>
          <Row>
            <Btn active={o.bold} onClick={() => u("Bold", (ob) => ob.kind === "text" && (ob.bold = !ob.bold))}><Bold size={12} /></Btn>
            <Btn active={o.italic} onClick={() => u("Italic", (ob) => ob.kind === "text" && (ob.italic = !ob.italic))}><Italic size={12} /></Btn>
            <span className="mx-1 h-4 w-px bg-ink-700" />
            {(["left", "center", "right"] as const).map((a) => (
              <Btn key={a} active={o.align === a} onClick={() => u("Align Text", (ob) => ob.kind === "text" && (ob.align = a))}>
                {a === "left" ? <AlignLeft size={12} /> : a === "center" ? <AlignCenter size={12} /> : <AlignRight size={12} />}
              </Btn>
            ))}
          </Row>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            <NumField label="T" title="Letter spacing" value={o.ls} step={0.5} onChange={(v) => u("Tracking", (ob) => ob.kind === "text" && (ob.ls = v))} />
            <NumField label="L" title="Line height" value={o.lh} step={0.05} min={0.5} max={4} onChange={(v) => u("Leading", (ob) => ob.kind === "text" && (ob.lh = v))} />
            <NumField label="K" title="Kerning (extra px per glyph)" value={o.kern ?? 0} step={0.25} onChange={(v) => u("Kerning", (ob) => ob.kind === "text" && (ob.kern = v))} />
            <NumField label="¶" title="Paragraph spacing" value={o.paraSpacing ?? 0} step={1} min={0} max={400} onChange={(v) => u("Paragraph Spacing", (ob) => ob.kind === "text" && (ob.paraSpacing = v))} />
            <NumField label="In" title="First-line indent" value={o.indent ?? 0} step={1} min={-400} max={400} onChange={(v) => u("Indent", (ob) => ob.kind === "text" && (ob.indent = v))} />
            <Select
              value={o.dir ?? "ltr"}
              onChange={(v) => u("Text Direction", (ob) => ob.kind === "text" && (ob.dir = v as "ltr" | "rtl" | "auto"))}
              options={[{ v: "ltr", l: "Left → right" }, { v: "rtl", l: "Right → left" }, { v: "auto", l: "Auto (first strong char)" }]}
            />
            <NumField label="Ml" title="Left margin inside the box" value={o.marginL ?? 0} step={1} min={0} max={400} onChange={(v) => u("Left Margin", (ob) => ob.kind === "text" && (ob.marginL = v))} />
            <NumField label="Mr" title="Right margin" value={o.marginR ?? 0} step={1} min={0} max={400} onChange={(v) => u("Right Margin", (ob) => ob.kind === "text" && (ob.marginR = v))} />
            <NumField label="Mt" title="Top margin" value={o.marginT ?? 0} step={1} min={0} max={400} onChange={(v) => u("Top Margin", (ob) => ob.kind === "text" && (ob.marginT = v))} />
          </div>
          <Select value={o.ttype} onChange={(v) => u("Text Type", (ob) => ob.kind === "text" && (ob.ttype = v))} options={[{ v: "static", l: "Static text" }, { v: "dynamic", l: "Dynamic text" }, { v: "input", l: "Input text" }]} className="w-full" />
          <Row>
            <NumField
              label="Wrap"
              title="Area text: wrap width in px (0 = auto width)"
              value={o.boxW ?? 0}
              min={0}
              max={4000}
              decimals={0}
              onChange={(v) => A.setTextBoxWidth(v)}
            />
            <span className="text-[10px] text-ink-500">{o.pathNodes ? "on path" : o.boxW ? "area text" : "auto"}</span>
            <NumField
              label="Height"
              title="Fixed text-box height in px (0 = height follows the text); vertical alignment uses it"
              value={o.boxH ?? 0}
              min={0}
              max={4000}
              decimals={0}
              onChange={(v) => u("Text Box Height", (ob) => ob.kind === "text" && (v > 0 ? (ob.boxH = v) : delete ob.boxH))}
            />
          </Row>
          <label className="flex items-center gap-1.5" title="Tab stops in px from the text left edge — comma separated. Empty uses a four-space grid.">
            <span className="min-w-4 shrink-0 text-[11px] font-medium text-ink-400">Tabs</span>
            <input
              value={(o.tabs ?? []).join(", ")}
              placeholder="e.g. 60, 140, 220"
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                const stops = e.target.value
                  .split(/[,;\s]+/)
                  .map((n) => parseFloat(n))
                  .filter((n) => Number.isFinite(n) && n > 0);
                u("Tab Stops", (ob) => {
                  if (ob.kind !== "text") return;
                  if (stops.length) ob.tabs = stops;
                  else delete ob.tabs;
                });
              }}
              className="h-6 w-full min-w-0 rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] text-ink-100 outline-none focus:border-accent"
            />
          </label>
          <Row>
            <Btn onClick={A.textOnPath} title="Attach this text to the selected path">Text on path</Btn>
            <Btn variant="ghost" disabled={!o.pathNodes} onClick={A.detachTextFromPath}>Detach</Btn>
          </Row>
          {o.pathNodes && (
            <Row>
              <NumField label="Start" suffix="%" value={Math.round((o.pathOffset ?? 0) * 100)} min={0} max={100} decimals={0}
                onChange={(v) => u("Text Path Offset", (ob) => ob.kind === "text" && (ob.pathOffset = v / 100))} />
              <Btn active={o.pathSided !== "right"} onClick={() => u("Text Path Side", (ob) => ob.kind === "text" && (ob.pathSided = "left"))}>Left</Btn>
              <Btn active={o.pathSided === "right"} onClick={() => u("Text Path Side", (ob) => ob.kind === "text" && (ob.pathSided = "right"))}>Right</Btn>
            </Row>
          )}
          <Btn onClick={A.breakApart}>Break apart into letters (Ctrl+B)</Btn>
        </Section>
      )}
      {!multi && o.kind === "symbol" && sym && (
        <Section title="Symbol Instance">
          <Row>
            <SymbolThumb doc={doc} symbolId={sym.id} w={44} h={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] font-medium text-ink-100">{sym.name}</div>
              <Select value={sym.type} onChange={(v) => A.setSymbolType(sym.id, v)} options={[{ v: "graphic", l: "Graphic" }, { v: "movieclip", l: "Movie Clip" }, { v: "button", l: "Button" }]} className="mt-1 w-full" />
            </div>
          </Row>
          <Btn onClick={() => A.enterSymbol(sym.id)}>Edit symbol</Btn>
          {sym.type === "graphic" && (
            <>
              <Row>
                <span className="w-12 text-[11px] text-ink-400">Looping</span>
                <Select value={o.loop} onChange={(v) => u("Looping", (ob) => ob.kind === "symbol" && (ob.loop = v))} className="flex-1" options={[{ v: "loop", l: "Loop" }, { v: "once", l: "Play Once" }, { v: "single", l: "Single Frame" }]} />
              </Row>
              <NumField label="F" suffix={`first frame (of ${len})`} value={o.first + 1} min={1} max={len} decimals={0} onChange={(v) => u("First Frame", (ob) => ob.kind === "symbol" && (ob.first = Math.round(v) - 1))} />
              {len > 1 && (
                <div>
                  <div className="mb-1 text-[10px] uppercase tracking-wider text-ink-400">Frame picker</div>
                  <div className="grid max-h-32 grid-cols-4 gap-1 overflow-auto">
                    {Array.from({ length: Math.min(len, 48) }, (_, i) => (
                      <button key={i} title={`Frame ${i + 1}`} onClick={() => u("Frame Picker", (ob) => { if (ob.kind === "symbol") { ob.first = i; ob.loop = "single"; } })} className={cx("rounded border p-0.5", o.loop === "single" && o.first === i ? "border-accent" : "border-transparent hover:border-ink-500")}>
                        <SymbolThumb doc={doc} symbolId={sym.id} frame={i} w={40} h={30} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
          {sym.type === "movieclip" && <NumField label="F" suffix="start offset" value={o.first} min={0} decimals={0} onChange={(v) => u("Clip Offset", (ob) => ob.kind === "symbol" && (ob.first = Math.round(v)))} />}
          {sym.type === "button" && (
            <Row>
              <span className="w-12 text-[11px] text-ink-400">On click</span>
              <Select
                className="flex-1"
                value={o.onClick.startsWith("goto:") ? "goto" : o.onClick || "none"}
                onChange={(v) => u("Button Action", (ob) => ob.kind === "symbol" && (ob.onClick = v === "none" ? "" : v === "goto" ? "goto:1" : v))}
                options={[{ v: "none", l: "Nothing" }, { v: "play", l: "play()" }, { v: "stop", l: "stop()" }, { v: "goto", l: "gotoAndPlay(n)" }]}
              />
              {o.onClick.startsWith("goto:") && <NumField className="w-14" value={parseInt(o.onClick.slice(5)) || 1} min={1} decimals={0} onChange={(v) => u("Button Action", (ob) => ob.kind === "symbol" && (ob.onClick = "goto:" + Math.round(v)))} />}
            </Row>
          )}
          {sym.type !== "graphic" && <p className="text-[10px] leading-relaxed text-ink-500">{sym.type === "movieclip" ? "Movie clips play independently of the main timeline in Test Movie & exports." : "Button frames: 1 Up · 2 Over · 3 Down. Hover & click it in Test Movie."}</p>}
        </Section>
      )}
      {!multi && o.kind === "bitmap" && (
        <Section title="Bitmap"><span className="text-[11px] text-ink-400">{doc.media[o.assetId]?.name} · {doc.media[o.assetId]?.w}×{doc.media[o.assetId]?.h}px</span></Section>
      )}
      <Section title="Color Effect" defaultOpen={false}>
        <Row>
          <span className="w-12 text-[11px] text-ink-400">Alpha</span>
          <Slider value={Math.round(o.alpha * 100)} min={0} max={100} onChange={(v) => u("Alpha", (ob) => (ob.alpha = v / 100))} />
          <span className="w-9 text-right font-mono text-[10px]">{Math.round(o.alpha * 100)}%</span>
        </Row>
        <Row>
          <span className="w-12 text-[11px] text-ink-400">Bright</span>
          <Slider value={o.bright} min={-100} max={100} onChange={(v) => u("Brightness", (ob) => (ob.bright = v))} />
          <span className="w-9 text-right font-mono text-[10px]">{Math.round(o.bright)}</span>
        </Row>
        <ColorField label="Tint" value={o.tint} onChange={(c) => u("Tint", (ob) => { ob.tint = c; if (!ob.tintAmt) ob.tintAmt = 0.5; })} />
        <Row>
          <span className="w-12 text-[11px] text-ink-400">Amount</span>
          <Slider value={Math.round(o.tintAmt * 100)} min={0} max={100} onChange={(v) => u("Tint", (ob) => (ob.tintAmt = v / 100))} />
          <span className="w-9 text-right font-mono text-[10px]">{Math.round(o.tintAmt * 100)}%</span>
        </Row>
      </Section>
      <Section title="Filters" defaultOpen={false}>
        <NumField label="B" suffix="px · blur" value={o.blur} min={0} max={100} step={0.5} onChange={(v) => u("Blur", (ob) => (ob.blur = v))} />
        <div className="text-[10px] uppercase tracking-wider text-ink-400">Drop shadow</div>
        <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
          <NumField label="D" title="Distance" value={o.shDist} min={0} max={200} onChange={(v) => u("Shadow", (ob) => (ob.shDist = v))} />
          <NumField label="B" title="Blur" value={o.shBlur} min={0} max={100} onChange={(v) => u("Shadow", (ob) => (ob.shBlur = v))} />
          <NumField label="∠" title="Angle" value={o.shAngle} onChange={(v) => u("Shadow", (ob) => (ob.shAngle = v))} />
        </div>
        <ColorField label="Color" value={o.shColor} alpha onChange={(c) => u("Shadow", (ob) => (ob.shColor = c))} />
        <div className="text-[10px] uppercase tracking-wider text-ink-400">Glow</div>
        <NumField label="B" suffix="px · blur" value={o.glow} min={0} max={100} onChange={(v) => u("Glow", (ob) => (ob.glow = v))} />
        <ColorField label="Color" value={o.glowColor} alpha onChange={(c) => u("Glow", (ob) => (ob.glowColor = c))} />
        <p className="text-[10px] text-ink-500">Filters need Canvas filter support (Chrome, Edge, Firefox).</p>
      </Section>
    </>
  );
}
/** True when the input device can report pressure (pen/stylus). */
function detectPressure(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const nav = navigator as Navigator & { maxTouchPoints?: number };
  return typeof PointerEvent !== "undefined" && (nav.maxTouchPoints ?? 0) > 0;
}
export default function Properties() {
  useStore((s) => s.doc);
  useStore((s) => s.selIds);
  useStore((s) => s.frame);
  const objs = selectedObjs(getState());
  return (
    <div className="h-full overflow-auto">
      {objs.length > 0 ? <ObjectSections objs={objs} /> : null}
      <ToolSection />
      <AudioSection />
      <TweenSection />
      {objs.length === 0 && <DocSection />}
    </div>
  );
}