import { Component, type ReactNode } from "react";
import { report } from "./report";

/** If a screen breaks, say so plainly instead of leaving a blank page. Your tasks are not touched. */
export class Crashed extends Component<{ children: ReactNode }, { code?: string; broke: boolean }> {
  state: { code?: string; broke: boolean } = { broke: false };

  static getDerivedStateFromError() {
    return { broke: true };
  }

  componentDidCatch(error: unknown) {
    void report("render", error).then((code) => code && this.setState({ code }));
  }

  render() {
    if (!this.state.broke) return this.props.children;
    return (
      <main className="grid min-h-dvh place-items-center bg-paper p-6 text-ink">
        <div className="max-w-sm">
          <h1 className="m-0 text-[22px] font-semibold">Something broke on this screen</h1>
          <p className="mt-2 text-[14px] text-muted">Your tasks are safe: they're encrypted and stored in this browser and on the server. Reload to carry on.</p>
          {this.state.code && <p className="font-mono text-[12px] text-muted">Report code {this.state.code.slice(0, 8)}</p>}
          <button type="button" onClick={() => location.reload()} className="mt-4 border border-ink px-3 py-1.5 text-[14px] font-medium hover:bg-ink hover:text-paper">
            Reload
          </button>
        </div>
      </main>
    );
  }
}
