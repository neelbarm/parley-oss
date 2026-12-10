// Ownership: iPhone menus — native UIMenu/context menu through @expo/ui MenuView (system thick material, preview lift).
// SF Symbols appear only here, where a native menu cannot draw our own icon set (DESIGN-V4 §6).
import { ICON_MAP } from "@parley/core";
import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import type { SFSymbol } from "expo-symbols";
import { useRef } from "react";
import { View, type GestureResponderEvent } from "react-native";
import type { AppMenuProps } from "./AppMenu";
import type { MenuItem } from "./UiProvider";

export type { AppMenuProps };

function toAction(item: MenuItem): MenuAction {
  return {
    id: item.id,
    title: item.title,
    ...(item.icon && item.icon in ICON_MAP ? { image: ICON_MAP[item.icon as keyof typeof ICON_MAP].sf as SFSymbol } : {}),
    ...(item.checked !== undefined ? { state: item.checked ? "on" : "off" } : {}),
    attributes: { destructive: item.destructive ?? false, disabled: item.disabled ?? false },
    ...(item.children ? { subactions: item.children.map(toAction) } : {}),
  };
}

const TAP_SLOP = 10;
const TAP_MAX_MS = 450;

export function AppMenu({ items, onSelect, title, longPress, accessibilityLabel, style, children, onOpen, hitSlop }: AppMenuProps) {
  const touch = useRef<{ x: number; y: number; at: number } | null>(null);
  // MenuView's `onOpenMenu` never fires on iOS (SwiftUI exposes no open hook), so a quick tap on the trigger
  // fires the open haptic from the touch events instead. Long-press (context) menus bring the system's own haptic.
  const tapProps = longPress || !onOpen
    ? {}
    : {
        onTouchStart: (e: GestureResponderEvent) => {
          touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, at: Date.now() };
        },
        onTouchEnd: (e: GestureResponderEvent) => {
          const s = touch.current;
          touch.current = null;
          if (!s) return;
          const moved = Math.hypot(e.nativeEvent.pageX - s.x, e.nativeEvent.pageY - s.y);
          if (moved <= TAP_SLOP && Date.now() - s.at <= TAP_MAX_MS) onOpen();
        },
      };
  const trigger = accessibilityLabel ? (
    <View accessible accessibilityRole="button" accessibilityLabel={accessibilityLabel} {...(hitSlop ? { style: { padding: hitSlop, margin: -hitSlop } } : null)}>
      {children}
    </View>
  ) : (
    children
  );
  const menu = (
    <MenuView
      {...(title ? { title } : {})}
      actions={items.map(toAction)}
      shouldOpenOnLongPress={longPress ?? false}
      onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}
      style={style}
    >
      {trigger}
    </MenuView>
  );
  // Long-press menus stay unwrapped so the bubble's layout is untouched.
  return longPress ? menu : <View {...tapProps}>{menu}</View>;
}
