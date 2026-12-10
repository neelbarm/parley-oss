// Ownership: The four places — Today, Chats, Playground, Agents behind one regular-glass tab bar.
// Rooms, documents, desks, invite, connections and settings are pushed by the root stack above this navigator, so the
// tab bar slides away with the list it belongs to and never shares the screen with a composer dock; back returns it.
// The place the owner is in is remembered (and the first open of a day lands on Today).
import { isPlace, placeBadge, type Place } from "@parley/core";
import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { useEffect } from "react";
import { View } from "react-native";
import { PushBridge } from "../../src/components/alerts/PushBridge";
import { PlaceNowPlaying } from "../../src/components/places/PlaceNowPlaying";
import { PlaceTabBar } from "../../src/components/places/TabBar";
import { useAppMode } from "../../src/data/AppMode";
import { PlacesProvider } from "../../src/data/placesData";
import { useRooms } from "../../src/data/RoomsContext";
import { TodayDataProvider, useTodayData } from "../../src/data/todayData";
import { rememberPlace } from "../../src/places/lastPlace";
import { useMotionPrefs, useTheme } from "../../src/theme/ThemeProvider";
import { TAB_SWITCH_MS, TAB_SWITCH_REDUCED_MS } from "../../src/components/places/tabBarMetrics";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

function Bar({ state, navigateToTab }: { state: { index: number; routes: { name: string; key: string }[] }; navigateToTab: (routeKey: string) => void }) {
  const { rooms } = useRooms();
  const today = useTodayData();
  const name = state.routes[state.index]?.name ?? "today";
  const active: Place = isPlace(name) ? name : "today";
  useEffect(() => rememberPlace(active), [active]);
  const unreadRooms = rooms.rooms.filter((r) => r.unreadCount > 0 || r.unreadCapped).length;
  const counts = { dueToday: today.openCount, unreadRooms };
  const badges = { today: placeBadge("today", counts), chats: placeBadge("chats", counts) };
  return (
    <>
      {/* Audio playing with no room on screen (a viewer opened from Playground, then closed) keeps its control here. */}
      <PlaceNowPlaying place={active} />
      <PlaceTabBar
        active={active}
        badges={badges}
        onSelect={(p) => {
          const route = state.routes.find((r) => r.name === p);
          if (route) navigateToTab(route.key);
        }}
      />
    </>
  );
}

export default function TabsLayout() {
  const { mode } = useAppMode();
  const t = useTheme();
  const { reduceMotion } = useMotionPrefs();
  if (mode.kind === "boot") return <View style={{ flex: 1, backgroundColor: t.c.ground }} />;
  if (mode.kind === "pair") return <Redirect href="/pair" />;
  return (
    <PlacesProvider>
      <TodayDataProvider>
        <PushBridge />
        <Tabs
          tabBar={(p) => <Bar state={p.state} navigateToTab={p.navigateToTab} />}
          screenOptions={{
            headerShown: false,
            animation: "fade",
            transitionSpec: { animation: "timing", config: { duration: reduceMotion ? TAB_SWITCH_REDUCED_MS : TAB_SWITCH_MS } },
            sceneStyle: { backgroundColor: t.c.ground },
          }}
        >
          <Tabs.Screen name="today" />
          <Tabs.Screen name="chats" />
          <Tabs.Screen name="playground" />
          <Tabs.Screen name="agents" />
        </Tabs>
      </TodayDataProvider>
    </PlacesProvider>
  );
}
