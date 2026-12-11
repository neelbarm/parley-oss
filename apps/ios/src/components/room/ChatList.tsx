// Ownership: Room list + dock layout for the web build — Legend List v3 pinned to the end; content scrolls under the glass
// navigation bar (topInset) and the glass composer dock (measured). Thread column: full width, 16 gutter.
// The end inset is the measured dock plus 12, and the list re-pins to its end when the dock grows, so the last row never sits
// under the composer. No scroll-edge fades: the bars are the only chrome.
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import type { RoomItem } from "../../room/timeline";
import { space } from "../../theme/theme";
import { Bar } from "../ui/Bar";

/** Air between the last row and the dock, and between the bar and the first row (v7: 16). */
export const THREAD_GAP = 16;

export type ChatListProps = {
  items: RoomItem[];
  renderItem: (item: RoomItem) => ReactElement | null;
  listRef: RefObject<LegendListRef | null>;
  onNearEndChange: (nearEnd: boolean) => void;
  onStartReached: () => void;
  header: ReactElement | null;
  dock: ReactNode;
  /** Height of the glass navigation bar; the first message starts 12 below it and scrolls under it. */
  topInset?: number;
};

export function nearEndFrom(e: NativeSyntheticEvent<NativeScrollEvent>): boolean {
  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
  return contentSize.height - layoutMeasurement.height - contentOffset.y < 80;
}

/** The list's end inset: the dock over the end of the thread, so the last row rests above it. */
export function endInset(dockHeight: number): number {
  return dockHeight + THREAD_GAP;
}

export function ChatList({ items, renderItem, listRef, onNearEndChange, onStartReached, header, dock, topInset = 0 }: ChatListProps) {
  const [dockH, setDockH] = useState(92);
  const atEnd = useRef(true);
  // A suggestion, the now-playing line or the keyboard grows the dock: stay pinned if the owner was at the end.
  useEffect(() => {
    if (atEnd.current) void listRef.current?.scrollToEnd({ animated: false });
  }, [dockH, listRef]);
  return (
    <View style={{ flex: 1 }}>
      <LegendList
        ref={listRef}
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={({ item }) => <View style={{ paddingHorizontal: space.gutter }}>{renderItem(item)}</View>}
        getItemType={(item) => item.kind}
        estimatedItemSize={88}
        recycleItems={false}
        initialScrollAtEnd
        alignItemsAtEnd
        maintainScrollAtEnd
        maintainVisibleContentPosition
        onStartReached={onStartReached}
        onStartReachedThreshold={0.5}
        ListHeaderComponent={header}
        onScroll={(e) => {
          const near = nearEndFrom(e);
          atEnd.current = near;
          onNearEndChange(near);
        }}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingTop: topInset + THREAD_GAP, paddingBottom: endInset(dockH) }}
        style={{ flex: 1 }}
      />
      <Bar edge="bottom" testID="room-dock" style={{ position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 4 }}>
        <View onLayout={(e) => setDockH(e.nativeEvent.layout.height)}>{dock}</View>
      </Bar>
    </View>
  );
}
