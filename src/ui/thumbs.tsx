import { useEffect, useRef, useState } from "react";
import type { Doc, Obj } from "../model/types";
import { renderLayers } from "../engine/render";
import { resolveLayer, timelineLength } from "../engine/timeline";
import { unionRect, worldAABB, type Rect } from "../engine/geometry";
import { onAssetChange } from "../engine/assets";

export function symbolBoundsAt(doc: Doc, symbolId: string, frame: number): Rect | null {
  const sym = doc.symbols[symbolId];
  if (!sym) return null;
  let r: Rect | null = null;
  for (const l of sym.layers) {
    if (l.type === "guide" || l.type === "audio" || !l.visible) continue;
    const res = resolveLayer(l, frame);
    if (!res) continue;
    for (const o of res.objs as Obj[]) {
      const b = worldAABB(o, doc);
      r = r ? unionRect(r, b) : b;
    }
  }
  return r;
}

export function SymbolThumb({ doc, symbolId, frame = 0, w = 44, h = 36, clock }: { doc: Doc; symbolId: string; frame?: number; w?: number; h?: number; clock?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ver, setVer] = useState(0);
  useEffect(() => onAssetChange(() => setVer((v) => v + 1)), []);
  useEffect(() => {
    const c = ref.current;
    const sym = doc.symbols[symbolId];
    if (!c || !sym) return;
    const dpr = 2;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    const b = symbolBoundsAt(doc, symbolId, frame) ?? { x: -20, y: -20, w: 40, h: 40 };
    const bw = Math.max(b.w, 1);
    const bh = Math.max(b.h, 1);
    const k = Math.min((w - 6) / bw, (h - 6) / bh, 3);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (w / 2 - (b.x + bw / 2) * k), dpr * (h / 2 - (b.y + bh / 2) * k));
    renderLayers(ctx, sym.layers, frame, { doc, live: true, clock: clock ?? frame, editor: false });
  }, [doc, symbolId, frame, w, h, clock, ver]);
  return <canvas ref={ref} style={{ width: w, height: h }} className="shrink-0 rounded-sm bg-ink-900" />;
}

export function symbolLength(doc: Doc, id: string) {
  const s = doc.symbols[id];
  return s ? timelineLength(s.layers) : 1;
}
