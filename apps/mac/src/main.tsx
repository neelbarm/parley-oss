// Ownership: webview entry — mounts the Parley Mac app.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import "./styles/index.css";
import { installDropGuard } from "./platform/dropGuard";
import { isTauri } from "./platform/native";

document.documentElement.dataset.native = String(isTauri);
installDropGuard();
document.addEventListener("visibilitychange", () => {
  document.documentElement.dataset.hidden = String(document.visibilityState === "hidden");
});

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
