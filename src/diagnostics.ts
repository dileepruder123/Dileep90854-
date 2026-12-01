/**
 * Runtime diagnostics — the answer to "the page opens but nothing happens".
 *
 * Three independent things are recorded here, all cheap enough to leave switched on:
 *
 *  1. `counters` — did pointer events actually reach the stage? A drawing tool that
 *     "does nothing" is either not receiving input at all (overlay, iframe, focus,
 *     `pointer-events: none`, a zoomed-out window) or receiving it and refusing to
 *     write (locked/hidden layer, no editable keyframe). These counters separate the
 *     two cases instead of guessing.
 *  2. `diagLog` — rolling event log of tool changes, rejected edits, failed renders and
 *     uncaught errors, so a failure leaves a trace instead of a silent no-op.
 *  3. `capabilityChecks` — which browser features this build needs, and which are missing.
 *
 * Everything here is dependency-free so it can be unit-tested under `node:test`.
 */

export type Level = "info" | "warn" | "error";

export interface LogEntry {
  at: number;
  level: Level;
  source: string;
  msg: string;
}

export interface Check {
  name: string;
  ok: boolean;
  /** Required checks block the editor; the rest only disable one feature. */
  required: boolean;
  detail: string;
}

export const LOG_LIMIT = 200;

/** Rolling, ordered event log with subscribers (the panel re-renders on push). */
export class EventLog {
  private items: LogEntry[] = [];
  private listeners = new Set<() => void>();

  constructor(private limit = LOG_LIMIT) {}

  push(level: Level, source: string, msg: unknown): void {
    this.items.push({ at: Date.now(), level, source, msg: String(msg).slice(0, 600) });
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
    for (const fn of this.listeners) fn();
  }

  info(source: string, msg: unknown) {
    this.push("info", source, msg);
  }
  warn(source: string, msg: unknown) {
    this.push("warn", source, msg);
  }
  error(source: string, msg: unknown) {
    this.push("error", source, msg);
  }

  list(): readonly LogEntry[] {
    return this.items;
  }

  /** Newest first — what a log panel wants to show. */
  recent(n = 40): LogEntry[] {
    return this.items.slice(-n).reverse();
  }

  clear(): void {
    this.items = [];
    for (const fn of this.listeners) fn();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export const diagLog = new EventLog();

// ------------------------------------------------------------------ live counters
export interface Counters {
  down: number;
  move: number;
  up: number;
  tools: number;
  gestures: number;
  lastPointer: string;
  lastTool: string;
  lastError: string;
}

export const counters: Counters = {
  down: 0,
  move: 0,
  up: 0,
  tools: 0,
  gestures: 0,
  lastPointer: "—",
  lastTool: "—",
  lastError: "",
};

/** Called from the stage's pointer handlers; no allocation on the hot path. */
export function notePointer(kind: "down" | "move" | "up", where?: string): void {
  if (kind === "down") counters.down++;
  else if (kind === "move") counters.move++;
  else counters.up++;
  if (where) counters.lastPointer = where;
}

export function noteTool(tool: string): void {
  counters.tools++;
  counters.lastTool = tool;
}

export function noteGesture(label: string): void {
  counters.gestures++;
  counters.lastTool = label;
}

// ------------------------------------------------------------------ capability checks
/** Thin probe so the checks can run in node with a fake environment. */
export interface Probe {
  has(name: string): boolean;
  canvas2d: boolean;
  dpr: number;
  ua: string;
}

export function capabilityChecks(p: Probe): Check[] {
  const req = (name: string, ok: boolean, detail: string): Check => ({ name, ok, required: true, detail });
  const opt = (name: string, ok: boolean, detail: string): Check => ({ name, ok, required: false, detail });
  return [
    req("Canvas 2D", p.canvas2d, p.canvas2d ? "the stage and every exporter run on it" : "no 2D context — the stage cannot paint"),
    req("PointerEvent", p.has("PointerEvent"), p.has("PointerEvent") ? "mouse, pen and touch input" : "without it the stage gets no input at all"),
    req("ResizeObserver", p.has("ResizeObserver"), p.has("ResizeObserver") ? "stage re-fits on resize" : "the editor cannot size the stage"),
    req("requestAnimationFrame", p.has("requestAnimationFrame"), p.has("requestAnimationFrame") ? "the playback loop" : "playback is dead"),
    req("structuredClone", p.has("structuredClone"), p.has("structuredClone") ? "undo snapshots and duplication" : "no deep copy — use a newer browser"),
    opt("matchMedia", p.has("matchMedia"), "dark-mode / reduced-motion queries"),
    opt("Path2D", p.has("Path2D"), "vector hit-testing and clipping"),
    opt("OffscreenCanvas", p.has("OffscreenCanvas"), "only used for thumbnails"),
    opt("MediaRecorder", p.has("MediaRecorder"), "WebM video export"),
    opt("Clipboard", p.has("ClipboardItem"), "copy-report button; falls back to a selectable text box"),
    opt("localStorage", p.has("localStorage"), "preferences, workspaces and autosave recovery"),
    opt("Height-DPR", p.dpr > 0, `devicePixelRatio ${p.dpr}`),
  ];
}

export function blockingChecks(checks: readonly Check[]): Check[] {
  return checks.filter((c) => c.required && !c.ok);
}

/** Reads the real browser. Guarded so it is safe to call from tests and node. */
export function runtimeProbe(): Probe {
  const g = globalThis as unknown as Record<string, unknown>;
  let canvas2d = false;
  try {
    const doc = (g.document as Document | undefined) ?? undefined;
    const c = doc?.createElement("canvas");
    canvas2d = !!c && !!c.getContext("2d");
  } catch {
    canvas2d = false;
  }
  return {
    has: (name) => name in g && g[name] !== undefined,
    canvas2d,
    dpr: typeof g.devicePixelRatio === "number" ? (g.devicePixelRatio as number) : 1,
    ua: typeof g.navigator === "object" && g.navigator ? (g.navigator as Navigator).userAgent : "unknown",
  };
}

// ------------------------------------------------------------------ verdicts & report
export function inputVerdict(c: Pick<Counters, "down" | "move">): { ok: boolean; text: string } {
  if (c.move === 0 && c.down === 0) {
    return {
      ok: false,
      text: "No pointer events have reached the stage yet. Click once on the canvas — if these counters stay at 0, something is covering the canvas or the page is not focused.",
    };
  }
  if (c.down === 0) {
    return { ok: false, text: `Pointer movement works (${c.move}) but no click has been registered — press and release on the canvas.` };
  }
  return {
    ok: true,
    text: `Input reaches the canvas: ${c.down} press, ${c.move} move, and every tool click is processed. If a tool still does nothing, check the layer (locked/hidden) and the frame (no editable keyframe).`,
  };
}

export interface ReportInput {
  checks: readonly Check[];
  verdict: { ok: boolean; text: string };
  counters: Counters;
  doc: string;
  entries: readonly LogEntry[];
  ua: string;
}

/** Plain-text report — pasteable into a bug report, no browser APIs used. */
export function formatReport(o: ReportInput): string {
  const lines: string[] = [];
  const time = new Date().toISOString();
  lines.push(`Animation Studio diagnostics — ${time}`);
  lines.push(`agent: ${o.ua}`);
  lines.push("");
  lines.push(`input: ${o.verdict.ok ? "OK" : "NO INPUT"} — ${o.verdict.text}`);
  lines.push(
    `counters: down=${o.counters.down} move=${o.counters.move} up=${o.counters.up} tools=${o.counters.tools} gestures=${o.counters.gestures}`,
  );
  lines.push(`last pointer: ${o.counters.lastPointer} | last tool/gesture: ${o.counters.lastTool} | last error: ${o.counters.lastError || "none"}`);
  lines.push(`document: ${o.doc}`);
  lines.push("");
  lines.push("capabilities:");
  for (const c of o.checks) {
    lines.push(`  ${c.ok ? "ok  " : c.required ? "MISS" : "gap "} ${c.name} — ${c.detail}`);
  }
  const blocking = blockingChecks(o.checks);
  lines.push("");
  lines.push(blocking.length ? `blocking problems: ${blocking.map((c) => c.name).join(", ")}` : "blocking problems: none");
  lines.push("");
  lines.push(`event log (${o.entries.length}):`);
  for (const e of o.entries) {
    const t = new Date(e.at).toISOString().slice(11, 23);
    lines.push(`  ${t} ${e.level.toUpperCase().padEnd(5)} ${e.source}: ${e.msg}`);
  }
  return lines.join("\n");
}

// ------------------------------------------------------------------ global handlers
let installed = false;

/**
 * Captures uncaught errors and rejections into the log. Idempotent, and never throws —
 * diagnostics must not be able to break the editor it is diagnosing.
 */
export function installGlobalHandlers(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as {
    addEventListener?: (t: string, fn: (e: unknown) => void) => void;
  };
  const record = (level: Level) => (e: unknown) => {
    const err = e as { message?: string; reason?: { message?: string; stack?: string }; error?: { stack?: string } };
    const msg = err?.reason?.stack || err?.reason?.message || err?.error?.stack || err?.message || String(e);
    counters.lastError = String(msg).slice(0, 300);
    diagLog.push(level, "window", msg);
  };
  try {
    g.addEventListener?.("error", record("error"));
    g.addEventListener?.("unhandledrejection", record("error"));
    diagLog.info("boot", `diagnostics attached · ${new Date().toISOString()}`);
  } catch {
    /* ignore */
  }
}
