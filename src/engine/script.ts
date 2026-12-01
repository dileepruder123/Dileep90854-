// Isolated user-script runner.
//
// Boundary (honest, documented in-app): user code runs inside a `Function`
// scope with a frozen API object — it cannot reach the editor's store,
// document, or DOM directly. It is NOT a hard security sandbox: synchronous
// JS cannot be interrupted, so scripts must be trusted (they are the user's
// own code). Never run untrusted scripts through this.

export interface ScriptApi {
  play: () => void;
  stop: () => void;
  gotoFrame: (n: number) => void; // 1-based
  gotoLabel: (label: string) => void;
  setVar: (name: string, value: unknown) => void;
  getVar: (name: string) => unknown;
  setProp: (instanceName: string, prop: string, value: number | string) => void;
  log: (...args: unknown[]) => void;
}

export interface ScriptResult {
  ok: boolean;
  error?: string;
  logs: string[];
}

const vars = new Map<string, unknown>();

export function runScript(code: string, api: Partial<ScriptApi> = {}): ScriptResult {
  const logs: string[] = [];
  const frozen: ScriptApi = Object.freeze({
    play: api.play ?? (() => {}),
    stop: api.stop ?? (() => {}),
    gotoFrame: api.gotoFrame ?? (() => {}),
    gotoLabel: api.gotoLabel ?? (() => {}),
    setVar: (n: string, v: unknown) => { vars.set(n, v); },
    getVar: (n: string) => vars.get(n),
    setProp: api.setProp ?? (() => {}),
    log: (...args: unknown[]) => { logs.push(args.map(String).join(" ")); },
  });
  try {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const fn = new Function("api", `"use strict";\n${code}`);
    fn(frozen);
    return { ok: true, logs };
  } catch (e) {
    return { ok: false, error: (e as Error).message, logs };
  }
}

/** Very small syntax sanity check (balanced braces/parens) for the editor. */
export function checkSyntax(code: string): string | null {
  const pairs: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
  const stack: string[] = [];
  let inStr: string | null = null;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (pairs[ch]) stack.push(ch);
    else if (Object.values(pairs).includes(ch)) {
      const open = stack.pop();
      if (!open || pairs[open] !== ch) return `Unbalanced "${ch}" at character ${i}`;
    }
  }
  if (inStr) return "Unterminated string literal";
  if (stack.length) return `Unclosed "${stack[stack.length - 1]}"`;
  return null;
}
