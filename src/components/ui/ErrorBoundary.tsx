/**
 * Top-level error boundary: a render crash must never leave a white
 * screen again (issue #82 — "clicking on spell error shows a blank
 * screen"). The app had no boundary anywhere, so any thrown render took
 * the whole tree down silently; this catches it, shows what happened,
 * and offers a reload — saved writing lives on disk, not in this tree.
 *
 * The fallback uses the standalone `translate()` because class
 * components cannot consume the i18n hook.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { translate } from "../../lib/i18n";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the full detail in the console for bug reports; the fallback
    // shows the message itself.
    console.error("Skribsto render error:", error, info.componentStack);
  }

  private reload = () => {
    window.location.reload();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex min-h-screen items-center justify-center bg-surface p-6"
      >
        <div className="w-full max-w-lg rounded-panel border border-edge bg-layer p-6 shadow-panel">
          <p className="label-caps text-danger">{translate("errorBoundary.title")}</p>
          <p className="mt-2 font-serif text-lg text-ink">
            {translate("errorBoundary.hint")}
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded bg-layer-2 p-2 font-mono text-[11px] leading-4 text-muted">
            {error.message || String(error)}
          </pre>
          <button
            type="button"
            className="btn-primary mt-4"
            onClick={this.reload}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
            <span className="ml-1.5">{translate("errorBoundary.reload")}</span>
          </button>
        </div>
      </div>
    );
  }
}
