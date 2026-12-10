// Ownership: Theme context — dark / light / match system appearance (stored as light / dark / system), live Reduce Motion,
// Reduce Transparency (iOS setting; web `prefers-reduced-transparency`), Increase Contrast, and on the web whether
// `backdrop-filter` exists at all (the three bars fall back to `chrome.barSolid`).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, useColorScheme } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { readLaunchParams } from "../lib/launchParams";
import { readItem, writeItem } from "../lib/storage";
import { THEMES, THEMES_HIGH_CONTRAST, type Theme, type ThemeMode } from "./theme";

export type AppearancePref = "system" | "dark" | "light";

type ThemeContextValue = {
  theme: Theme;
  appearance: AppearancePref;
  setAppearance: (pref: AppearancePref) => void;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  /** The system's Increase Contrast (iOS "Increase Contrast", web `prefers-contrast: more`). */
  increaseContrast: boolean;
  /** Web only: the browser has no `backdrop-filter` (the bars become solid). */
  noBackdrop: boolean;
  /** Web only: a mouse or trackpad can hover (`(hover: hover) and (pointer: fine)`). False on a phone, where the hover bar is never mounted. */
  canHover: boolean;
};

/** The pointer that can rest on a slip without touching it: only then does the web build mount the hover bar. */
export const CAN_HOVER_QUERY = "(hover: hover) and (pointer: fine)";

/** Web: does this browser draw `backdrop-filter` (either spelling)? Always true off the web. */
export function supportsBackdrop(): boolean {
  if (Platform.OS !== "web") return true;
  const css = (globalThis as { CSS?: { supports?: (p: string, v: string) => boolean } }).CSS;
  if (!css?.supports) return true;
  return css.supports("backdrop-filter", "blur(1px)") || css.supports("-webkit-backdrop-filter", "blur(1px)");
}

/** Follows a media query on the web (false elsewhere or without matchMedia). */
export function useMediaQuery(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const q = window.matchMedia(query);
    setOn(q.matches);
    const change = (e: MediaQueryListEvent) => setOn(e.matches);
    q.addEventListener("change", change);
    return () => q.removeEventListener("change", change);
  }, [query]);
  return on;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const PREF_KEY = "parley.appearance";

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  // Reanimated's hook only reads the setting once; the listener below keeps it live while the app runs.
  const [reduceMotion, setReduceMotion] = useState(useReducedMotion());
  const [appearance, setAppearanceState] = useState<AppearancePref>(() => {
    const forced = readLaunchParams().theme;
    return forced ?? "system";
  });
  const [reduceTransparencyIos, setReduceTransparency] = useState(false);
  const [increaseContrastIos, setIncreaseContrast] = useState(false);
  const reduceTransparencyWeb = useMediaQuery("(prefers-reduced-transparency: reduce)");
  const increaseContrastWeb = useMediaQuery("(prefers-contrast: more)");
  const reduceTransparency = reduceTransparencyIos || reduceTransparencyWeb;
  const increaseContrast = increaseContrastIos || increaseContrastWeb;
  const [noBackdropNative] = useState(() => !supportsBackdrop());
  const noBackdrop = noBackdropNative;
  const canHover = useMediaQuery(CAN_HOVER_QUERY);

  useEffect(() => {
    if (readLaunchParams().theme) return;
    readItem(PREF_KEY)
      .then((v) => {
        if (v === "dark" || v === "light" || v === "system") setAppearanceState(v);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then(setReduceTransparency)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceTransparencyChanged", setReduceTransparency);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    AccessibilityInfo.isDarkerSystemColorsEnabled()
      .then(setIncreaseContrast)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("darkerSystemColorsChanged", setIncreaseContrast);
    return () => sub.remove();
  }, []);

  const setAppearance = useCallback((pref: AppearancePref) => {
    setAppearanceState(pref);
    writeItem(PREF_KEY, pref).catch(() => undefined);
  }, []);

  const mode: ThemeMode = appearance === "system" ? (system === "dark" ? "dark" : "light") : appearance;
  const theme = (increaseContrast ? THEMES_HIGH_CONTRAST : THEMES)[mode];

  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.body.style.backgroundColor = theme.c.ground;
      document.documentElement.style.backgroundColor = theme.c.ground;
      document.documentElement.style.colorScheme = theme.isDark ? "dark" : "light";
    }
  }, [theme, mode]);

  const value = useMemo(
    () => ({ theme, appearance, setAppearance, reduceMotion, reduceTransparency, increaseContrast, noBackdrop, canHover }),
    [theme, appearance, setAppearance, reduceMotion, reduceTransparency, increaseContrast, noBackdrop, canHover],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Draws its children in one palette whatever the app's: the report hero is dark in both themes. */
export function ThemeScope({ mode, children }: { mode: ThemeMode; children: ReactNode }) {
  const ctx = useThemeContext();
  const theme = (ctx.increaseContrast ? THEMES_HIGH_CONTRAST : THEMES)[mode];
  const value = useMemo(() => ({ ...ctx, theme }), [ctx, theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useThemeContext outside ThemeProvider");
  return ctx;
}

export function useTheme(): Theme {
  return useThemeContext().theme;
}

export function useMotionPrefs(): { reduceMotion: boolean; reduceTransparency: boolean } {
  const { reduceMotion, reduceTransparency } = useThemeContext();
  return { reduceMotion, reduceTransparency };
}

/** Can the pointer hover? Read once here, not per row (the hover bar is mounted only when it can). */
export function useCanHover(): boolean {
  return useThemeContext().canHover;
}

/** Is a blurred bar allowed? Not under Reduce Transparency, not with Increase Contrast, not without `backdrop-filter`. */
export function useBarBlur(): boolean {
  const { reduceTransparency, increaseContrast, noBackdrop } = useThemeContext();
  return !(reduceTransparency || increaseContrast || noBackdrop);
}
