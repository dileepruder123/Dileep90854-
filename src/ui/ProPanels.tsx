import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bone as BoneIcon, Copy, Film, Layers, ListTree, Plus, Spline, Trash2, Video, Wand2, ZoomIn,
} from "lucide-react";
import * as P from "../advanced";
import { AUTOMATION_SAMPLE, runAutomation } from "../completion";
import * as A from "../actions";
import { beginGesture, endGesture, getState, selectedObjs, set, useStore, toast } from "../store";
import type { Bone, FilterDef } from "../model/types";
import { cameraAnimated, cameraLayer } from "../engine/camera";
import { bonesAtFrame, solveFK } from "../engine/rig";
import { BLEND_MODES } from "../engine/render";
import { samplePropTrack, timelineLength } from "../engine/timeline";
import { visemeRuns } from "../engine/lipsync";
import { EASE_PRESETS } from "../engine/easing";
import { Btn, Check, ColorField, IconBtn, NumField, Row, Select, Slider, cx } from "./common";
import { SymbolThumb, symbolLength } from "./thumbs";
import { pickFile } from "../commands";

const Hint = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded bg-ink-850 p-2 text-[10px] leading-relaxed text-ink-400">{children}</p>
);
const Head = ({ children }: { children: React.ReactNode }) => (
  <div className="border-b border-ink-700 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">{children}</div>
);

// ------------------------------------------------------------------ motion editor
const TRACK_COLORS = ["#6d7cff", "#4ade80", "#fbbf24", "#f472b6", "#22d3ee", "#f87171", "#a78bfa", "#34d399"];
const GRAPH_H = 190;
const GRAPH_PAD = 12;

interface GraphDrag {
  kind: "key" | "in" | "out";
  frame: number; // current frame of the key being edited
}

/**
 * Interactive property-curve editor: every numeric property track is drawn,
 * the active one can be edited — drag a key to re-time or re-value it, drag a
 * tangent handle to shape the curve, and pick a bezier easing per segment.
 */
function GraphEditor({ tracks, prop }: { tracks: P.PropTrackView[]; prop: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const [selKey, setSelKey] = useState<number | null>(null);
  const drag = useRef<GraphDrag | null>(null);
  const active = tracks.find((t) => t.prop === prop) ?? tracks.find((t) => t.keys.length) ?? null;
  const keys = active?.keys ?? [];
  const len = Math.max(1, timelineLength(doc.layers));

  useEffect(() => {
    if (selKey !== null && !keys.some((k) => k.frame === selKey)) setSelKey(null);
  }, [keys, selKey]);

  const rangeOf = (list: { value: number | string }[]): [number, number] => {
    const vals = list.filter((k) => typeof k.value === "number").map((k) => Number(k.value));
    if (!vals.length) return [0, 1];
    let mn = Math.min(...vals);
    let mx = Math.max(...vals);
    if (mx - mn < 1e-6) {
      mn -= 1;
      mx += 1;
    }
    const padV = (mx - mn) * 0.18;
    return [mn - padV, mx + padV];
  };

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = 2;
    const w = c.clientWidth || 260;
    const h = GRAPH_H;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#141419";
    ctx.fillRect(0, 0, w, h);
    const xOf = (f: number) => GRAPH_PAD + (f / len) * (w - GRAPH_PAD * 2);
    ctx.strokeStyle = "#24242e";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = GRAPH_PAD + ((h - GRAPH_PAD * 2) * i) / 4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    const withKeys = tracks.filter((t) => t.keys.some((k) => typeof k.value === "number"));
    if (!withKeys.length) {
      ctx.fillStyle = "#5a5a68";
      ctx.font = "10px system-ui";
      ctx.fillText("No property keys yet — click a ◇ to key a property.", 8, h / 2);
      return;
    }
    withKeys.forEach((t, ti) => {
      const isActive = active?.prop === t.prop;
      const [mn, mx] = isActive ? rangeOf(keys) : rangeOf(t.keys);
      const yOf = (v: number) => h - GRAPH_PAD - ((v - mn) / (mx - mn || 1)) * (h - GRAPH_PAD * 2);
      const color = TRACK_COLORS[(isActive ? Math.max(0, tracks.findIndex((x) => x.prop === t.prop)) : ti) % TRACK_COLORS.length];
      const sorted = [...t.keys].sort((a, b) => a.frame - b.frame);
      const f0 = sorted[0].frame;
      const f1 = sorted[sorted.length - 1].frame;
      const step = Math.max(0.25, (f1 - f0) / 120);
      ctx.strokeStyle = color;
      ctx.globalAlpha = isActive ? 1 : 0.35;
      ctx.lineWidth = isActive ? 2 : 1.2;
      ctx.beginPath();
      for (let f = f0; f <= f1; f += step) {
        const v = samplePropTrack(sorted, f);
        if (typeof v !== "number") continue;
        const x = xOf(f);
        const y = yOf(v);
        if (f === f0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = isActive ? 1 : 0.5;
      for (const k of sorted) {
        if (typeof k.value !== "number") continue;
        const x = xOf(k.frame);
        const y = yOf(k.value);
        ctx.fillStyle = isActive && k.frame === selKey ? "#ffffff" : color;
        ctx.fillRect(x - (isActive ? 3.5 : 2.5), y - (isActive ? 3.5 : 2.5), isActive ? 7 : 5, isActive ? 7 : 5);
      }
      ctx.globalAlpha = 1;
      // tangent handles for the selected key of the active track
      if (isActive && selKey !== null) {
        const idx = sorted.findIndex((k) => k.frame === selKey);
        if (idx >= 0) {
          const k = sorted[idx];
          const prev = sorted[idx - 1];
          const next = sorted[idx + 1];
          const v0 = Number(k.value);
          const secantPrev = prev ? (v0 - Number(prev.value)) / Math.max(1, k.frame - prev.frame) : 0;
          const secantNext = next ? (Number(next.value) - v0) / Math.max(1, k.frame - next.frame) : 0;
          const dtPrev = Math.max(1, (k.frame - (prev?.frame ?? k.frame - 8)) * 0.4);
          const dtNext = Math.max(1, ((next?.frame ?? k.frame + 8) - k.frame) * 0.4);
          const inSlope = k.inTan ?? secantPrev;
          const outSlope = k.outTan ?? secantNext;
          const kx = xOf(k.frame);
          const ky = yOf(v0);
          const hx1 = xOf(k.frame - dtPrev);
          const hy1 = yOf(v0 - inSlope * dtPrev);
          const hx2 = xOf(k.frame + dtNext);
          const hy2 = yOf(v0 + outSlope * dtNext);
          ctx.strokeStyle = "#8b8b9c";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(hx1, hy1);
          ctx.lineTo(kx, ky);
          ctx.lineTo(hx2, hy2);
          ctx.stroke();
          ctx.fillStyle = "#cdd0de";
          ctx.beginPath();
          ctx.arc(hx1, hy1, 3, 0, Math.PI * 2);
          ctx.arc(hx2, hy2, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    const px = xOf(frame);
    ctx.strokeStyle = "#ffffff66";
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
    ctx.fillStyle = "#8b8b9c";
    ctx.font = "9px system-ui";
    ctx.fillText(active ? active.prop : "", 4, 10);
    ctx.fillText("frame " + (frame + 1), Math.max(4, w - 52), 10);
  }, [tracks, doc, frame, active, keys, len, selKey]);

  /** Canvas-relative pointer position in CSS pixels. */
  const local = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const scale = (w: number) => {
    const [mn, mx] = rangeOf(keys);
    const xOf = (f: number) => GRAPH_PAD + (f / len) * (w - GRAPH_PAD * 2);
    const yOf = (v: number) => GRAPH_H - GRAPH_PAD - ((v - mn) / (mx - mn || 1)) * (GRAPH_H - GRAPH_PAD * 2);
    const invX = (px: number) => ((px - GRAPH_PAD) / Math.max(1, w - GRAPH_PAD * 2)) * len;
    const invY = (py: number) => mn + ((GRAPH_H - GRAPH_PAD - py) / Math.max(1, GRAPH_H - GRAPH_PAD * 2)) * (mx - mn);
    return { xOf, yOf, invX, invY };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = getState();
    const w = e.currentTarget.clientWidth || 260;
    const [px, py] = local(e);
    const { xOf, yOf, invX, invY } = scale(w);
    if (!active) return;
    const sorted = [...active.keys].sort((a, b) => a.frame - b.frame);
    const near = (x: number, y: number) => Math.hypot(x - px, y - py) < 7;
    // tangent handles first (they sit outside the key)
    if (selKey !== null) {
      const idx = sorted.findIndex((k) => k.frame === selKey);
      if (idx >= 0) {
        const k = sorted[idx];
        const prev = sorted[idx - 1];
        const next = sorted[idx + 1];
        const v0 = Number(k.value);
        const secantPrev = prev ? (v0 - Number(prev.value)) / Math.max(1, k.frame - prev.frame) : 0;
        const secantNext = next ? (Number(next.value) - v0) / Math.max(1, k.frame - next.frame) : 0;
        const dtPrev = Math.max(1, (k.frame - (prev?.frame ?? k.frame - 8)) * 0.4);
        const dtNext = Math.max(1, ((next?.frame ?? k.frame + 8) - k.frame) * 0.4);
        const inSlope = k.inTan ?? secantPrev;
        const outSlope = k.outTan ?? secantNext;
        if (near(xOf(k.frame - dtPrev), yOf(v0 - inSlope * dtPrev))) {
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          drag.current = { kind: "in", frame: k.frame };
          return;
        }
        if (near(xOf(k.frame + dtNext), yOf(v0 + outSlope * dtNext))) {
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          drag.current = { kind: "out", frame: k.frame };
          return;
        }
      }
    }
    // keys
    for (const k of sorted) {
      if (typeof k.value !== "number") continue;
      if (near(xOf(k.frame), yOf(k.value))) {
        setSelKey(k.frame);
        e.currentTarget.setPointerCapture(e.pointerId);
        beginGesture();
        drag.current = { kind: "key", frame: k.frame };
        return;
      }
    }
    // empty space: scrub
    A.setFrame(Math.max(0, Math.min(len - 1, Math.round(invX(px)))));
    void s;
    void invY;
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || !active) return;
    const w = e.currentTarget.clientWidth || 260;
    const [px, py] = local(e);
    const { invX, invY } = scale(w);
    const nf = Math.round(invX(px));
    const nv = invY(py);
    if (d.kind === "key") {
      P.movePropKey(active.prop, d.frame, { frame: nf, value: Math.round(nv * 1000) / 1000 });
      if (nf !== d.frame) {
        d.frame = nf;
        setSelKey(nf);
      }
    } else {
      const k = active.keys.find((it) => it.frame === d.frame);
      if (!k || typeof k.value !== "number") return;
      const df = invX(px) - k.frame;
      if (Math.abs(df) < 0.25) return;
      const slope = (nv - Number(k.value)) / df;
      P.setPropTangent(active.prop, d.frame, d.kind, Math.round(slope * 1000) / 1000);
    }
  };

  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    endGesture("Graph Edit");
  };

  const selKeyObj = selKey !== null ? keys.find((k) => k.frame === selKey) ?? null : null;

  return (
    <div className="space-y-1">
      <canvas
        ref={ref}
        className="h-[190px] w-full cursor-crosshair rounded border border-ink-700 touch-none"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => {
          if (selKey !== null && active) {
            P.deletePropKey(active.prop, selKey);
            setSelKey(null);
          }
        }}
        title="Drag a key to re-time/re-value · drag the round tangent handles to shape the curve · click empty space to scrub"
      />
      <div className="flex flex-wrap items-center gap-1 text-[10px] text-ink-400">
        <span className="truncate">{active ? active.prop : "—"}</span>
        <Btn variant="ghost" disabled={!active} onClick={() => active && P.linearizePropTrack(active.prop)}>Linear</Btn>
        <Btn variant="ghost" disabled={!active} onClick={() => active && P.smoothPropTrack(active.prop)}>Smooth</Btn>
        <Select
          className="h-5 max-w-[104px] text-[10px]"
          value=""
          onChange={(v) => {
            const preset = EASE_PRESETS.find((p) => p.name === v);
            if (active && selKey !== null && preset) {
              P.setPropSegmentEase(active.prop, selKey, preset.bez ? [preset.bez[0], preset.bez[1], preset.bez[2], preset.bez[3]] : null);
            }
          }}
          options={[{ v: "", l: selKey === null ? "Ease…" : "Segment ease…" }, ...EASE_PRESETS.map((p) => ({ v: p.name, l: p.name }))]}
        />
        {selKeyObj && <span className="text-ink-500">key @{selKey! + 1}</span>}
      </div>
    </div>
  );
}

export function MotionPanel() {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const selIds = useStore((s) => s.selIds);
  const activeLayerId = useStore((s) => s.activeLayerId);
  const tracks = useMemo(() => P.propTracks(), [doc, frame, selIds, activeLayerId]);
  const [activeProp, setActiveProp] = useState("x");
  const trackedProp = tracks.some((t) => t.prop === activeProp) ? activeProp : (tracks.find((t) => t.keys.length)?.prop ?? tracks[0]?.prop ?? "x");
  const obj = selectedObjs()[0] ?? null;
  const layer = doc.layers.find((l) => l.id === activeLayerId) ?? doc.layers[0];
  const kf = layer?.keys.find((k) => frame >= k.start && frame < k.start + k.len) ?? null;
  const hints = kf?.tween?.hints ?? [];
  const [presetName, setPresetName] = useState("");
  const presets = doc.presets ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Motion Editor</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {!obj ? <Hint>Select an object to see its property tracks. Property keyframes let you animate one property without keying the whole object.</Hint> : (
          <>
            <div className="flex items-center justify-between text-[10px] text-ink-400">
              <span className="truncate">{obj.kind} · {obj.name || obj.id.slice(0, 6)}</span>
              <span>frame {frame + 1}</span>
            </div>
            <GraphEditor tracks={tracks} prop={trackedProp} />
            <div className="rounded border border-ink-700">
              <div className="grid grid-cols-[1fr_58px_44px] gap-1 border-b border-ink-700 px-1.5 py-1 text-[9px] uppercase text-ink-500">
                <span>Property</span><span>Value</span><span className="text-center">Keys</span>
              </div>
              <div className="max-h-44 overflow-auto">
                {tracks.map((t) => (
                  <div
                    key={t.prop}
                    onPointerDown={() => setActiveProp(t.prop)}
                    className={cx(
                      "grid cursor-pointer grid-cols-[1fr_58px_44px] items-center gap-1 px-1.5 py-0.5 odd:bg-ink-850/60",
                      t.prop === trackedProp ? "outline outline-1 -outline-offset-1 outline-accent/60" : "hover:bg-ink-700/40",
                    )}
                  >
                    <span className="flex items-center gap-1 truncate">
                      <button
                        title={t.keys.some((k) => k.frame === frame) ? "Remove key at this frame" : "Add property keyframe"}
                        onClick={() => (t.keys.some((k) => k.frame === frame) ? P.deletePropKey(t.prop) : P.setPropKey(t.prop))}
                        className={cx("text-[10px] leading-none", t.keys.some((k) => k.frame === frame) ? "text-accent" : "text-ink-500 hover:text-ink-200")}
                      >
                        {t.keys.some((k) => k.frame === frame) ? "◆" : "◇"}
                      </button>
                      {t.prop}
                      {t.keys.length > 0 && <span className="text-[9px] text-ink-500">({t.keys.length})</span>}
                    </span>
                    <span className="truncate text-right text-[10px] text-ink-300">{typeof t.value === "number" ? Math.round(t.value * 100) / 100 : "—"}</span>
                    <span className="flex justify-end">
                      <button
                        title="Clear all keys for this property"
                        disabled={!t.keys.length}
                        onClick={() => P.clearPropKeys(t.prop)}
                        className="text-[10px] text-ink-500 hover:text-red-300 disabled:opacity-30"
                      >
                        <Trash2 size={10} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="space-y-1.5 rounded border border-ink-700 p-2">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase text-ink-400">
            <span>Tween</span>
            <span className="text-ink-500">{kf?.tween ? kf.tween.kind : "none"}</span>
          </div>
          <Row>
            <Btn active={kf?.tween?.kind === "motion"} onClick={A.addTween.bind(null, "motion")}>Motion</Btn>
            <Btn active={kf?.tween?.kind === "classic"} onClick={P.addClassicTween}>Classic</Btn>
            <Btn active={kf?.tween?.kind === "shape"} onClick={A.addTween.bind(null, "shape")}>Shape</Btn>
            <Btn variant="danger" disabled={!kf?.tween} onClick={P.removeTweenHere}>Remove</Btn>
          </Row>
          {kf?.tween && (
            <>
              <Row><span className="w-10 text-[10px] text-ink-400">Ease</span><Slider value={kf.tween.ease} min={-100} max={100} onChange={(v) => P.setTweenOptions({ ease: v })} /></Row>
              <Row>
                <span className="w-10 text-[10px] text-ink-400">Rotate</span>
                <Select
                  value={kf.tween.rotate}
                  onChange={(v) => P.setTweenOptions({ rotate: v })}
                  options={[{ v: "none", l: "None" }, { v: "cw", l: "Clockwise" }, { v: "ccw", l: "Counter-clockwise" }]}
                />
                <NumField label="Turns" value={kf.tween.turns} min={0} max={20} onChange={(v) => P.setTweenOptions({ turns: v })} className="w-24" />
              </Row>
              <Check checked={kf.tween.orient} onChange={(v) => P.setTweenOptions({ orient: v })} label="Orient to path" />
            </>
          )}
        </div>

        {kf?.tween?.kind === "shape" && (
          <div className="space-y-1.5 rounded border border-ink-700 p-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase text-ink-400">
              <span>Shape hints</span>
              <span className="text-ink-500">{hints.length} pair{hints.length === 1 ? "" : "s"}</span>
            </div>
            <Hint>
              Hints pair nodes of the start outline with nodes of the end outline, so the morph does not twist.
              Node indices start at 1 in the order they were drawn.
            </Hint>
            {hints.map(([a, b], i) => (
              <Row key={i}>
                <NumField label={`H${i + 1}`} suffix="from" value={a + 1} min={1} decimals={0} className="w-24" onChange={(v) => P.setShapeHint(i, v - 1, b)} />
                <NumField label="→" suffix="to" value={b + 1} min={1} decimals={0} className="w-24" onChange={(v) => P.setShapeHint(i, a, v - 1)} />
                <IconBtn title="Remove hint" onClick={() => P.removeShapeHint(i)}><Trash2 size={11} /></IconBtn>
              </Row>
            ))}
            <Row>
              <Btn onClick={() => P.autoShapeHints(4)}>Auto 4 hints</Btn>
              <Btn onClick={() => P.autoShapeHints(8)}>Auto 8</Btn>
              <Btn variant="ghost" disabled={!hints.length} onClick={P.clearShapeHints}>Clear</Btn>
            </Row>
            <Row>
              <span className="text-[10px] text-ink-500">Add pair</span>
              <Btn variant="ghost" onClick={() => P.addShapeHint(0, 0)}>+</Btn>
            </Row>
          </div>
        )}

        <div className="space-y-1.5 rounded border border-ink-700 p-2">
          <div className="text-[10px] font-semibold uppercase text-ink-400">Motion presets</div>
          <div className="max-h-32 space-y-0.5 overflow-auto">
            {presets.length === 0 && <Hint>No presets yet. Build a tween, then save it here. Presets store the tween easing plus property-key layout.</Hint>}
            {presets.map((p) => (
              <div key={p.id} className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-ink-700">
                <button className="min-w-0 flex-1 truncate text-left text-[11px]" title={`Apply ${p.name}`} onClick={() => P.applyMotionPreset(p.id)}>
                  {p.name} <span className="text-[9px] text-ink-500">{p.category}</span>
                </button>
                <IconBtn title="Delete preset" onClick={() => P.deleteMotionPreset(p.id)}><Trash2 size={11} /></IconBtn>
              </div>
            ))}
          </div>
          <Row>
            <input
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Preset name"
              className="h-6 min-w-0 flex-1 rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] outline-none focus:border-accent"
            />
            <Btn onClick={() => { P.saveMotionPreset(presetName, "Custom"); setPresetName(""); }}>Save</Btn>
          </Row>
          <Row>
            <Btn variant="ghost" onClick={P.exportMotionPresets}>Export presets</Btn>
            <Btn variant="ghost" onClick={() => pickFile(".json", (f) => void P.importMotionPresets(f))}>Import presets</Btn>
          </Row>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ rigging
export function RigPanel() {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const boneId = useStore((s) => s.boneId);
  const show = useStore((s) => s.show);
  const selIds = useStore((s) => s.selIds);
  const bones = doc.rig?.bones ?? [];
  const joints = useMemo(() => (bones.length ? solveFK(bonesAtFrame(doc.rig, frame)) : []), [doc.rig, bones.length, frame]);
  const sel = bones.find((b) => b.id === boneId) ?? null;
  const joint = joints.find((j) => j.bone.id === boneId) ?? null;
  const [ikX, setIkX] = useState(0);
  const [ikY, setIkY] = useState(0);
  const [poseName, setPoseName] = useState("");
  const bound = P.boundBoneList();
  const weightPaint = useStore((s) => s.weightPaint);
  const weightBrush = useStore((s) => s.weightBrush);
  const skin = useMemo(() => P.skinSummary(), [doc, selIds]);

  const setBone = (patch: Partial<Bone>) => sel && P.updateBone(sel.id, patch);

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Skeleton · IK</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        <Row>
          <Btn variant="primary" onClick={P.addRootBone}><Plus size={11} /> Bone</Btn>
          <Btn disabled={!sel} onClick={() => sel && P.addChildBone(sel.id)}><ListTree size={11} /> Child</Btn>
          <Btn variant="danger" disabled={!sel} onClick={() => sel && P.deleteBone(sel.id)}><Trash2 size={11} /></Btn>
        </Row>
        <Row>
          <Check checked={show.bones} onChange={(v) => set({ show: { ...getState().show, bones: v } })} label="Show skeleton" />
          <Check checked={show.camera} onChange={(v) => set({ show: { ...getState().show, camera: v } })} label="Camera frame" />
        </Row>
        <div className="max-h-36 overflow-auto rounded border border-ink-700">
          {bones.length === 0 && <Hint>No bones yet. Select artwork and press “Bone” to add a root bone, then bind the selection.</Hint>}
          {bones.map((b, i) => (
            <button
              key={b.id}
              onClick={() => set({ boneId: b.id })}
              className={cx("flex w-full items-center gap-1.5 px-1.5 py-1 text-left", b.id === boneId ? "bg-accent/20 text-white" : "hover:bg-ink-700")}
            >
              <BoneIcon size={11} className={b.id === boneId ? "text-accent" : "text-ink-500"} />
              <span className="min-w-0 flex-1 truncate">{b.name}</span>
              {b.parentId && <span className="text-[9px] text-ink-500">child</span>}
              <span className="text-[9px] text-ink-500">{bound[i]?.bound ?? 0}</span>
            </button>
          ))}
        </div>
        {sel && (
          <div className="space-y-1.5 rounded border border-ink-700 p-2">
            <div className="text-[10px] font-semibold uppercase text-ink-400">Bone properties</div>
            <Row>
              <NumField label="x" value={sel.x} onChange={(v) => setBone({ x: v })} />
              <NumField label="y" value={sel.y} onChange={(v) => setBone({ y: v })} />
            </Row>
            <Row>
              <NumField label="len" value={sel.length} min={4} onChange={(v) => setBone({ length: v })} />
              <NumField label="rot" value={sel.angle} onChange={(v) => setBone({ angle: v })} suffix="°" />
            </Row>
            <Row>
              <NumField label="min" value={sel.minAngle} onChange={(v) => setBone({ minAngle: v })} suffix="°" />
              <NumField label="max" value={sel.maxAngle} onChange={(v) => setBone({ maxAngle: v })} suffix="°" />
            </Row>
            <Row>
              <Btn onClick={() => P.bindSelectionToBone(sel.id)} disabled={!selIds.length}>Bind selection</Btn>
              <Btn variant="ghost" onClick={P.unbindSelection} disabled={!selIds.length}>Unbind</Btn>
            </Row>
            <div className="border-t border-ink-700 pt-1.5 text-[10px] font-semibold uppercase text-ink-400">Inverse kinematics</div>
            <Row>
              <NumField label="tx" value={ikX || Math.round(joint?.endX ?? 0)} onChange={setIkX} />
              <NumField label="ty" value={ikY || Math.round(joint?.endY ?? 0)} onChange={setIkY} />
              <Btn
                onClick={() => P.solveIK(ikX || Math.round(joint?.endX ?? 0), ikY || Math.round(joint?.endY ?? 0))}
                disabled={!joint}
              >
                Solve
              </Btn>
            </Row>
            <p className="text-[9px] leading-relaxed text-ink-500">
              CCD solver moves the selected bone chain toward the target, honouring each bone’s min/max rotation limits.
            </p>
          </div>
        )}
        <div className="space-y-1.5 rounded border border-ink-700 p-2">
          <div className="text-[10px] font-semibold uppercase text-ink-400">Soft skin (weights)</div>
          <Row>
            <Btn onClick={() => P.bindSoftSkin()}>Bind path</Btn>
            <Btn variant="ghost" onClick={() => P.smoothSoftSkin(2)}>Smooth</Btn>
            <Btn variant="danger" onClick={P.unbindSoftSkin}>Unbind</Btn>
          </Row>
          <Row>
            <Btn active={weightPaint} onClick={P.toggleWeightPaint}>Paint weights</Btn>
            <NumField
              label="Brush"
              value={weightBrush}
              min={0}
              max={100}
              decimals={0}
              onChange={(v) => set({ weightBrush: Math.max(0, Math.min(1, v / 100)) })}
            />
          </Row>
          {skin && (
            <div className="rounded bg-ink-850 p-2 text-[10px] leading-relaxed text-ink-400">
              {skin.painted}/{skin.nodes} nodes weighted · bones: {skin.bones.join(", ")}
            </div>
          )}
          <p className="text-[9px] leading-relaxed text-ink-500">
            Distance-based envelope weights are assigned on bind. Turn on <b>Paint weights</b> and drag over the green node
            dots to push influence toward the selected bone; the rest of the blend is renormalised automatically.
          </p>
        </div>
        <div className="space-y-1.5 rounded border border-ink-700 p-2">
          <div className="text-[10px] font-semibold uppercase text-ink-400">Poses</div>
          <Row>
            <input
              value={poseName}
              onChange={(e) => setPoseName(e.target.value)}
              placeholder="Pose name"
              className="h-6 min-w-0 flex-1 rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] outline-none focus:border-accent"
            />
            <Btn onClick={() => { P.poseRig(poseName); setPoseName(""); }} disabled={!bones.length}>Key pose</Btn>
          </Row>
          <div className="max-h-28 space-y-0.5 overflow-auto">
            {P.rigPoses().map((p) => (
              <div key={p.id} className="flex items-center gap-1 rounded px-1 hover:bg-ink-700">
                <button className="min-w-0 flex-1 truncate text-left" onClick={() => P.applyPose(p.id)}>{p.name}</button>
                <span className="text-[9px] text-ink-500">f{p.frame + 1}</span>
                <IconBtn title="Delete pose" onClick={() => P.deletePose(p.id)}><Trash2 size={11} /></IconBtn>
              </div>
            ))}
          </div>
          <p className="text-[9px] leading-relaxed text-ink-500">
            Poses are keyed at the playhead and interpolated between, so bound artwork animates without touching its own keyframes.
          </p>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ camera
export function CameraPanel() {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const show = useStore((s) => s.show);
  const cam = P.cameraState();
  const layer = cameraLayer(doc);
  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Camera</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        <Row>
          <Btn variant="primary" onClick={() => P.ensureCameraLayer()} disabled={!!layer}><Video size={11} /> Camera layer</Btn>
          <Btn variant="danger" disabled={!layer} onClick={P.deleteCameraLayer}><Trash2 size={11} /></Btn>
        </Row>
        <Check checked={show.camera} onChange={(v) => set({ show: { ...getState().show, camera: v } })} label="Show camera frame on stage" />
        <div className="space-y-1.5 rounded border border-ink-700 p-2">
          <Row>
            <NumField label="x" value={Math.round(cam.x)} onChange={(v) => P.setCamera({ x: v })} />
            <NumField label="y" value={Math.round(cam.y)} onChange={(v) => P.setCamera({ y: v })} />
          </Row>
          <Row>
            <NumField label="zoom" value={cam.zoom} step={0.05} min={0.1} max={8} onChange={(v) => P.setCamera({ zoom: v })} />
            <NumField label="rot" value={cam.rot} onChange={(v) => P.setCamera({ rot: v })} suffix="°" />
          </Row>
          <Row>
            <Btn onClick={() => P.setCamera({}, true)} disabled={!layer && false}><Spline size={11} /> Key camera</Btn>
            <Btn variant="ghost" onClick={P.clearCameraKeys} disabled={!layer}>Clear keys</Btn>
            <Btn variant="ghost" onClick={() => { const d = getState().doc; P.setCamera({ x: d.w / 2, y: d.h / 2, zoom: 1, rot: 0 }); }}>Reset</Btn>
          </Row>
          <p className="text-[9px] leading-relaxed text-ink-500">
            {cameraAnimated(doc)
              ? "Camera keyframes are animating this scene. Preview in Test Movie or export with a camera pass."
              : "Camera values set a static framing; “Key camera” writes camX/camY/camZoom/camRot property keyframes at the playhead."}
          </p>
          <p className="text-[9px] leading-relaxed text-ink-500">Frame {frame + 1} · canvas {doc.w}×{doc.h}</p>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ frame picker
export function FramePickerPanel() {
  const doc = useStore((s) => s.doc);
  const selIds = useStore((s) => s.selIds);
  const symbols = Object.values(doc.symbols);
  const selected = selectedObjs().find((o) => o.kind === "symbol");
  const [symbolId, setSymbolId] = useState<string>(selected && selected.kind === "symbol" ? selected.symbolId : symbols[0]?.id ?? "");
  const active = doc.symbols[symbolId];
  const len = active ? symbolLength(doc, active.id) : 0;
  const [size, setSize] = useState(56);
  const frames = Array.from({ length: Math.min(len, 120) }, (_, i) => i);

  useEffect(() => {
    if (selected && selected.kind === "symbol" && selected.symbolId !== symbolId) setSymbolId(selected.symbolId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Frame Picker</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {!symbols.length ? <Hint>Create a symbol first — the Frame Picker shows its frames so you can place a specific pose or mouth shape.</Hint> : (
          <>
            <Row>
              <Select value={symbolId} onChange={setSymbolId} options={symbols.map((s) => ({ v: s.id, l: s.name }))} className="min-w-0 flex-1" />
              <NumField label="size" value={size} min={28} max={120} decimals={0} onChange={setSize} className="w-20" />
            </Row>
            <div className="flex flex-wrap gap-1">
              {frames.map((f) => (
                <button
                  key={f}
                  title={`Frame ${f + 1}`}
                  onClick={() => P.setInstanceFrame(symbolId, f)}
                  disabled={!selected}
                  className="rounded border border-ink-700 bg-ink-900 p-0.5 hover:border-accent disabled:opacity-40"
                >
                  <SymbolThumb doc={doc} symbolId={symbolId} frame={f} w={size} h={size} />
                  <span className="block text-center text-[9px] text-ink-500">{f + 1}</span>
                </button>
              ))}
            </div>
            <p className="text-[9px] leading-relaxed text-ink-500">
              Clicking a frame sets the selected graphic instance’s “first frame”. {selected ? `Instance selected on frame ${getState().frame + 1}.` : "Select a symbol instance on stage to apply a frame."}
              {!selIds.length && " Nothing is selected."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ filters
export function FiltersPanel() {
  const frame = useStore((s) => s.frame);
  const selIds = useStore((s) => s.selIds);
  const obj = selectedObjs()[0];
  const filters = obj?.filters ?? [];
  const [kind, setKind] = useState<FilterDef["kind"]>("blur");
  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Filters & Blend</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {!obj ? <Hint>Select an object to add a filter stack or blend mode.</Hint> : (
          <>
            <Row>
              <Select value={kind} onChange={setKind} options={P.FILTER_KINDS.map((f) => ({ v: f.kind, l: f.label }))} className="min-w-0 flex-1" />
              <IconBtn title="Add filter" onClick={() => P.addFilter(kind)}><Plus size={12} /></IconBtn>
            </Row>
            <div className="space-y-1">
              {filters.length === 0 && <Hint>No filters. Filters apply in order, top to bottom, and are honoured by canvas preview, PNG/JPG/GIF/WebM export and the vector HTML5 runtime.</Hint>}
              {filters.map((f, i) => (
                <div key={i} className="space-y-1 rounded border border-ink-700 p-1.5">
                  <Row className="justify-between">
                    <Check checked={f.on} onChange={(v) => P.updateFilter(i, { on: v })} label={P.FILTER_KINDS.find((k) => k.kind === f.kind)?.label ?? f.kind} />
                    <span className="flex gap-0.5">
                      <IconBtn title="Move up" onClick={() => P.moveFilter(i, -1)}>↑</IconBtn>
                      <IconBtn title="Move down" onClick={() => P.moveFilter(i, 1)}>↓</IconBtn>
                      <IconBtn title="Remove" onClick={() => P.removeFilter(i)}><Trash2 size={11} /></IconBtn>
                    </span>
                  </Row>
                  <Row>
                    <NumField label="amt" value={f.amount} step={0.5} onChange={(v) => P.updateFilter(i, { amount: v })} />
                    {(f.kind === "inner-glow" || f.kind === "inner-shadow") && (
                      <ColorField value={f.color} onChange={(c) => P.updateFilter(i, { color: c })} />
                    )}
                  </Row>
                </div>
              ))}
            </div>
            <div className="space-y-1 rounded border border-ink-700 p-2">
              <div className="text-[10px] font-semibold uppercase text-ink-400">Blend mode</div>
              <Select
                value={obj.blend ?? "normal"}
                onChange={(v) => A.updateSelected("Blend Mode", (o) => { o.blend = v; })}
                options={BLEND_MODES.map((m) => ({ v: m, l: m }))}
              />
              <Row>
                <NumField
                  label="alpha"
                  value={obj.alpha}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(v) => A.updateSelected("Opacity", (o) => { o.alpha = v; })}
                />
              </Row>
              <p className="text-[9px] leading-relaxed text-ink-500">
                Legacy effects (blur, shadow, glow, brightness, tint) stay available in Properties. “subtract” maps to canvas
                difference because Canvas 2D has no true subtract composite.
              </p>
            </div>
            <p className="text-[9px] text-ink-500">Frame {frame + 1} · {selIds.length} object(s) selected</p>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ scripts
export function ScriptPanel() {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const [code, setCode] = useState(P.frameScript());
  const [objCode, setObjCode] = useState(P.objectScript());
  const [docName, setDocName] = useState("");
  const [docCode, setDocCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const scripts = Object.entries(doc.scripts ?? {});

  useEffect(() => {
    setCode(P.frameScript());
    setObjCode(P.objectScript());
  }, [frame, doc]);

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Scripts</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] uppercase text-ink-400">
            <span>Frame script · frame {frame + 1}</span>
            <span>{err ? <span className="text-red-300">{err}</span> : "balanced"}</span>
          </div>
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onBlur={() => { P.setFrameScript(code); setErr(P.checkScript(code)); }}
            spellCheck={false}
            placeholder={'// runs when the playhead enters this frame\nplay();\n// stop(); gotoFrame(10); gotoLabel("loop");'}
            className="h-28 w-full resize-y rounded border border-ink-700 bg-ink-950 p-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-accent"
          />
          <Row>
            <Btn onClick={() => { P.setFrameScript(code); toast("Frame script saved."); }}>Save</Btn>
            <Btn variant="ghost" onClick={() => setErr(P.checkScript(code))}>Check syntax</Btn>
            <Btn variant="ghost" onClick={P.runFrameScript}>Run</Btn>
            <Btn variant="danger" onClick={() => { setCode(""); P.setFrameScript(""); }}>Clear</Btn>
          </Row>
        </div>
        <div className="space-y-1">
          <div className="text-[10px] uppercase text-ink-400">Object script</div>
          <textarea
            value={objCode}
            onChange={(e) => setObjCode(e.target.value)}
            onBlur={() => P.setObjectScript(objCode)}
            spellCheck={false}
            placeholder="// attached to the selected object"
            className="h-16 w-full resize-y rounded border border-ink-700 bg-ink-950 p-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-accent"
          />
        </div>
        <div className="space-y-1">
          <div className="text-[10px] uppercase text-ink-400">Document scripts</div>
          <div className="max-h-24 space-y-0.5 overflow-auto">
            {scripts.length === 0 && <Hint>No document scripts. Named scripts are stored in the project and shipped with published output as source.</Hint>}
            {scripts.map(([name]) => (
              <div key={name} className="flex items-center gap-1 rounded px-1 hover:bg-ink-700">
                <button className="min-w-0 flex-1 truncate text-left" onClick={() => { setDocName(name); setDocCode(doc.scripts?.[name] ?? ""); }}>{name}</button>
                <IconBtn title="Delete" onClick={() => P.deleteDocScript(name)}><Trash2 size={11} /></IconBtn>
              </div>
            ))}
          </div>
          <Row>
            <input
              value={docName}
              onChange={(e) => setDocName(e.target.value)}
              placeholder="script name"
              className="h-6 w-24 rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] outline-none focus:border-accent"
            />
            <Btn onClick={() => { if (!docName.trim()) return; P.setDocScript(docName.trim(), docCode); toast("Document script saved."); }}>Save</Btn>
          </Row>
          <textarea
            value={docCode}
            onChange={(e) => setDocCode(e.target.value)}
            spellCheck={false}
            placeholder="// reusable functions"
            className="h-16 w-full resize-y rounded border border-ink-700 bg-ink-950 p-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-accent"
          />
        </div>
        <Hint>
          Scripts run through an isolated runner with a frozen API (play, stop, gotoFrame, gotoLabel, setVar, getVar, log).
          It is a scoped <code>Function</code> boundary, not a browser sandbox — only run code you trust.
        </Hint>
        <AutomationPanel />
      </div>
    </div>
  );
}

/** JSFL-style editor automation: run a script against the documented `ani` API. */
function AutomationPanel() {
  const [code, setCode] = useState(AUTOMATION_SAMPLE);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1 rounded-lg border border-ink-700 bg-ink-850 p-2">
      <div className="flex items-center gap-2">
        <span className="text-[10px] uppercase tracking-wide text-ink-400">Automation (ani API)</span>
        <button className="ml-auto rounded bg-ink-700 px-1.5 py-0.5 text-[10px] hover:bg-ink-600" onClick={() => setCode(AUTOMATION_SAMPLE)}>
          Sample
        </button>
        <button
          className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white hover:brightness-110"
          onClick={() => {
            const res = runAutomation(code);
            setLog(res.log);
            setError(res.error ?? null);
            toast(res.ok ? `Automation ran (${res.log.length} log lines)` : `Automation failed: ${res.error}`);
          }}
        >
          Run
        </button>
      </div>
      <textarea
        value={code}
        onChange={(e) => setCode(e.target.value)}
        spellCheck={false}
        className="h-28 w-full resize-y rounded border border-ink-700 bg-ink-950 p-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-accent"
      />
      <div className="max-h-24 overflow-auto rounded bg-ink-950 p-1 font-mono text-[10px] text-ink-300">
        {error && <div className="text-red-300">{error}</div>}
        {log.length === 0 && !error && <span className="text-ink-500">No output yet. ani.list() returns every command id.</span>}
        {log.map((l, i) => (
          <div key={i}>{l}</div>
        ))}
      </div>
      <p className="text-[10px] leading-relaxed text-ink-500">
        JSFL-style counterpart, not `.jsfl` compatibility: <code>ani.run(id)</code>, <code>ani.list()</code>,{" "}
        <code>ani.frame(n)</code>, <code>ani.select(ids)</code>, <code>ani.objects()</code>, <code>ani.doc()</code>,{" "}
        <code>ani.tool(name)</code>, <code>ani.log()</code>, <code>ani.alert()</code>. Runs in the page context.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ accessibility
export function A11yPanel() {
  const doc = useStore((s) => s.doc);
  const obj = selectedObjs()[0];
  const a11y = obj?.a11y ?? { label: "", description: "", hidden: false, tabIndex: 0 };
  const setA = (patch: Partial<typeof a11y>) => P.setA11y(patch);
  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Accessibility</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {!obj ? <Hint>Select an object to describe it for assistive technology.</Hint> : (
          <>
            <label className="block space-y-1">
              <span className="text-[10px] uppercase text-ink-400">Accessible name</span>
              <input
                value={a11y.label}
                onChange={(e) => setA({ label: e.target.value })}
                className="h-6 w-full rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] outline-none focus:border-accent"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] uppercase text-ink-400">Description / alt text</span>
              <textarea
                value={a11y.description}
                onChange={(e) => setA({ description: e.target.value })}
                className="h-16 w-full resize-y rounded border border-ink-700 bg-ink-900 p-1.5 text-[11px] outline-none focus:border-accent"
              />
            </label>
            <Row>
              <NumField label="tab" value={a11y.tabIndex} decimals={0} onChange={(v) => setA({ tabIndex: Math.round(v) })} className="w-24" />
              <Check checked={a11y.hidden} onChange={(v) => setA({ hidden: v })} label="Decorative (hide from AT)" />
            </Row>
            <Hint>
              Exported HTML5 output writes these entries into a screen-reader-only text alternative on the player page, and the
              canvas receives the document title as its accessible name. Objects marked decorative are omitted.
              Document: “{doc.name}” · frame {getState().frame + 1}.
            </Hint>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ image trace
export function TracePanel() {
  const doc = useStore((s) => s.doc);
  const media = Object.values(doc.media).filter((m) => m.type === "image");
  const [assetId, setAssetId] = useState(media[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [threshold, setThreshold] = useState(128);
  const [minArea, setMinArea] = useState(24);
  const [simplify, setSimplify] = useState(1.6);
  const [invert, setInvert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null);

  const opts = { threshold, minArea, simplify, invert };

  const doPreview = async () => {
    setBusy(true);
    try {
      const res = await P.traceImageToVector(assetId || null, file, opts, true);
      if (res) {
        setPreview(res.canvas.toDataURL("image/png"));
        setCount(res.traced.length);
      }
    } finally {
      setBusy(false);
    }
  };

  const doApply = async () => {
    setBusy(true);
    try {
      await P.traceImageToVector(assetId || null, file, opts);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Image Trace</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        <Row>
          <Btn variant="ghost" onClick={() => pickFile("image/*", (f) => { setFile(f); setPreview(null); setCount(null); })}>Choose bitmap…</Btn>
          {file && <span className="min-w-0 truncate text-[10px] text-ink-400">{file.name}</span>}
        </Row>
        {media.length > 0 && (
          <Select
            value={assetId}
            onChange={(v) => { setAssetId(v); setFile(null); setCount(null); }}
            options={[{ v: "", l: "— pick from library —" }, ...media.map((m) => ({ v: m.id, l: m.name }))]}
          />
        )}
        <div className="space-y-1 rounded border border-ink-700 p-2">
          <Row><span className="w-16 text-[10px] text-ink-400">Threshold</span><Slider value={threshold} min={10} max={245} onChange={setThreshold} /></Row>
          <Row><span className="w-16 text-[10px] text-ink-400">Min area</span><Slider value={minArea} min={2} max={200} onChange={setMinArea} /></Row>
          <Row><span className="w-16 text-[10px] text-ink-400">Simplify</span><Slider value={simplify} min={0.2} max={6} step={0.2} onChange={setSimplify} /></Row>
          <Check checked={invert} onChange={setInvert} label="Invert (trace light areas)" />
        </div>
        {preview && (
          <div className="space-y-1">
            <img src={preview} alt="Trace source preview" className="max-h-28 w-full rounded border border-ink-700 object-contain" />
            {count !== null && <p className="text-[10px] text-ink-400">{count} contour{count === 1 ? "" : "s"} detected</p>}
          </div>
        )}
        <Row>
          <Btn onClick={doPreview} disabled={busy || (!file && !assetId)}><ZoomIn size={11} /> Preview</Btn>
          <Btn variant="primary" onClick={doApply} disabled={busy || (!file && !assetId)}><Wand2 size={11} /> Trace to vectors</Btn>
        </Row>
        <Hint>
          Tracing is non-destructive: contours become new paths on the active layer while the bitmap stays in the library.
          Preview runs the same pipeline (binarize → marching squares → Douglas–Peucker) without touching the document.
        </Hint>
        <p className="text-[9px] text-ink-500">Colour reduction is not implemented yet — output is single-colour silhouette tracing.</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ scene settings
export function SceneSettings() {
  const scenes = useStore((s) => s.doc.scenes ?? []);
  const activeSceneId = useStore((s) => s.doc.activeSceneId ?? "");
  const scene = scenes.find((s) => s.id === activeSceneId);
  if (!scene) return null;
  const cam = scene.camera ?? { x: 0, y: 0, zoom: 1, rot: 0 };
  return (
    <div className="space-y-1.5 border-t border-ink-700 p-2 text-[11px] text-ink-200">
      <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-ink-400"><Layers size={11} /> Scene settings</div>
      <Row>
        <ColorField value={scene.bg ?? null} onChange={(c) => P.setSceneProps(scene.id, { bg: c })} label="bg" nullable onClear={() => P.setSceneProps(scene.id, { bg: undefined })} />
        <NumField label="fps" value={scene.fps ?? 0} min={0} max={120} decimals={0} title="0 = use document frame rate" onChange={(v) => P.setSceneProps(scene.id, { fps: v || undefined })} className="w-20" />
      </Row>
      <Row>
        <NumField label="cx" value={Math.round(cam.x)} onChange={(v) => P.setSceneProps(scene.id, { camera: { ...cam, x: v } })} />
        <NumField label="cy" value={Math.round(cam.y)} onChange={(v) => P.setSceneProps(scene.id, { camera: { ...cam, y: v } })} />
        <NumField label="z" value={cam.zoom} step={0.05} onChange={(v) => P.setSceneProps(scene.id, { camera: { ...cam, zoom: v } })} className="w-16" />
      </Row>
      <Row>
        <NumField
          label="len"
          value={scene.frames ?? 0}
          min={0}
          max={100000}
          decimals={0}
          title="Scene length in frames · 0 = longest layer"
          onChange={(v) => P.setSceneProps(scene.id, { frames: v > 0 ? Math.round(v) : undefined })}
        />
        <NumField
          label="fade"
          value={scene.transitionDur ?? 12}
          min={1}
          max={240}
          decimals={0}
          title="Fade-in length in frames"
          onChange={(v) => P.setSceneProps(scene.id, { transitionDur: Math.round(v) })}
        />
      </Row>
      <Row>
        <Select
          value={scene.transition ?? "none"}
          onChange={(v) => P.setSceneProps(scene.id, { transition: v })}
          options={[{ v: "none", l: "Transition: none" }, { v: "cut", l: "Cut" }, { v: "fade", l: "Fade" }]}
          className="flex-1"
        />
      </Row>
    </div>
  );
}

// ------------------------------------------------------------------ unused icon guard
export const PRO_PANEL_ICONS = { Film, Copy };

// ------------------------------------------------------------------ asset warp
export function WarpPanel() {
  const doc = useStore((s) => s.doc);
  const selIds = useStore((s) => s.selIds);
  const warpEdit = useStore((s) => s.warpEdit);
  const obj = useMemo(
    () => doc.layers.flatMap((l) => l.keys.flatMap((k) => k.objs)).find((o) => o.id === selIds[0]) ?? null,
    [doc, selIds],
  );
  const mesh = obj?.warp ?? null;
  const deformable = !!obj && obj.kind !== "text" && obj.kind !== "symbol";

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Asset Warp</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {!deformable ? (
          <Hint>Select a shape or bitmap on stage, then add a warp mesh. Warp bends the artwork by moving a grid of points — paths stay vectors and images bend cell by cell.</Hint>
        ) : (
          <>
            <div className="flex items-center justify-between text-[10px] text-ink-400">
              <span className="truncate">{obj!.kind} · {obj!.name || obj!.id.slice(0, 6)}</span>
              <span>{mesh ? `${mesh.cols}×${mesh.rows} mesh` : "no mesh"}</span>
            </div>
            {!mesh ? (
              <Row>
                <Btn onClick={() => P.addWarp(3, 3)}>Add 3×3 warp</Btn>
                <Btn variant="ghost" onClick={() => P.addWarp(4, 4)}>4×4</Btn>
              </Row>
            ) : (
              <>
                <Row>
                  <Btn active={warpEdit} onClick={P.toggleWarpEdit}>{warpEdit ? "Editing mesh" : "Edit mesh"}</Btn>
                  <Btn variant="ghost" onClick={P.resetWarp}>Reset</Btn>
                  <Btn variant="danger" onClick={P.removeWarp}>Remove</Btn>
                </Row>
                <Row>
                  <NumField label="Cols" value={mesh.cols} min={1} max={12} decimals={0} onChange={(v) => P.setWarpGrid(v, mesh.rows)} />
                  <NumField label="Rows" value={mesh.rows} min={1} max={12} decimals={0} onChange={(v) => P.setWarpGrid(mesh.cols, v)} />
                </Row>
                <Hint>
                  Drag the white mesh points on stage while <b>Edit mesh</b> is on. Changing the grid resolution resets the deform.
                  To animate a warp, insert a keyframe and move the points in each pose.
                </Hint>
                <div className="text-[10px] text-ink-500">{warpEdit ? "Mesh editing active — mesh points are draggable." : "Turn on Edit mesh to drag points."}</div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- lip sync
export function LipSyncPanel() {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const lipTrack = useStore((s) => s.lipTrack);
  const selIds = useStore((s) => s.selIds);
  const clips = useMemo(() => P.audioClipsInDoc(), [doc]);
  const [soundId, setSoundId] = useState<string>("");
  const active = clips.find((c) => c.clip.soundId === soundId) ?? clips[0];
  const runs = useMemo(() => (lipTrack ? visemeRuns(lipTrack) : []), [lipTrack]);
  const sel = useMemo(
    () => doc.layers.flatMap((l) => l.keys.flatMap((k) => k.objs)).find((o) => o.id === selIds[0]) ?? null,
    [doc, selIds],
  );

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Lip Sync</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {!clips.length ? (
          <Hint>Import an audio file and add it to the timeline (File ▸ Import, then drag it onto an audio layer). The analyser reads the waveform locally and maps each frame to a mouth shape.</Hint>
        ) : (
          <>
            <Select
              value={active?.clip.soundId ?? ""}
              onChange={(v) => setSoundId(v)}
              options={clips.map((c) => ({
                v: c.clip.soundId,
                l: `${c.clip.id.slice(0, 5)} · ${c.buffer ? `${c.buffer.duration.toFixed(1)}s` : "decoding…"}`,
              }))}
            />
            <Row>
              <Btn onClick={() => P.lipSyncAnalyse(active?.clip.soundId)}>Analyse</Btn>
              <Btn variant="ghost" onClick={P.createMouthSymbols}>Mouth shapes</Btn>
            </Row>
            {lipTrack ? (
              <>
                <div className="rounded bg-ink-850 p-2 text-[10px] text-ink-400">
                  {runs.length} visemes · frames {lipTrack[0]?.frame}–{lipTrack[lipTrack.length - 1]?.frame}
                </div>
                <Row>
                  <Btn
                    onClick={() =>
                      P.lipSyncGenerate(sel ? { x: sel.x, y: sel.y, sx: sel.sx, sy: sel.sy } : undefined)
                    }
                  >
                    Generate layer
                  </Btn>
                  <Btn variant="ghost" onClick={P.clearLipTrack}>Discard</Btn>
                </Row>
                <div className="grid grid-cols-2 gap-1">
                  {Array.from(new Set(runs.map((r) => r.viseme))).map((v) => (
                    <div key={v} className="rounded bg-ink-850 px-1.5 py-1 text-[10px] text-ink-300">
                      {v} <span className="text-ink-500">×{runs.filter((r) => r.viseme === v).length}</span>
                    </div>
                  ))}
                </div>
                <Hint>
                  “Generate layer” builds a <b>Lip Sync</b> layer of symbol-instance keyframes — one per viseme run — placed at{" "}
                  {sel ? "the selected object" : "stage centre"}. Edit or retime the keyframes like any others.
                </Hint>
              </>
            ) : (
              <Hint>
                Analyse turns energy + zero-crossing rate into 10 visemes (AI, E, O, U, MBP, FV, L, WQ, ETC, REST).
                Create the matching “Mouth AI … Mouth REST” symbols first, or let Generate make them for you.
              </Hint>
            )}
            <Btn variant="danger" onClick={P.clearLipSync}>Remove lip-sync layer</Btn>
            <div className="text-[10px] text-ink-500">Playhead frame {frame}</div>
          </>
        )}
      </div>
    </div>
  );
}
