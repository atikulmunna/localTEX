import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/newsreader/400.css";
import "@fontsource/newsreader/400-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import "pdfjs-dist/web/pdf_viewer.css";
import "./styles.css";
import "./mac.css";
import App from "./App";
import { mac } from "./platform";

if (mac) {
  const root = document.documentElement;
  root.dataset.platform = "macos";
  const showActive = () => root.toggleAttribute("data-inactive", !document.hasFocus());
  window.addEventListener("focus", showActive);
  window.addEventListener("blur", showActive);
  const solid = window.matchMedia("(prefers-reduced-transparency: reduce)");
  const showSolid = () => root.toggleAttribute("data-solid", solid.matches);
  solid.addEventListener("change", showSolid);
  showSolid();
  // The web view's own menu offers "Reload", which would throw away the workspace.
  document.addEventListener("contextmenu", (e) => {
    const text = "input, textarea, .cm-editor, .compiler-log, pre, .textLayer";
    if (!(e.target as Element).closest?.(text)) e.preventDefault();
  });
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string }
> {
  state = { error: "" };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <main className="fatal-error">
        <h1>Let’s get your workspace back.</h1>
        <p>
          localTEX encountered a problem. Your saved files are safe in their
          folder.
        </p>
        <pre>{this.state.error}</pre>
        <button
          className="button primary"
          onClick={() => window.location.reload()}
        >
          Reopen localTEX
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
