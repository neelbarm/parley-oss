// Ownership: The demo strip (B10 UI review; HANDOFF backlog 2026-12-09, after the owner accepted two results in demo data without knowing it).
// While the app runs on demo data (`mode.kind === "demo"`: no paired session, the stored `parley:demo` flag, or the preview's `?demo=1`) every
// screen, sheets included, starts with one opaque strip in Parley's own words: "Demo — nothing here reaches your agents." and "Pair this device",
// which leaves the demo for the paired session or for pairing. The root Stack mounts it per route through `screenLayout`, so a native sheet
// carries it too. The strip takes the top safe-area inset and the screen under it is told it has none, so nothing pads for the status bar twice
// and no screen's own top bar is covered. A paired session draws nothing extra. No agent text is ever in it.
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppMode } from "../data/AppMode";
import { useTheme } from "../theme/ThemeProvider";
import { Icon } from "./icons/Icon";
import { PressableScale } from "./ui/PressableScale";
import { Txt } from "./ui/Txt";

export const DEMO_STRIP_TEXT = "Demo — nothing here reaches your agents.";

export function DemoStrip({ topInset }: { topInset: number }) {
  const t = useTheme();
  const router = useRouter();
  const { leaveDemo } = useAppMode();
  const pair = () => {
    void leaveDemo().then((to) => router.replace(to === "live" ? "/" : "/pair"));
  };
  return (
    <View
      testID="demo-strip"
      // v7: an amber-tinted strip (the warning hue as a glyph and a 13% ground) over the opaque ground, one real 1 px line below; words in ink 1.
      style={{ paddingTop: topInset, backgroundColor: t.c.barSolid, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}
    >
      <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 16, paddingRight: 8, backgroundColor: t.c.warningTint }}>
        <View accessible accessibilityRole="text" accessibilityLabel={DEMO_STRIP_TEXT} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="alert" size={16} color={t.c.warning} />
          <Txt testID="demo-strip-text" variant="label" tone="ink1" style={{ flex: 1 }}>
            {DEMO_STRIP_TEXT}
          </Txt>
        </View>
        <PressableScale
          testID="demo-strip-pair"
          accessibilityRole="button"
          accessibilityLabel="Pair this device"
          accessibilityHint="Leaves the demo. Nothing you did in it is kept."
          onPress={pair}
          visualSize={{ height: 44 }}
          pressedStyle={{ opacity: 0.6 }}
          style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
        >
          <Txt variant="labelStrong" color={t.c.warning} numberOfLines={1}>
            Pair this device
          </Txt>
        </PressableScale>
      </View>
    </View>
  );
}

/**
 * One route's frame: in the demo, the strip on top and the screen under it with no top inset of its own; otherwise the screen alone. An iPhone
 * form sheet is not under the status bar, so there the strip pads 8, as the sheets' own bars do.
 */
export function DemoFrame({ children, sheet = false }: { children: ReactNode; sheet?: boolean }) {
  const { mode } = useAppMode();
  const insets = useSafeAreaInsets();
  if (mode.kind !== "demo") return <>{children}</>;
  return (
    <View style={{ flex: 1 }}>
      <DemoStrip topInset={sheet ? 8 : insets.top} />
      <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0 }}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

/** The root Stack's `screenLayout`: every route, pushed or presented as a sheet, is drawn inside `DemoFrame`. */
export function demoScreenLayout({ children, options }: { children: ReactNode; options?: { presentation?: string } }) {
  return <DemoFrame sheet={Platform.OS === "ios" && options?.presentation === "formSheet"}>{children}</DemoFrame>;
}
