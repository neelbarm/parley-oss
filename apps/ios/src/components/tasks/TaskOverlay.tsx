// Ownership: A bottom sheet inside the task page: scrim, surface 1, radius 16 on the top corners, a grabber, a head
// with a title and a small "Done". The task page is itself a sheet route, so Ping, Hand to… and the like open as this over it.
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Button } from "../ui/Buttons";
import { PressableScale } from "../ui/PressableScale";
import { Grabber } from "../ui/SheetShell";
import { Txt } from "../ui/Txt";

export function TaskOverlay({ title, subtitle, onClose, children, testID }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; testID?: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View testID={testID} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "flex-end" }} accessibilityViewIsModal>
      <PressableScale accessibilityLabel="Close" onPress={onClose} pressedStyle={null} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.c.scrim }} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ backgroundColor: t.c.s1, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderWidth: 1, borderBottomWidth: 0, borderColor: t.c.hairline, maxHeight: 640, paddingBottom: Math.max(insets.bottom, 12) + 12 }}>
          <Grabber />
          <View style={{ flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 16, gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Txt variant="headline" accessibilityRole="header">
                {title}
              </Txt>
              {subtitle ? (
                <Txt variant="caption" tone="ink3">
                  {subtitle}
                </Txt>
              ) : null}
            </View>
            <Button small label="Done" onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, gap: 14, paddingBottom: 4 }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
