import { useEffect, useRef } from "react";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { getState } from "../store";
import { cameraMatrix, renderLayers } from "../engine/render";
import { cameraAt } from "../engine/camera";
import { keyAt, resolveLayer, timelineLength } from "../engine/timeline";
import { hitObject } from "../engine/geometry";
import { playAudioFrom, stopAudio } from "../engine/audio";
import { onAssetChange } from "../engine/assets";

/** Live runtime preview: movie clips animate independently, buttons respond to the pointer, frame actions run. */
export default function TestMovie({ onClose }: { onClose: () => void }) {
  const cvs = useRef<HTMLCanvasElement>(null);
  const info = useRef<HTMLSpanElement>(null);
  const playBtn = useRef<HTMLButtonElement>(null);
  const rt = useRef({ frame: 0, clock: 0, playing: true, acc: 0, btn: {} as Record<string, number>, hover: "" as string, down: "" as string });

  useEffect(() => {
    const doc = getState().doc;
    const fps = doc.fps;
    const c = cvs.current!;
    const ctx = c.getContext("2d")!;
    const r = rt.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const fitScale = () => Math.min((window.innerWidth - 48) / doc.w, (window.innerHeight - 120) / doc.h, 2);
    let scale = fitScale();
    const size = () => {
      scale = fitScale();
      c.style.width = doc.w * scale + "px";
      c.style.height = doc.h * scale + "px";
      c.width = Math.round(doc.w * scale * dpr);
      c.height = Math.round(doc.h * scale * dpr);
    };
    size();
    window.addEventListener("resize", size);

    const runActions = () => {
      for (let guard = 0; guard < 4; guard++) {
        let jumped = false;
        for (const l of doc.layers) {
          const k = keyAt(l, r.frame);
          if (!k || k.start !== r.frame || !k.action) continue;
          if (k.action === "stop") r.playing = false;
          else if (k.action === "play") r.playing = true;
          else if (k.action.startsWith("goto:")) {
            const n = Math.max(0, (parseInt(k.action.slice(5)) || 1) - 1);
            if (n !== r.frame) {
              r.frame = n;
              r.playing = true;
              jumped = true;
            }
          }
        }
        if (!jumped) break;
      }
    };
    runActions();
    const len = () => timelineLength(doc.layers);
    playAudioFrom(doc.layers, 0, fps, getState().mute);

    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.25, (t - last) / 1000);
      last = t;
      r.acc += dt * fps;
      while (r.acc >= 1) {
        r.acc -= 1;
        r.clock += 1;
        if (r.playing) {
          r.frame++;
          if (r.frame >= len()) {
            r.frame = 0;
            playAudioFrom(doc.layers, 0, fps, getState().mute);
          }
          runActions();
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = doc.bg;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      const cam = cameraAt(doc, r.frame);
      ctx.transform(...cameraMatrix(cam, doc.w, doc.h));
      renderLayers(ctx, doc.layers, r.frame, { doc, live: true, clock: r.clock + r.acc, editor: false, btn: r.btn, camera: cam });
      if (info.current) info.current.textContent = `Frame ${r.frame + 1} / ${len()}`;
      if (playBtn.current) playBtn.current.dataset.playing = r.playing ? "1" : "0";
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const unsub = onAssetChange(() => undefined);

    const hitButton = (e: PointerEvent): string => {
      const rect = c.getBoundingClientRect();
      const x = (e.clientX - rect.left) / scale;
      const y = (e.clientY - rect.top) / scale;
      for (const l of doc.layers) {
        if (!l.visible || l.type === "audio" || l.type === "guide") continue;
        const res = resolveLayer(l, r.frame);
        if (!res) continue;
        for (let i = res.objs.length - 1; i >= 0; i--) {
          const o = res.objs[i];
          if (o.kind === "symbol" && doc.symbols[o.symbolId]?.type === "button" && hitObject(o, x, y, doc, 2)) return o.id;
        }
      }
      return "";
    };
    const refresh = () => {
      r.btn = {};
      if (r.hover) r.btn[r.hover] = 1;
      if (r.down) r.btn[r.down] = r.down === r.hover ? 2 : 0;
      c.style.cursor = r.hover ? "pointer" : "default";
    };
    const mv = (e: PointerEvent) => {
      r.hover = hitButton(e);
      refresh();
    };
    const dn = (e: PointerEvent) => {
      r.down = hitButton(e);
      refresh();
    };
    const up = (e: PointerEvent) => {
      const id = hitButton(e);
      if (r.down && id === r.down) {
        for (const l of doc.layers) {
          const res = resolveLayer(l, r.frame);
          const o = res?.objs.find((q) => q.id === id);
          if (o && o.kind === "symbol") {
            if (o.onClick === "play") r.playing = true;
            else if (o.onClick === "stop") r.playing = false;
            else if (o.onClick.startsWith("goto:")) {
              r.frame = Math.max(0, (parseInt(o.onClick.slice(5)) || 1) - 1);
              r.playing = true;
              runActions();
              playAudioFrom(doc.layers, r.frame, fps, getState().mute);
            }
          }
        }
      }
      r.down = "";
      refresh();
    };
    c.addEventListener("pointermove", mv);
    c.addEventListener("pointerdown", dn);
    window.addEventListener("pointerup", up);
    return () => {
      cancelAnimationFrame(raf);
      unsub();
      stopAudio();
      window.removeEventListener("resize", size);
      c.removeEventListener("pointermove", mv);
      c.removeEventListener("pointerdown", dn);
      window.removeEventListener("pointerup", up);
    };
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const toggle = () => {
    rt.current.playing = !rt.current.playing;
  };
  return (
    <div className="fadein fixed inset-0 z-[120] flex flex-col bg-black/90 backdrop-blur-sm">
      <div className="flex h-11 items-center gap-3 border-b border-white/10 px-4 text-[12px] text-ink-200">
        <span className="font-semibold text-white">Test Movie</span>
        <span className="text-ink-500">·</span>
        <span ref={info} className="font-mono">Frame 1</span>
        <button ref={playBtn} onClick={toggle} className="grid h-7 w-7 place-items-center rounded bg-white/10 hover:bg-white/20" title="Play / pause main timeline">
          <Play size={13} className="hidden [[data-playing='0']_&]:block" />
          <Pause size={13} className="[[data-playing='0']_&]:hidden" />
        </button>
        <button
          onClick={() => {
            rt.current.frame = 0;
            rt.current.playing = true;
            playAudioFrom(getState().doc.layers, 0, getState().doc.fps, getState().mute);
          }}
          className="grid h-7 w-7 place-items-center rounded bg-white/10 hover:bg-white/20"
          title="Restart"
        >
          <RotateCcw size={13} />
        </button>
        <span className="text-[11px] text-ink-400">Movie clips run independently · hover & click buttons · frame actions are active</span>
        <button onClick={onClose} className="ml-auto grid h-7 w-7 place-items-center rounded hover:bg-white/10" title="Close (Esc)"><X size={16} /></button>
      </div>
      <div className="grid min-h-0 flex-1 place-items-center p-4">
        <canvas ref={cvs} className="rounded shadow-2xl shadow-black" />
      </div>
    </div>
  );
}
