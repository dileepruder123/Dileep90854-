import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bone as BoneIcon, Copy, Film, Layers, ListTree, Plus, Spline, Trash2, Video, Wand2, ZoomIn,
} from "lucide-react";
import * as P from "../advanced";
import * as A from "../actions";
import { getState, selectedObjs, set, useStore, toast } from "../store";
import type { Bone, FilterDef } from "../model/types";
import { cameraAnimated, cameraLayer } from "../engine/camera";
import { bonesAtFrame, solveFK } from "../engine/rig";
import { BLEND_MODES } from "../engine/render";
import { timelineLength } from "../engine/timeline";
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
function Graph({ tracks }: { tracks: P.PropTrackView[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = 2;
    const w = c.clientWidth || 260;
    const h = 92;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#141419";
    ctx.fillRect(0, 0, w, h);
    const len = Math.max(1, timelineLength(doc.layers));
    const colored = tracks.filter((t) => t.keys.length);
    if (!colored.length) {
      ctx.fillStyle = "#5a5a68";
      ctx.font = "10px system-ui";
      ctx.fillText("No property keys yet — click a ◇ to key a property.", 8, h / 2);
      return;
    }
    const colors = ["#6d7cff", "#4ade80", "#fbbf24", "#f472b6", "#22d3ee", "#f87171", "#a78bfa", "#34d399"];
    colored.forEach((t, ti) => {
      const vals = t.keys.map((k) => (typeof k.value === "number" ? k.value : 0));
      const mn = Math.min(...vals);
      const mx = Math.max(...vals);
      const span = mx - mn || 1;
      ctx.strokeStyle = colors[ti % colors.length];
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      t.keys.forEach((k, i) => {
        const x = (k.frame / len) * (w - 8) + 4;
        const y = h - 8 - (((typeof k.value === "number" ? k.value : 0) - mn) / span) * (h - 18);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      for (const k of t.keys) {
        const x = (k.frame / len) * (w - 8) + 4;
        const y = h - 8 - (((typeof k.value === "number" ? k.value : 0) - mn) / span) * (h - 18);
        ctx.fillStyle = colors[ti % colors.length];
        ctx.fillRect(x - 2, y - 2, 4, 4);
      }
    });
    const px = (frame / len) * (w - 8) + 4;
    ctx.strokeStyle = "#ffffff55";
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }, [tracks, doc, frame]);
  return <canvas ref={ref} className="h-[92px] w-full rounded border border-ink-700" />;
}

export function MotionPanel() {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const selIds = useStore((s) => s.selIds);
  const activeLayerId = useStore((s) => s.activeLayerId);
  const tracks = useMemo(() => P.propTracks(), [doc, frame, selIds, activeLayerId]);
  const obj = selectedObjs()[0] ?? null;
  const layer = doc.layers.find((l) => l.id === activeLayerId) ?? doc.layers[0];
  const kf = layer?.keys.find((k) => frame >= k.start && frame < k.start + k.len) ?? null;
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
            <Graph tracks={tracks} />
            <div className="rounded border border-ink-700">
              <div className="grid grid-cols-[1fr_58px_44px] gap-1 border-b border-ink-700 px-1.5 py-1 text-[9px] uppercase text-ink-500">
                <span>Property</span><span>Value</span><span className="text-center">Keys</span>
              </div>
              <div className="max-h-44 overflow-auto">
                {tracks.map((t) => (
                  <div key={t.prop} className="grid grid-cols-[1fr_58px_44px] items-center gap-1 px-1.5 py-0.5 odd:bg-ink-850/60">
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
      </div>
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
