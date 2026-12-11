// Ownership: The iPhone tab bar (v7 Graphite+) — a flat bar across the bottom edge with a 1 px line on top: four items,
// each a 22 px icon over a 10.5 px `tab` label, 3 apart, 8 px above the icons. Today (sun), Chats (message-circle), Playground
// (layout-grid), Agents (at-sign). Selected: ink 1. Others: ink 3. No capsule, no fill, no indicator line. The indigo count badge (16 px)
// sits at the icon's top right with a 2 px ring in the ground colour. Pressed: the icon scales to 0.94. Labels do not scale.
import { PLACE_LABELS, PLACE_TAB_ORDER, type Place } from "@parley/core";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFontScale } from "../../theme/fontScale";
import { useTheme } from "../../theme/ThemeProvider";
import { type AnyIconName, Icon } from "../icons/Icon";
import { Badge } from "../ui/Badge";
import { Bar } from "../ui/Bar";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { TAB_BAR_TOP, tabBarBottom } from "./tabBarMetrics";

const ICON: Record<Place, AnyIconName> = { today: "sun", chats: "chat", playground: "grid", agents: "at" };

const ITEM_GAP = 0;

/** Left edge of item `index` in a row `width` wide of `count` equal items. */
export function tabItemLeft(width: number, count: number, index: number): number {
  const item = (width - ITEM_GAP * (count - 1)) / count;
  return index * (item + ITEM_GAP);
}

export type TabBadges = Partial<Record<Place, number | null>>;

/** The label's size: 10 and fixed. Chrome does not scale with Dynamic Type (3.1). */
export function tabLabelSize(_textFactor: number): number {
  return 10;
}

export function PlaceTabBar({ active, badges, onSelect }: { active: Place; badges: TabBadges; onSelect: (place: Place) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  useFontScale();
  return (
    <Bar edge="bottom" testID="tab-bar" style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", paddingTop: TAB_BAR_TOP, paddingHorizontal: 12, paddingBottom: tabBarBottom(insets.bottom) }}>
        {PLACE_TAB_ORDER.map((place) => {
          const on = place === active;
          const badge = badges[place] ?? null;
          const name = PLACE_LABELS[place];
          return (
            <PressableScale
              key={place}
              testID={`tab-${place}`}
              accessibilityRole="tab"
              accessibilityLabel={badge ? `${name}, ${badge}` : name}
              accessibilityState={{ selected: on }}
              onPress={() => onSelect(place)}
              minHit={44}
              style={{ flex: 1, alignItems: "center", gap: 3 }}
            >
              <View style={{ width: 22, height: 22, alignItems: "center", justifyContent: "center" }}>
                <Icon name={ICON[place]} size={22} color={on ? t.c.ink1 : t.c.ink3} />
                {badge ? (
                  <View testID={`tab-badge-${place}`} style={{ position: "absolute", top: -7, left: 13 }}>
                    <Badge count={badge} px={16} ring />
                  </View>
                ) : null}
              </View>
              <Txt testID={`tab-label-${place}`} variant="tab" weight={on ? 600 : 500} tone={on ? "ink1" : "ink3"} numberOfLines={1}>
                {name}
              </Txt>
            </PressableScale>
          );
        })}
      </View>
    </Bar>
  );
}
