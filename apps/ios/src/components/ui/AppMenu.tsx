// Ownership: Menu trigger for the web preview — opens the glass popover from UiProvider (tap or long-press).
import { useRef, type ComponentRef, type ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { useUi, type MenuItem } from "./UiProvider";

export type AppMenuProps = {
  items: MenuItem[];
  onSelect: (id: string) => void;
  title?: string;
  longPress?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  onOpen?: () => void;
  /** Web: false keeps a long-press target out of the tab order (a slip inside a group VoiceOver reads as one element). */
  focusable?: boolean;
  /** Extra touch area around a small trigger (a 30 px dots button gets 7, so it reaches 44). */
  hitSlop?: number;
};

export function AppMenu({ items, onSelect, title, longPress, accessibilityLabel, style, children, onOpen, focusable, hitSlop }: AppMenuProps) {
  const ui = useUi();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const open = () => {
    onOpen?.();
    ref.current?.measureInWindow((x: number, y: number, width: number, height: number) =>
      ui.openMenu({ items, onSelect, ...(title ? { title } : {}), anchor: { x, y, width, height } }),
    );
  };
  if (longPress) {
    return (
      <Pressable ref={ref} onLongPress={open} delayLongPress={350} style={style} {...(focusable === false ? { focusable: false } : null)} accessibilityHint="Long-press for actions" accessibilityActions={[{ name: "longpress", label: "Actions" }]} onAccessibilityAction={open}>
        {children}
      </Pressable>
    );
  }
  return (
    <Pressable ref={ref} onPress={open} style={style} accessibilityRole="button" accessibilityLabel={accessibilityLabel} {...(hitSlop ? { hitSlop } : null)}>
      {children}
    </Pressable>
  );
}
