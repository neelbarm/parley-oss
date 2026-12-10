// Ownership: iPhone room list — KeyboardAwareLegendList (keyboard-controller chat scroll, interactive dismissal) with the
// glass dock floating in a KeyboardStickyView; content inset follows the dock height and the first row starts 12 under the
// glass navigation bar (topInset). Thread column: full width, 16 gutter.
import { KeyboardAwareLegendList, useKeyboardChatComposerInset } from "@legendapp/list/keyboard";
import { useRef, type ComponentRef } from "react";
import { View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { space } from "../../theme/theme";
import { Bar } from "../ui/Bar";
import { nearEndFrom, THREAD_GAP, type ChatListProps } from "./ChatList";

export type { ChatListProps };

export function ChatList({ items, renderItem, listRef, onNearEndChange, onStartReached, header, dock, topInset = 0 }: ChatListProps) {
  const insets = useSafeAreaInsets();
  const dockRef = useRef<ComponentRef<typeof View>>(null);
  const { contentInsetEndAdjustment, onComposerLayout } = useKeyboardChatComposerInset(listRef, dockRef, 92);
  return (
    <View style={{ flex: 1 }}>
      <KeyboardAwareLegendList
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
        onScroll={(e) => onNearEndChange(nearEndFrom(e))}
        scrollEventThrottle={32}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentInsetEndAdjustment={contentInsetEndAdjustment}
        contentContainerStyle={{ paddingTop: topInset + THREAD_GAP, paddingBottom: THREAD_GAP }}
        style={{ flex: 1 }}
      />
      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - 6 }} style={{ position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 4 }}>
        <Bar edge="bottom">
          <View ref={dockRef} onLayout={onComposerLayout}>
            {dock}
          </View>
        </Bar>
      </KeyboardStickyView>
    </View>
  );
}
