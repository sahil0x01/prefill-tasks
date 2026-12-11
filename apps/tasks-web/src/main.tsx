import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";
import { App } from "./App";
import { applyTheme } from "./theme";
import { Crashed } from "./Crashed";
import { report, startReporting } from "./report";
import { installLongPress, registerServiceWorker } from "./device";

applyTheme();
startReporting();
installLongPress();
registerServiceWorker();

// React reports render errors here, not to window.onerror.
createRoot(document.getElementById("root")!, {
  onUncaughtError: (error) => void report("render", error),
}).render(
  <StrictMode>
    <Crashed>
      <App />
    </Crashed>
  </StrictMode>,
);
