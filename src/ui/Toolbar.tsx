import { fillCss } from "../engine/color";
import { Brush, Circle, Crosshair, Eraser, Hand, Image as ImageIcon, Lasso, Minus, MousePointer, MousePointer2, PaintBucket, PenTool, Pencil, Pentagon, Pipette, Scaling, Square, Star, Type, ZoomIn, Droplet } from "lucide-react";
import type { ReactNode } from "react";
import * as A from "../actions";
import { useStore, set, type ToolId } from "../store";
import { COMMANDS, comboFor } from "../commands";
import { cx } from "./common";

const GROUPS: { id: ToolId; icon: ReactNode; name: string }[][] = [
  [
    { id: "select", icon: <MousePointer2 size={16} />, name: "Selection" },
    { id: "subselect", icon: <MousePointer size={16} />, name: "Subselection" },
    { id: "transform", icon: <Scaling size={16} />, name: "Free Transform" },
    { id: "lasso", icon: <Lasso size={16} />, name: "Lasso" },
    { id: "polylasso", icon: <Pentagon size={16} />, name: "Polygon Lasso" },
    { id: "pivot", icon: <Crosshair size={16} />, name: "Pivot" },
    { id: "bitmapselect", icon: <ImageIcon size={16} />, name: "Bitmap Selection" },
  ],
  [
    { id: "pen", icon: <PenTool size={16} />, name: "Pen" },
    { id: "pencil", icon: <Pencil size={16} />, name: "Pencil" },
    { id: "brush", icon: <Brush size={16} />, name: "Brush" },
    { id: "line", icon: <Minus size={16} />, name: "Line" },
  ],
  [
    { id: "rect", icon: <Square size={16} />, name: "Rectangle" },
    { id: "oval", icon: <Circle size={16} />, name: "Oval" },
    { id: "star", icon: <Star size={16} />, name: "PolyStar" },
    { id: "text", icon: <Type size={16} />, name: "Text" },
  ],
  [
    { id: "bucket", icon: <PaintBucket size={16} />, name: "Paint Bucket" },
    { id: "ink", icon: <Droplet size={16} />, name: "Ink Bottle" },
    { id: "eyedropper", icon: <Pipette size={16} />, name: "Eyedropper" },
    { id: "eraser", icon: <Eraser size={16} />, name: "Eraser" },
  ],
  [
    { id: "hand", icon: <Hand size={16} />, name: "Hand" },
    { id: "zoom", icon: <ZoomIn size={16} />, name: "Zoom" },
  ],
];

const openColor = (target: "fill" | "stroke") => set((s) => ({ colorTarget: target, ws: { ...s.ws, tab2: "color", showPanel2: true, showRight: true } }));

export default function Toolbar() {
  const tool = useStore((s) => s.tool);
  const overrides = useStore((s) => s.shortcuts);
  const fill = useStore((s) => s.fill);
  const stroke = useStore((s) => s.stroke);
  const target = useStore((s) => s.colorTarget);
  const key = (id: string) => {
    const c = COMMANDS.find((x) => x.id === "tool." + id);
    return c ? comboFor(c, overrides) : "";
  };
  const fillBg = fillCss(fill);
  return (
    <div className="flex w-[62px] shrink-0 flex-col items-center border-r border-ink-700 bg-ink-850 py-2">
      {GROUPS.map((g, gi) => (
        <div key={gi} className={cx("grid w-full grid-cols-2 gap-1 px-1.5 py-1.5", gi > 0 && "border-t border-ink-700/70")}>
          {g.map((t) => (
            <button
              key={t.id}
              title={`${t.name} (${key(t.id)})`}
              onClick={() => A.setTool(t.id)}
              className={cx(
                "grid h-[26px] place-items-center rounded transition-colors",
                tool === t.id ? "bg-accent text-white shadow-[0_0_0_1px_rgba(255,255,255,.2)_inset]" : "text-ink-300 hover:bg-ink-700 hover:text-white",
              )}
            >
              {t.icon}
            </button>
          ))}
        </div>
      ))}
      <div className="mt-auto flex flex-col items-center gap-2 border-t border-ink-700 pt-3">
        <div className="relative h-10 w-10">
          <button title="Stroke color" onClick={() => openColor("stroke")} className={cx("checker absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded border-2", target === "stroke" ? "border-accent" : "border-ink-500")}>
            <div className="h-full w-full" style={{ background: stroke ?? "transparent" }}>
              {!stroke && <div className="absolute left-0 top-1/2 h-px w-full -rotate-45 bg-red-500" />}
            </div>
          </button>
          <button title="Fill color" onClick={() => openColor("fill")} className={cx("checker absolute left-0 top-0 z-10 h-6 w-6 overflow-hidden rounded border-2", target === "fill" ? "border-accent" : "border-ink-500")}>
            <div className="h-full w-full" style={{ background: fillBg }}>
              {!fill && <div className="absolute left-0 top-1/2 h-px w-full -rotate-45 bg-red-500" />}
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
