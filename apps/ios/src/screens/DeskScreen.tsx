// Ownership: A desk page, pushed above the tab bar: back, the desk's name, the "…" menu and
// the italic line. v0 has no keepers yet (that is `today.get`, WEB6), so every desk is the "Nobody keeps it" state.
import { COPY, DESK_LABELS, deskEmptyTitle, type Desk } from "@parley/core";
import { useRouter } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/icons/Icon";
import { EmptyState } from "../components/places/EmptyState";
import { RoundButton } from "../components/places/PlacePage";
import { AppMenu } from "../components/ui/AppMenu";
import { Txt } from "../components/ui/Txt";
import { useTheme } from "../theme/ThemeProvider";

export function DeskScreen({ desk }: { desk: Desk }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const name = DESK_LABELS[desk];
  const choose = () => router.dismissTo("/agents");
  return (
    <View testID={`desk-page-${desk}`} style={{ flex: 1, backgroundColor: t.c.ground, paddingTop: insets.top + 6, paddingHorizontal: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}>
        <RoundButton icon="chevron-left" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/today"))} />
        <Txt variant="headline" accessibilityRole="header" style={{ flex: 1 }}>
          {name}
        </Txt>
        <AppMenu accessibilityLabel={`${name} options`} items={[{ id: "choose", title: "Choose a keeper", icon: "user-plus" }]} onSelect={(id) => id === "choose" && choose()}>
          <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.c.s1, alignItems: "center", justifyContent: "center", boxShadow: `0 0 0 1px ${t.c.hairline}` }}>
              <Icon name="more" size={16} color={t.c.ink2} />
            </View>
          </View>
        </AppMenu>
      </View>
      <View style={{ height: 22 }} />
      <EmptyState testID="empty-desk" title={deskEmptyTitle(desk)} sentence={COPY.places.empty.desk.sentence} action={COPY.places.empty.desk.action} onAction={choose} />
    </View>
  );
}
