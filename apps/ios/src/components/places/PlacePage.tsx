// Ownership: The page every tab body sits in: content starts 8 under the status bar with a 44 px row — the title in
// `display` and up to two 36 px icon buttons on surface 1 with the card edge — and scrolls under the flat glass tab bar. On
// scroll the title collapses into a glass navigation bar that shows it in `headline`. A line under the title (the date) is
// `callout` in ink 3.
import { useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { RefreshControl, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/ThemeProvider";
import { space } from "../../theme/theme";
import { type AnyIconName } from "../icons/Icon";
import { useNowPlayingShown } from "../room/NowPlaying";
import { Bar } from "../ui/Bar";
import { IconButton } from "../ui/Buttons";
import { Txt } from "../ui/Txt";
import { NOW_PLAYING_ROOM } from "./PlaceNowPlaying";
import { tabBarReserve } from "./tabBarMetrics";

/** A 36 px icon button on surface 1 with the card edge, beside a tab screen's title (8.2). */
export function RoundButton({ icon, label, onPress }: { icon: AnyIconName; label: string; onPress: () => void }) {
  return <IconButton icon={icon} label={label} raised onPress={onPress} />;
}

type Props = {
  title: string;
  /** The line under the title ("Tuesday, 8 December"), `callout` ink 3. */
  line?: string | null;
  right?: ReactNode;
  /** Content between the title and the first row (Chats' search field). */
  above?: ReactNode;
  children: ReactNode;
  scrollRef?: RefObject<ComponentRef<typeof ScrollView> | null>;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onScrollEndDrag?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onRefresh?: () => void;
  /** Extra bottom room. */
  extraBottom?: number;
  minContentHeight?: number;
  testID?: string;
  /** Kept for callers that rested a page with its search scrolled away; v6 pages always start at the title. */
  restOffset?: number;
  textRight?: boolean;
};

export function PlacePage({ title, line, right, above, children, scrollRef, onScroll, onScrollEndDrag, onRefresh, extraBottom = 0, minContentHeight, testID }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [collapsed, setCollapsed] = useState(false);
  const nowPlaying = useNowPlayingShown();
  const offset = useRef(0);
  return (
    <View testID={testID} style={{ flex: 1, backgroundColor: t.c.ground }}>
      <ScrollView
        ref={scrollRef}
        onScroll={(e) => {
          offset.current = e.nativeEvent.contentOffset.y;
          const next = offset.current > 40;
          if (next !== collapsed) setCollapsed(next);
          onScroll?.(e);
        }}
        onScrollEndDrag={onScrollEndDrag}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={false} onRefresh={onRefresh} tintColor={t.c.ink3} /> : undefined}
        contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: space.gutter, paddingBottom: tabBarReserve(insets.bottom, extraBottom + (nowPlaying ? NOW_PLAYING_ROOM : 0)), ...(minContentHeight ? { minHeight: minContentHeight } : null) }}
      >
        <View testID="place-bar" style={{ height: 44, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt variant="display" accessibilityRole="header" style={{ flex: 1 }}>
            {title}
          </Txt>
          {right}
        </View>
        {line ? (
          <Txt variant="callout" tone="ink3" style={{ marginTop: -1 }}>
            {line}
          </Txt>
        ) : null}
        {above}
        {children}
      </ScrollView>
      {collapsed ? (
        <Bar edge="top" testID="place-nav" style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top }}>
          <View style={{ height: 44, justifyContent: "center", paddingHorizontal: space.gutter }}>
            <Txt variant="headline" numberOfLines={1}>
              {title}
            </Txt>
          </View>
        </Bar>
      ) : null}
    </View>
  );
}
