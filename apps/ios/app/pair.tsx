// Ownership: Pairing — paste-friendly setup code, friendly errors (one ink 2 sentence), and the demo room as a
// no-backend option. v4: left-anchored title, fields on a solid panel, owner-ink primary.
import Constants from "expo-constants";
import * as Clipboard from "expo-clipboard";
import { Redirect } from "expo-router";
import { useState } from "react";
import { Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../src/components/icons/Icon";
import { Button } from "../src/components/ui/Buttons";
import { PressableScale } from "../src/components/ui/PressableScale";
import { Txt } from "../src/components/ui/Txt";
import { useAppMode } from "../src/data/AppMode";
import { api, getConvexClient } from "../src/data/convexApi";
import { haptics } from "../src/lib/haptics";
import { webFocusRing } from "../src/theme/webFocus";
import { useTheme } from "../src/theme/ThemeProvider";
import { radius, type } from "../src/theme/theme";
import { Enter } from "../src/components/ui/Enter";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

const ERRORS: Record<string, string> = {
  INVALID_SETUP_CODE: "That code didn't match, or it was already used. Codes work once, so ask for a fresh one.",
  SETUP_CODE_NOT_CONFIGURED: "The room isn't ready for pairing yet. Create a setup code on your Mac first.",
  VALIDATION_ERROR: "That doesn't look like a setup code. Paste it exactly as you received it.",
  RATE_LIMITED: "Too many tries. Wait a few minutes, then try again.",
};

export default function Pair() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { mode, enterDemo, paired, liveAvailable } = useAppMode();
  const [code, setCode] = useState("");
  const [name, setName] = useState<string>(Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Web preview"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (mode.kind === "demo" || mode.kind === "live") return <Redirect href="/" />;

  const submit = async () => {
    const client = getConvexClient();
    if (!client) {
      setError("This build has no room address. Use the demo room, or rebuild with EXPO_PUBLIC_CONVEX_URL set.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await client.mutation(api.auth.pairDevice, {
        setupCode: code.trim(),
        deviceName: name.trim() || "iPhone",
        platform: Platform.OS === "ios" ? "ios" : "web",
      });
      if (!res.ok) {
        haptics.warning();
        const wait = res.code === "RATE_LIMITED" && res.retryAfterSeconds ? ` (about ${Math.ceil(res.retryAfterSeconds / 60)} min)` : "";
        setError((ERRORS[res.code] ?? "Pairing failed.") + wait);
        return;
      }
      haptics.success();
      await paired({ sessionToken: res.sessionToken, deviceId: res.deviceId, name: res.name });
    } catch {
      setError("Can't reach Parley. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const canPair = code.trim().length >= 12 && !busy;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.c.ground }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, gap: 28 }}
      keyboardShouldPersistTaps="handled"
    >
      <Enter kind="fade" style={{ gap: 10 }}>
        <Txt variant="display" accessibilityRole="header">
          Parley
        </Txt>
        <Txt variant="body" tone="ink2" style={{ fontSize: 15, lineHeight: 22 }}>
          One quiet room for you and your agents. Pair this {Platform.OS === "ios" ? "iPhone" : "device"} with the setup code from your Mac.
        </Txt>
      </Enter>

      <View style={{ borderRadius: radius.sheet, padding: 16, gap: 12, backgroundColor: t.c.s1, boxShadow: t.c.elev.sheet }}>
        <Txt variant="labelStrong" tone="ink2" nativeID="codeLabel">
          Setup code
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: t.c.s2, borderRadius: 25, paddingLeft: 18 }}>
          <TextInput
            accessibilityLabel="Setup code"
            accessibilityLabelledBy="codeLabel"
            value={code}
            onChangeText={(v) => {
              setCode(v);
              setError(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            secureTextEntry
            textContentType="oneTimeCode"
            placeholder="Paste the code"
            placeholderTextColor={t.c.ink3}
            selectionColor={t.c.ink1}
            onSubmitEditing={() => canPair && void submit()}
            style={[{ flex: 1, height: 50, fontFamily: type.label.fontFamily, fontSize: type.label.fontSize, color: t.c.ink1 }, webFocusRing(t.c.ink1, 25)]}
          />
          <PressableScale
            accessibilityLabel="Paste setup code"
            onPress={async () => {
              const v = await Clipboard.getStringAsync().catch(() => "");
              if (v) setCode(v.trim());
            }}
            style={{ height: 50, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <Icon name="copy" size={16} color={t.c.ink2} />
            <Txt variant="button" style={{ fontSize: 14 }}>
              Paste
            </Txt>
          </PressableScale>
        </View>
        <Txt variant="labelStrong" tone="ink2">
          This device's name
        </Txt>
        <TextInput
          accessibilityLabel="Device name"
          value={name}
          onChangeText={setName}
          maxLength={80}
          selectionColor={t.c.ink1}
          style={[{ height: 50, backgroundColor: t.c.s2, paddingHorizontal: 18, fontFamily: type.label.fontFamily, fontSize: type.label.fontSize, color: t.c.ink1 }, { borderRadius: 25 }, webFocusRing(t.c.ink1, 25)]}
        />
        {error ? (
          <Enter kind="fade" accessibilityRole="alert">
            <Txt variant="body" tone="ink2">
              {error}
            </Txt>
          </Enter>
        ) : null}
        <Button label="Pair" accessibilityLabel="Pair this device" align="stretch" busy={busy} disabled={!canPair} onPress={() => void submit()} style={{ marginTop: 4 }} />
        {!liveAvailable ? (
          <Txt variant="caption" tone="ink3">
            This build has no room address set, so only the demo room is available.
          </Txt>
        ) : null}
      </View>

      <PressableScale accessibilityLabel="Open the demo room" onPress={enterDemo} style={{ alignSelf: "flex-start", height: 44, justifyContent: "center" }}>
        <Txt variant="button" tone="ink2">
          Try the demo room
        </Txt>
      </PressableScale>
      {mode.kind === "pair" && mode.notice ? (
        <Txt variant="body" tone="ink2">
          {mode.notice}
        </Txt>
      ) : null}
    </ScrollView>
  );
}
