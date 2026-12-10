// Ownership: Root layout — bundled v6 faces (held behind the splash), providers (gestures, keyboard, theme, UI hosts,
// app mode, room) and the native Stack: the four places (`(tabs)`) at the bottom, and rooms, documents, desks and the
// solid sheets pushed above them.
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useKeyboardViewport } from "../src/lib/keyboardViewport";
import { UiProvider } from "../src/components/ui/UiProvider";
import { demoScreenLayout } from "../src/components/DemoStrip";
import { AppModeProvider, RoomHost } from "../src/data/AppMode";
import { FONT_ASSETS } from "../src/theme/fonts";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";
import { radius } from "../src/theme/theme";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function ThemedStack() {
  const t = useTheme();
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(t.c.ground).catch(() => undefined);
  }, [t]);
  // The sheet is solid surface 1; the system draws the grabber and the scrim.
  const sheetBg = t.c.s1;
  const nativeSheet = {
    presentation: "formSheet" as const,
    headerShown: false,
    sheetGrabberVisible: true,
    sheetCornerRadius: radius.sheet,
    contentStyle: { backgroundColor: sheetBg },
  };
  // Web (V5.1 §3): the screen under a sheet stays drawn; `Sheet` paints the scrim and the solid sheet over it.
  const sheet = Platform.OS === "web" ? { presentation: "transparentModal" as const, headerShown: false, contentStyle: { backgroundColor: "transparent" } } : nativeSheet;
  return (
    <>
      <StatusBar style={t.isDark ? "light" : "dark"} />
      {/* Every route, sheets included, starts with the demo strip while the app runs on demo data (B10 UI review). */}
      <Stack screenLayout={demoScreenLayout} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.c.ground } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="room/[id]" />
        <Stack.Screen name="desk/[desk]" />
        <Stack.Screen name="pair" options={{ animation: "fade" }} />
        <Stack.Screen name="artifact/[id]" options={{ ...nativeSheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="library" options={{ animation: "none" }} />
        <Stack.Screen name="people" options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }} />
        <Stack.Screen name="invite/index" options={{ ...sheet, sheetAllowedDetents: [0.8, 1] }} />
        <Stack.Screen name="invite/[handle]" options={{ ...sheet, sheetAllowedDetents: [0.8, 1] }} />
        <Stack.Screen name="settings" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="alerts" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="advanced" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="connections" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="new-room" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="new-task" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="task/[id]" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="live/[id]" />
        <Stack.Screen name="new-live" options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }} />
        <Stack.Screen name="room-settings" options={{ ...sheet, sheetAllowedDetents: [1] }} />
        <Stack.Screen name="archived" options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  const ready = fontsLoaded || fontError !== null;
  // Web: the page fits the visible viewport while the keyboard is up, in every screen and sheet (a no-op on the iPhone build).
  useKeyboardViewport();
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
  // Hold the first frame until the faces are in, so nothing flashes in the system font.
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <ThemeProvider>
            <UiProvider>
              <AppModeProvider>
                <RoomHost>
                  <ThemedStack />
                </RoomHost>
              </AppModeProvider>
            </UiProvider>
          </ThemeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
