// Ownership: Sheet scaffold — solid, no glass, no shadow. iPhone: the formSheet is surface 1 and the system draws
// the grabber. Web: the route is a transparent modal, so this draws the scrim (`chrome.scrim`, tap to close) over the screen
// beneath and the sheet itself: surface 1, radius 16 on the top corners, a 36 x 5 grabber 6 below the top edge, a 52 px head (the
// title in `headline`, an optional `caption` line under it, a small secondary "Done" at the right), 16 px gutters, 34 below.
// Lists sit straight on the sheet under hairlines; there are no inner panels.
import { useRouter } from "expo-router";
import { createContext, useContext, type ReactNode } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/ThemeProvider";
import { space } from "../../theme/theme";
import { Button } from "./Buttons";
import { Icon } from "../icons/Icon";
import { PressableScale } from "./PressableScale";
import { SheetShell } from "./SheetShell";
import { Txt } from "./Txt";

/** True inside the web route sheet. */
const WebShell = createContext(false);

export type SheetTally = { value: number; total: number; label: string };

type Props = {
  title: string;
  subtitle?: string;
  /** "3 of 4 agents connected": one tabular `caption` under the title. */
  tally?: SheetTally;
  /** Pushed screens: a back control ("All agents"). */
  back?: { label: string; onPress: () => void };
  /** Hero screens (agent setup) draw their own title below the nav row. */
  hideTitle?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  scroll?: boolean;
  /** Replaces what Done does (a sheet with unsaved edits asks first). */
  onDone?: () => void;
  /** A form that has its own Cancel in the footer keeps only that one way out (9.4): no Done in the head. */
  hideDone?: boolean;
};

/** How far below the top a web sheet starts, so the screen it came from shows above it under the scrim. */
export const WEB_SHEET_TOP = 52;

export function Sheet({ title, subtitle, tally, back, hideTitle, trailing, children, footer, scroll = true, onDone, hideDone }: Props) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const Body = scroll ? ScrollView : View;
  const done = onDone ?? (() => (router.canGoBack() ? router.back() : router.replace("/")));
  const native = Platform.OS === "ios";
  const web = Platform.OS === "web";
  const doneButton = hideDone ? null : <Button small label="Done" onPress={done} />;
  const inner = (
    <>
      {back ? (
        <View testID="sheet-nav" style={{ flexDirection: "row", alignItems: "center", height: 44, paddingHorizontal: 8, marginTop: native ? 8 : 0 }}>
          <PressableScale accessibilityLabel={back.label} onPress={back.onPress} style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 44, paddingHorizontal: 8 }}>
            <Icon name="chevron-left" size={18} color={t.c.ink2} />
            <Txt variant="label" tone="ink2">
              {back.label}
            </Txt>
          </PressableScale>
          <View style={{ flex: 1 }} />
          {trailing}
          {doneButton}
        </View>
      ) : null}
      {hideTitle ? null : (
        <View testID={back ? undefined : "sheet-head"} style={{ flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: space.gutter, gap: 10, marginTop: native && !back ? 8 : 0 }}>
          <View style={{ flex: 1 }}>
            <Txt variant="headline" accessibilityRole="header">
              {title}
            </Txt>
            {subtitle || tally ? (
              <Txt variant="caption" tone="ink3" tabularNums>
                {subtitle ?? (tally ? `${tally.value} of ${tally.total} ${tally.label}` : "")}
              </Txt>
            ) : null}
          </View>
          {back ? null : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {trailing}
              {doneButton}
            </View>
          )}
        </View>
      )}
      <Body style={{ flex: 1 }} contentContainerStyle={scroll ? { paddingHorizontal: space.gutter, paddingBottom: Math.max(insets.bottom, 0) + 34, gap: 16 } : undefined} keyboardShouldPersistTaps="handled">
        {children}
      </Body>
      {footer ? <View style={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 12, paddingTop: 8 }}>{footer}</View> : null}
    </>
  );
  if (web) {
    return (
      <WebShell.Provider value>
        <View testID="sheet-root" style={{ flex: 1, backgroundColor: "transparent" }}>
          <PressableScale accessibilityLabel="Close" onPress={done} pressedStyle={null} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.c.scrim }} />
          <SheetShell edgeToBottom style={{ position: "absolute", top: insets.top + WEB_SHEET_TOP, left: 0, right: 0, bottom: 0 }} panelStyle={{ flex: 1 }}>
            {inner}
          </SheetShell>
        </View>
      </WebShell.Provider>
    );
  }
  return (
    <View testID="sheet-root" style={{ flex: 1, backgroundColor: t.c.s1 }}>
      {inner}
    </View>
  );
}

/** A list on a sheet or the ground: no card, rows under hairlines (9.4, 8.7). Keeps its test id. */
export function Panel({ children, padded }: { children: ReactNode; padded?: boolean }) {
  return (
    <View testID="panel" style={{ paddingVertical: padded ? 16 : 0 }}>
      {children}
    </View>
  );
}

/** A group (8.7): a section label (`labelStrong` ink 2 over a hairline) and its rows, with `caption` ink 3 fine print below. */
export function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  const t = useTheme();
  void useContext(WebShell);
  return (
    <View>
      {title ? (
        <View style={{ paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
          <Txt variant="labelStrong" tone="ink2" accessibilityRole="header">
            {title}
          </Txt>
        </View>
      ) : null}
      <Panel>{children}</Panel>
      {footer ? (
        <Txt variant="caption" tone="ink3" style={{ marginTop: 10 }}>
          {footer}
        </Txt>
      ) : null}
    </View>
  );
}

/** A panel row: a hairline under it (none under the last), 48 minimum. */
export function Row({ children, last, minHeight = 48 }: { children: ReactNode; last?: boolean; minHeight?: number }) {
  const t = useTheme();
  return (
    <View style={{ minHeight, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}>
      {children}
    </View>
  );
}
