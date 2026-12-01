import { diagLog } from "../diagnostics";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { beginGesture, endGesture } from "../store";
import { alphaOf, hex6, withAlpha } from "../engine/color";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

// ---------------------------------------------------------------- NumField
/**
 * Pointer capture is an optimisation (keeps a drag alive when the cursor leaves the element),
 * but the call is not free of failure: Safari and stale pointer ids throw `NotFoundError` /
 * `InvalidPointerId`. Because capture used to be called bare inside `onPointerDown`, that
 * exception aborted the handler and the drag never started — the tool "did nothing".
 * Capturing is therefore best-effort and can never break a gesture.
 */
export function capturePointer(e: { currentTarget?: EventTarget | null; target?: EventTarget | null; pointerId?: number } | null | undefined) {
  const el = (e?.currentTarget ?? e?.target) as (Element & { setPointerCapture?: (id: number) => void }) | null;
  if (!el?.setPointerCapture) return;
  try {
    el.setPointerCapture(e?.pointerId ?? 0);
  } catch {
    noteCaptureFailure();
  }
}

let captureFailures = 0;
function noteCaptureFailure() {
  captureFailures++;
  if (captureFailures === 1) {
    // One line is enough: the gesture still works, we only lose capture outside the element.
    try {
      diagLog.warn("pointer", "setPointerCapture is unavailable here — dragging inside the element still works");
    } catch {
      /* ignore */
    }
  }
}

export function NumField({
  label, value, onChange, step = 1, min, max, suffix, className, decimals = 2, disabled, title,
}: {
  label?: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  className?: string;
  decimals?: number;
  disabled?: boolean;
  title?: string;
}) {
  const fmt = (v: number) => String(Math.round(v * 10 ** decimals) / 10 ** decimals);
  const [text, setText] = useState(fmt(value));
  const focus = useRef(false);
  useEffect(() => {
    if (!focus.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const commit = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v) && clamp(v) !== value) onChange(clamp(v));
    else setText(fmt(value));
  };
  const drag = useRef<{ x: number; v: number } | null>(null);
  return (
    <label className={cx("flex items-center gap-1.5", disabled && "opacity-40 pointer-events-none", className)} title={title}>
      {label !== undefined && (
        <span
          className="min-w-4 shrink-0 cursor-ew-resize text-[11px] font-medium text-ink-400 hover:text-accent"
          onPointerDown={(e) => {
            e.preventDefault();
            capturePointer(e);
            drag.current = { x: e.clientX, v: value };
            beginGesture();
          }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const dx = e.clientX - drag.current.x;
            const m = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
            onChange(clamp(drag.current.v + dx * step * m));
          }}
          onPointerUp={() => {
            drag.current = null;
            endGesture("Scrub " + label);
          }}
        >
          {label}
        </span>
      )}
      <input
        type="text"
        inputMode="decimal"
        value={text}
        onFocus={(e) => {
          focus.current = true;
          e.target.select();
        }}
        onBlur={() => {
          focus.current = false;
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const d = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            const v = clamp((parseFloat(text) || 0) + d);
            setText(fmt(v));
            onChange(v);
          }
          e.stopPropagation();
        }}
        onChange={(e) => setText(e.target.value)}
        className="h-6 w-full min-w-0 rounded border border-ink-700 bg-ink-900 px-1.5 text-[11px] text-ink-100 outline-none focus:border-accent"
      />
      {suffix && <span className="text-[10px] text-ink-400">{suffix}</span>}
    </label>
  );
}

// ---------------------------------------------------------------- Colour
export function ColorField({
  value, onChange, alpha = false, label, size = 22, nullable, onClear,
}: {
  value: string | null;
  onChange: (c: string) => void;
  alpha?: boolean;
  label?: string;
  size?: number;
  nullable?: boolean;
  onClear?: () => void;
}) {
  const v = value ?? "#000000";
  return (
    <div className="flex items-center gap-1.5">
      {label && <span className="w-12 shrink-0 text-[11px] text-ink-400">{label}</span>}
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <div className={cx("absolute inset-0 rounded border border-white/20", "checker")} />
        <div className="absolute inset-0 rounded border border-white/20" style={{ background: value ? v : "transparent" }}>
          {!value && <div className="absolute left-0 top-1/2 h-px w-full -rotate-45 bg-red-500" />}
        </div>
        <input
          type="color"
          value={hex6(v)}
          onChange={(e) => onChange(alpha ? withAlpha(e.target.value, alphaOf(v)) : e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
      <input
        type="text"
        value={value ? v.toLowerCase() : "none"}
        spellCheck={false}
        onChange={(e) => {
          const t = e.target.value.trim();
          if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(t)) onChange(t);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className="h-6 w-[74px] rounded border border-ink-700 bg-ink-900 px-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-accent"
      />
      {nullable && onClear && (
        <button title="No color" onClick={onClear} className="grid h-6 w-6 place-items-center rounded text-ink-400 hover:bg-ink-700 hover:text-ink-100">
          <X size={12} />
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- misc controls
export function Section({ title, children, defaultOpen = true, right }: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-ink-700/70">
      <div className="flex h-7 w-full items-center gap-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-ink-300 hover:bg-ink-800">
        <button className="flex flex-1 items-center gap-1 text-left" onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {title}
        </button>
        {right}
      </div>
      {open && <div className="space-y-2 px-3 pb-3 pt-1">{children}</div>}
    </div>
  );
}

export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex items-center gap-2", className)}>{children}</div>;
}

export function Btn({
  children, onClick, active, title, className, disabled, variant = "default",
}: {
  children: ReactNode;
  onClick?: () => void;
  active?: boolean;
  title?: string;
  className?: string;
  disabled?: boolean;
  variant?: "default" | "primary" | "ghost" | "danger";
}) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "inline-flex h-6 items-center justify-center gap-1 rounded px-2 text-[11px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-35",
        variant === "default" && (active ? "bg-accent text-white" : "bg-ink-700 text-ink-100 hover:bg-ink-600"),
        variant === "primary" && "bg-accent px-3 text-white hover:brightness-110",
        variant === "ghost" && (active ? "bg-ink-600 text-white" : "text-ink-300 hover:bg-ink-700 hover:text-ink-100"),
        variant === "danger" && "bg-red-500/15 text-red-300 hover:bg-red-500/30",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function IconBtn({ children, onClick, title, active, disabled, className }: { children: ReactNode; onClick?: () => void; title?: string; active?: boolean; disabled?: boolean; className?: string }) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "grid h-6 w-6 place-items-center rounded transition-colors disabled:pointer-events-none disabled:opacity-30",
        active ? "bg-accent/90 text-white" : "text-ink-300 hover:bg-ink-700 hover:text-white",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Select<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { v: T; l: string }[]; className?: string }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cx("h-6 rounded border border-ink-700 bg-ink-900 px-1 text-[11px] text-ink-100 outline-none focus:border-accent", className)}
    >
      {options.map((o) => (
        <option key={o.v} value={o.v}>
          {o.l}
        </option>
      ))}
    </select>
  );
}

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-200">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-[#6d7cff]" />
      {label}
    </label>
  );
}

export function Slider({ value, onChange, min, max, step = 1, className }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; className?: string }) {
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onPointerDown={() => beginGesture()}
      onPointerUp={() => endGesture("Adjust")}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className={cx("h-4 w-full", className)}
    />
  );
}

// ---------------------------------------------------------------- modal
export function Modal({ title, onClose, children, width = 440, footer }: { title: string; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fadein fixed inset-0 z-[100] grid place-items-center bg-black/60 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pop flex max-h-[90vh] flex-col overflow-hidden rounded-xl border border-ink-600 bg-ink-800 shadow-2xl shadow-black/60" style={{ width, maxWidth: "94vw" }}>
        <div className="flex h-10 items-center justify-between border-b border-ink-700 px-4">
          <h2 className="text-[13px] font-semibold text-ink-100">{title}</h2>
          <button onClick={onClose} className="grid h-6 w-6 place-items-center rounded text-ink-400 hover:bg-ink-700 hover:text-white">
            <X size={14} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-700 bg-ink-850 px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- context menu
export interface MenuItem {
  label?: string;
  onClick?: () => void;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  sep?: boolean;
  danger?: boolean;
}
let ctxState: { x: number; y: number; items: MenuItem[] } | null = null;
const ctxSubs = new Set<() => void>();
export function openContextMenu(x: number, y: number, items: MenuItem[]) {
  ctxState = { x, y, items };
  ctxSubs.forEach((f) => f());
}
export function closeContextMenu() {
  ctxState = null;
  ctxSubs.forEach((f) => f());
}
export function ContextMenuHost() {
  const st = useSyncExternalStore(
    (f) => {
      ctxSubs.add(f);
      return () => {
        ctxSubs.delete(f);
      };
    },
    () => ctxState,
  );
  useEffect(() => {
    if (!st) return;
    const h = () => closeContextMenu();
    const k = (e: KeyboardEvent) => e.key === "Escape" && closeContextMenu();
    window.addEventListener("pointerdown", h);
    window.addEventListener("blur", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("blur", h);
      window.removeEventListener("keydown", k);
    };
  }, [st]);
  if (!st) return null;
  const x = Math.min(st.x, window.innerWidth - 230);
  const y = Math.min(st.y, window.innerHeight - st.items.length * 26 - 12);
  return (
    <div
      className="pop fixed z-[200] min-w-[210px] rounded-lg border border-ink-600 bg-ink-800/95 p-1 shadow-2xl shadow-black/60 backdrop-blur"
      style={{ left: x, top: y }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {st.items.map((it, i) =>
        it.sep ? (
          <div key={i} className="my-1 h-px bg-ink-700" />
        ) : (
          <button
            key={i}
            disabled={it.disabled}
            onClick={() => {
              closeContextMenu();
              it.onClick?.();
            }}
            className={cx(
              "flex h-6 w-full items-center gap-2 rounded px-2 text-left text-[11px] hover:bg-accent hover:text-white disabled:pointer-events-none disabled:opacity-35",
              it.danger ? "text-red-300" : "text-ink-100",
            )}
          >
            <span className="w-3 text-center">{it.checked ? "✓" : ""}</span>
            <span className="flex-1">{it.label}</span>
            {it.shortcut && <span className="text-[10px] text-ink-400">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}
