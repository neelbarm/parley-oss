// Ownership: Route guard for room-backed screens — waits for boot, sends unpaired devices to pairing.
import { Redirect } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useAppMode } from "../data/AppMode";
import { useTheme } from "../theme/ThemeProvider";

export function RequireRoom({ children }: { children: ReactNode }) {
  const { mode } = useAppMode();
  const t = useTheme();
  if (mode.kind === "boot") return <View style={{ flex: 1, backgroundColor: t.c.ground }} />;
  if (mode.kind === "pair") return <Redirect href="/pair" />;
  return <>{children}</>;
}
