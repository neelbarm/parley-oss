// Ownership: resolves Appearance (system/dark/light) and optional ?theme=day|night to v4 data-theme and native window background.
import { useEffect } from "react";
import { setWindowTheme } from "../platform/native";
import { isDemo } from "./config";
import { useUi } from "./uiStore";

function queryThemeOverride(): "day" | "night" | null {
  if (!isDemo()) return null;
  try {
    const q = new URLSearchParams(window.location.search).get("theme");
    if (q === "night" || q === "dark") return "night";
    if (q === "day" || q === "light") return "day";
  } catch {
    /* ignore */
  }
  return null;
}

export function useTheme(): void {
  const appearance = useUi((u) => u.appearance);
  useEffect(() => {
    const mql = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const override = queryThemeOverride();
      if (override) {
        document.documentElement.dataset.theme = override;
        void setWindowTheme(override === "day" ? "light" : "dark").catch(() => undefined);
        return;
      }
      if (appearance === "system") {
        delete document.documentElement.dataset.theme;
        void setWindowTheme(mql.matches ? "light" : "dark").catch(() => undefined);
        return;
      }
      const v4 = appearance === "light" ? "day" : "night";
      document.documentElement.dataset.theme = v4;
      void setWindowTheme(appearance).catch(() => undefined);
    };
    apply();
    mql.addEventListener("change", apply);
    return () => mql.removeEventListener("change", apply);
  }, [appearance]);
}
