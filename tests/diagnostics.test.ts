import assert from "node:assert/strict";
import test from "node:test";
import {
  EventLog, blockingChecks, capabilityChecks, counters, formatReport, inputVerdict, LOG_LIMIT,
  type Check, type Counters, type Probe,
} from "../src/diagnostics";

const probe = (over: Partial<{ has: string[]; canvas2d: boolean; dpr: number }> = {}): Probe => {
  const names = new Set(
    over.has ?? ["PointerEvent", "ResizeObserver", "requestAnimationFrame", "structuredClone", "matchMedia", "Path2D", "localStorage"],
  );
  return {
    has: (n) => names.has(n),
    canvas2d: over.canvas2d ?? true,
    dpr: over.dpr ?? 2,
    ua: "test-agent",
  };
};

test("diagnostics: a healthy browser has no blocking checks", () => {
  const checks = capabilityChecks(probe());
  assert.equal(blockingChecks(checks).length, 0);
  assert.ok(checks.every((c) => typeof c.name === "string" && typeof c.detail === "string"));
  // Optional gaps are reported but never block.
  const noRecorder = capabilityChecks(probe({ has: ["PointerEvent", "ResizeObserver", "requestAnimationFrame", "structuredClone"] }));
  assert.deepEqual(blockingChecks(noRecorder), []);
  assert.ok(noRecorder.some((c) => c.name === "MediaRecorder" && !c.ok && !c.required));
});

test("diagnostics: missing pointer support is blocking", () => {
  const checks = capabilityChecks(probe({ has: ["ResizeObserver", "requestAnimationFrame", "structuredClone"] }));
  const blocking = blockingChecks(checks).map((c) => c.name);
  assert.deepEqual(blocking.sort(), ["PointerEvent"]);
  assert.equal(capabilityChecks(probe({ canvas2d: false })).find((c) => c.name === "Canvas 2D")?.ok, false);
});

test("diagnostics: the event log keeps order, caps its size and notifies subscribers", () => {
  const log = new EventLog(5);
  let calls = 0;
  const off = log.subscribe(() => calls++);
  for (let i = 0; i < 12; i++) log.info("test", `event ${i}`);
  assert.equal(log.list().length, 5);
  assert.equal(log.list()[4].msg, "event 11");
  assert.equal(log.recent(2)[0].msg, "event 11", "recent() is newest-first");
  assert.equal(calls, 12);
  off();
  log.warn("test", "after unsubscribe");
  assert.equal(calls, 12);
  log.clear();
  assert.equal(log.list().length, 0);
  assert.equal(LOG_LIMIT, 200);
});

test("diagnostics: levels are preserved and long messages truncated", () => {
  const log = new EventLog();
  log.error("stage", "x".repeat(2000));
  log.warn("stage", "careful");
  assert.equal(log.list()[0].level, "error");
  assert.ok(log.list()[0].msg.length <= 600);
  assert.equal(log.list()[1].level, "warn");
});

test("diagnostics: the input verdict distinguishes 'no input' from 'refused edit'", () => {
  assert.equal(inputVerdict({ down: 0, move: 0 }).ok, false);
  assert.match(inputVerdict({ down: 0, move: 0 }).text, /No pointer events/);
  assert.equal(inputVerdict({ down: 0, move: 40 }).ok, false);
  assert.match(inputVerdict({ down: 0, move: 40 }).text, /no click/);
  const ok = inputVerdict({ down: 3, move: 120 });
  assert.equal(ok.ok, true);
  assert.match(ok.text, /layer/);
});

test("diagnostics: the report names counters, capabilities and log entries", () => {
  const c: Counters = { ...counters, down: 4, move: 90, up: 4, tools: 2, gestures: 1, lastPointer: "mouse @ 10,20", lastTool: "rect", lastError: "" };
  const checks: Check[] = [
    { name: "Canvas 2D", ok: true, required: true, detail: "stage" },
    { name: "MediaRecorder", ok: false, required: false, detail: "webm" },
  ];
  const log = new EventLog();
  log.info("tool", "rect");
  log.warn("edit", "Layer “BG” is locked");
  const text = formatReport({
    checks,
    verdict: inputVerdict(c),
    counters: c,
    doc: "Demo · 800×500 · 2 layer(s) · frame 3",
    entries: log.list(),
    ua: "test-agent",
  });
  assert.match(text, /Animation Studio diagnostics/);
  assert.match(text, /down=4 move=90/);
  assert.match(text, /input: OK/);
  assert.match(text, /ok   Canvas 2D/);
  assert.match(text, /gap  MediaRecorder/);
  assert.match(text, /Layer “BG” is locked/);
  assert.match(text, /blocking problems: none/);
});

test("diagnostics: the report flags blocking problems by name", () => {
  const text = formatReport({
    checks: [{ name: "PointerEvent", ok: false, required: true, detail: "no input" }],
    verdict: inputVerdict({ down: 0, move: 0 }),
    counters: { ...counters, down: 0, move: 0 },
    doc: "untitled",
    entries: [],
    ua: "ua",
  });
  assert.match(text, /MISS PointerEvent/);
  assert.match(text, /blocking problems: PointerEvent/);
});
