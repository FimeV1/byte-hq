import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { App } from "./App";
import { pinViewport } from "./viewport";
import { applyTheme } from "./ui";

applyTheme();
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyTheme());
/** A crash while drawing the page used to leave a blank window with no clue: show what broke and a way out. */
class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fatal">
        <b>HQ hit a bug while drawing this page.</b>
        <code>{this.state.error.message}</code>
        <button type="button" className="btn primary" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(<Crash><App /></Crash>);
pinViewport();

// The service worker only shows phone notifications (see public/sw.js); it caches nothing.
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
