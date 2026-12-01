import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, PlayCircle, RefreshCw, Sparkles, WifiOff } from "lucide-react";
import * as A from "../actions";
import {
  blockingChecks, capabilityChecks, counters, diagLog, formatReport, inputVerdict, runtimeProbe,
  type Check, type LogEntry,
} from "../diagnostics";
import { mkRect } from "../model/factory";
import { renderFrameToCanvas } from "../engine/render";
import { activeLayer, curLayers, getState, resolvedAll, toast, useStore } from "../store";
import { Btn, Row, cx } from "./common";

const Head = ({ children }: { children: React.ReactNode }) => (
  <div className="border-b border-ink-700 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">{children}</div>
);

const Chip = ({ ok, required, children }: { ok: boolean; required: boolean; children: React.ReactNode }) => (
  <span
    className={cx(
      "rounded px-1.5 py-0.5 text-[10px] font-semibold",
      ok ? "bg-emerald-500/15 text-emerald-300" : required ? "bg-red-500/20 text-red-300" : "bg-amber-500/15 text-amber-300",
    )}
  >
    {children}
  </span>
);

function useTicker(ms: number) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/**
 * Diagnostics panel.
 *
 * Answers the three questions that a blank-looking editor raises: does the browser
 * support what the build needs, do pointer events actually reach the canvas, and what
 * did the app refuse to do (locked layer, no keyframe, failed render)? The report is
 * copyable so a bug can be described without opening devtools.
 */
export function DiagnosticsPanel() {
  useTicker(600);
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame);
  const tool = useStore((s) => s.tool);
  const selCount = useStore((s) => s.selIds.length);
  const [logTick, setLogTick] = useState(0);
  const [test, setTest] = useState<string>("");

  useEffect(() => diagLog.subscribe(() => setLogTick((n) => n + 1)), []);

  const probe = useMemo(() => runtimeProbe(), []);
  const checks: Check[] = useMemo(() => capabilityChecks(probe), [probe]);
  const blocking = blockingChecks(checks);
  const verdict = inputVerdict(counters);
  const layer = activeLayer();
  const objectsAtFrame = useMemo(() => resolvedAll().length, [doc, frame, logTick]);

  const docLine = `${doc.name} · ${doc.w}×${doc.h} · ${curLayers().length} layer(s) · frame ${frame + 1} · tool ${tool} · ${selCount} selected`;

  function report(): string {
    return formatReport({
      checks,
      verdict,
      counters,
      doc: docLine,
      entries: diagLog.list(),
      ua: probe.ua,
    });
  }

  async function copyReport() {
    const text = report();
    try {
      await navigator.clipboard.writeText(text);
      toast("Diagnostics report copied");
    } catch {
      // Clipboard needs a secure context (https/localhost); fall back to a prompt-free download.
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "animation-studio-diagnostics.txt";
      a.click();
      URL.revokeObjectURL(url);
      toast("Report downloaded (clipboard unavailable on this page)");
    }
  }

  /** Renders the current frame through the real renderer and counts painted pixels. */
  function runRenderTest() {
    const s = getState();
    const t0 = performance.now();
    try {
      const c = renderFrameToCanvas(s.doc, s.frame, 1, { transparent: false });
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("no 2D context");
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let painted = 0;
      let sampled = 0;
      for (let i = 0; i < data.length; i += 4 * 13) {
        sampled++;
        if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) painted++;
      }
      const ms = Math.round(performance.now() - t0);
      const msg = `${c.width}×${c.height} rendered in ${ms} ms · ${painted}/${sampled} sampled pixels differ from the background`;
      setTest(msg);
      diagLog.info("render-test", msg);
      toast("Render OK");
    } catch (e) {
      const msg = "render failed: " + (e as Error).message;
      setTest(msg);
      diagLog.error("render-test", msg);
      toast("Render failed");
    }
  }

  /** Adds a rectangle through the model path — proves editing works without pointer input. */
  function insertTestRect() {
    beginDiagGesture();
    A.addObjects([mkRect(60, 60, 140, 90, { fill: "#4f80ff" })], "Diagnostic rect");
    diagLog.info("edit-test", "inserted a rectangle through actions.addObjects");
    toast("Test rectangle added");
  }

  const recent: LogEntry[] = diagLog.recent(40);

  return (
    <div className="flex h-full min-h-0 flex-col text-[11px] text-ink-200">
      <Head>Diagnostics</Head>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {/* verdict ------------------------------------------------------------- */}
        <div className={cx("flex items-start gap-1.5 rounded border p-2 leading-relaxed", verdict.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-amber-500/40 bg-amber-500/10")}>
          {verdict.ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-400" /> : <WifiOff size={13} className="mt-0.5 shrink-0 text-amber-400" />}
          <span>{verdict.text}</span>
        </div>

        {blocking.length > 0 && (
          <div className="flex items-start gap-1.5 rounded border border-red-500/40 bg-red-500/10 p-2 leading-relaxed">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-red-400" />
            <span>
              This browser is missing {blocking.map((c) => c.name).join(", ")} — the editor cannot work here. Use a current Chrome,
              Edge, Firefox or Safari.
            </span>
          </div>
        )}

        {/* live counters ------------------------------------------------------- */}
        <div className="grid grid-cols-2 gap-1">
          {[
            ["presses", counters.down],
            ["moves", counters.move],
            ["releases", counters.up],
            ["tools used", counters.tools],
            ["gestures", counters.gestures],
            ["objects at frame", objectsAtFrame],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded bg-ink-850 px-2 py-1">
              <div className="text-[9px] uppercase tracking-wide text-ink-400">{label}</div>
              <div className="tabular-nums text-[12px] font-semibold text-ink-100">{String(value)}</div>
            </div>
          ))}
        </div>

        <div className="space-y-0.5 rounded bg-ink-850 p-2 text-[10px] leading-relaxed text-ink-300">
          <div>last pointer: <span className="text-ink-100">{counters.lastPointer}</span></div>
          <div>last tool / gesture: <span className="text-ink-100">{counters.lastTool}</span></div>
          <div>
            active layer: <span className="text-ink-100">{layer ? `${layer.name}${layer.locked ? " · locked" : ""}${layer.visible ? "" : " · hidden"}` : "none"}</span>
          </div>
          {counters.lastError && <div className="text-red-300">last error: {counters.lastError}</div>}
        </div>

        {/* capability checks --------------------------------------------------- */}
        <div>
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-400">Browser capabilities</div>
          <div className="space-y-0.5">
            {checks.map((c) => (
              <div key={c.name} className="flex items-center justify-between gap-2 rounded bg-ink-850 px-2 py-1">
                <span className="truncate text-ink-200">{c.name}</span>
                <Chip ok={c.ok} required={c.required}>{c.ok ? "ok" : c.required ? "missing" : "limited"}</Chip>
              </div>
            ))}
          </div>
        </div>

        {/* self tests ---------------------------------------------------------- */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-400">Self tests</div>
          <Row>
            <Btn onClick={runRenderTest} title="Render the current frame through the real renderer">
              <PlayCircle size={12} /> Render frame
            </Btn>
            <Btn onClick={insertTestRect} title="Insert a rectangle through the model, without pointer input">
              <Sparkles size={12} /> Insert rect
            </Btn>
          </Row>
          {test && <div className="rounded bg-ink-850 p-2 text-[10px] leading-relaxed text-ink-300">{test}</div>}
        </div>

        {/* event log ----------------------------------------------------------- */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-400">Event log ({diagLog.list().length})</span>
            <div className="flex gap-1">
              <Btn onClick={copyReport} title="Copy the full report to the clipboard">
                <Copy size={12} /> Report
              </Btn>
              <Btn
                onClick={() => {
                  diagLog.clear();
                  counters.lastError = "";
                  setTest("");
                }}
                title="Clear the log and the self-test result"
              >
                Clear
              </Btn>
            </div>
          </div>
          <div className="max-h-52 space-y-0.5 overflow-auto rounded bg-ink-850 p-1 font-mono text-[10px] leading-snug">
            {recent.length === 0 && <div className="p-1 text-ink-500">no events yet</div>}
            {recent.map((e, i) => (
              <div
                key={`${e.at}-${i}`}
                className={cx("truncate", e.level === "error" ? "text-red-300" : e.level === "warn" ? "text-amber-300" : "text-ink-400")}
                title={`${new Date(e.at).toLocaleTimeString()} ${e.source}: ${e.msg}`}
              >
                <span className="text-ink-500">{new Date(e.at).toLocaleTimeString().slice(0, 8)} </span>
                {e.source}: {e.msg}
              </div>
            ))}
          </div>
        </div>

        <Row>
          <Btn onClick={() => location.reload()} title="Reload the page (keeps the autosaved document)">
            <RefreshCw size={12} /> Reload
          </Btn>
        </Row>
        <p className="rounded bg-ink-850 p-2 text-[10px] leading-relaxed text-ink-400">
          Tip: if presses stay at 0 while you click the stage, something is between the pointer and the canvas (a browser
          extension, a sticky overlay, or the page is inside an iframe that is not focused). If presses count but a tool does
          nothing, the log names the reason — usually a locked/hidden layer or a frame without an editable keyframe (press F6).
        </p>
      </div>
    </div>
  );
}

/** Wraps the model edit in the store's gesture/undo protocol without importing it twice. */
function beginDiagGesture() {
  A.beginGesture();
}
