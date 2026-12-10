// Ownership: The first screen — the gate, then the place the owner left. An unpaired device goes to pairing;
// otherwise the last place is read and opened (Today on the first open of a day, and when nothing is remembered).
import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useAppMode } from "../src/data/AppMode";
import { placeToOpen, readLastPlace } from "../src/places/lastPlace";
import { useTheme } from "../src/theme/ThemeProvider";
import type { Place } from "@parley/core";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function Index() {
  const { mode } = useAppMode();
  const t = useTheme();
  const [place, setPlace] = useState<Place | null>(null);
  useEffect(() => {
    let cancelled = false;
    void readLastPlace().then((last) => !cancelled && setPlace(placeToOpen(last, Date.now())));
    return () => {
      cancelled = true;
    };
  }, []);
  if (mode.kind === "pair") return <Redirect href="/pair" />;
  if (mode.kind === "boot" || place === null) return <View style={{ flex: 1, backgroundColor: t.c.ground }} />;
  return <Redirect href={`/${place}`} />;
}
