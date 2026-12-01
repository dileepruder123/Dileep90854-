import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { diagLog, installGlobalHandlers } from "./diagnostics";

installGlobalHandlers();

/**
 * React unmounts the whole tree when a render throws, which looks exactly like "the page
 * opened but nothing works". This boundary keeps the failure on screen together with the
 * message, the stack and the diagnostics log, instead of leaving an empty page.
 */
class CrashScreen extends Component<{ children: ReactNode }, { error: Error | null; stack: string }> {
  state = { error: null as Error | null, stack: "" };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    diagLog.error("render", `${error.message}\n${error.stack ?? ""}\n${info.componentStack ?? ""}`);
    this.setState({ stack: info.componentStack ?? "" });
  }

  private copy = () => {
    const { error, stack } = this.state;
    const text = [
      "Animation Studio crash",
      `message: ${error?.message}`,
      `stack: ${error?.stack ?? "—"}`,
      `component stack: ${stack || "—"}`,
      "",
      ...diagLog.list().map((e) => `${new Date(e.at).toISOString()} ${e.level} ${e.source}: ${e.msg}`),
    ].join("\n");
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  render() {
    const { error, stack } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-full flex-col gap-3 overflow-auto bg-[#14161c] p-6 text-[12px] text-ink-200">
        <h1 className="text-[15px] font-semibold text-red-300">The editor hit an error</h1>
        <p className="text-ink-300">
          This screen replaces the blank page React would otherwise leave behind. Your last autosave is kept — reload to
          recover it.
        </p>
        <pre className="max-h-64 overflow-auto rounded border border-ink-700 bg-ink-900 p-3 font-mono text-[11px] text-red-200">
          {error.message}
          {"\n\n"}
          {error.stack}
          {stack ? `\n\ncomponents:${stack}` : ""}
        </pre>
        <pre className="max-h-64 overflow-auto rounded border border-ink-700 bg-ink-900 p-3 font-mono text-[10px] text-ink-400">
          {diagLog.list().slice(-40).map((e) => `${new Date(e.at).toLocaleTimeString()} ${e.level} ${e.source}: ${e.msg}`).join("\n")}
        </pre>
        <div className="flex gap-2">
          <button onClick={() => location.reload()} className="rounded bg-accent px-3 py-1.5 text-[12px] font-semibold text-white">
            Reload
          </button>
          <button onClick={this.copy} className="rounded border border-ink-600 px-3 py-1.5 text-[12px] text-ink-200">
            Copy crash report
          </button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CrashScreen>
      <App />
    </CrashScreen>
  </StrictMode>
);
