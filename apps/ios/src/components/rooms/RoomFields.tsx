// Ownership: The two room fields (DESIGN-V4 §9.17) on a solid panel — Name (UI 16, placeholder "Health") and Purpose
// (Newsreader 15, optional, with its `fine` helper "Host and your agents see this.").
import { MAX_ROOM_NAME_CHARS, MAX_ROOM_PURPOSE_CHARS } from "@parley/core";
import { Platform, TextInput, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { type } from "../../theme/theme";
import { Txt } from "../ui/Txt";

/** The purpose counter appears only near the limit. */
export const PURPOSE_COUNTER_AT = 220;

export function RoomFields({ name, purpose, onName, onPurpose, autoFocus }: { name: string; purpose: string; onName: (v: string) => void; onPurpose: (v: string) => void; autoFocus?: boolean }) {
  const t = useTheme();
  const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
  return (
    <View style={{ gap: 0 }}>
      <View style={{ paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
        <Txt variant="caption" tone="ink2">
          Name
        </Txt>
        <TextInput
          value={name}
          onChangeText={onName}
          placeholder="Health"
          placeholderTextColor={t.c.ink3}
          accessibilityLabel="Room name"
          maxLength={MAX_ROOM_NAME_CHARS}
          autoFocus={autoFocus ?? false}
          returnKeyType="next"
          selectionColor={t.c.ink1}
          keyboardAppearance={t.isDark ? "dark" : "light"}
          style={{ ...type.label, color: t.c.ink1, paddingVertical: 8, minHeight: 44, ...web }}
        />
      </View>
      <View style={{ paddingVertical: 6 }}>
        <Txt variant="caption" tone="ink2">
          Purpose
        </Txt>
        <TextInput
          value={purpose}
          onChangeText={onPurpose}
          placeholder="Sleep, training, food. Keep it practical."
          placeholderTextColor={t.c.ink3}
          accessibilityLabel="Purpose, optional"
          maxLength={MAX_ROOM_PURPOSE_CHARS}
          multiline
          selectionColor={t.c.ink1}
          keyboardAppearance={t.isDark ? "dark" : "light"}
          style={{ ...type.body, fontSize: 15, lineHeight: 22, color: t.c.ink1, paddingVertical: 8, minHeight: 44, ...web }}
        />
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
          <Txt variant="caption" tone="ink3">
            Host and your agents see this.
          </Txt>
          {purpose.length >= PURPOSE_COUNTER_AT ? (
            <Txt variant="caption" tone="ink3" tabularNums>{`${purpose.length}/${MAX_ROOM_PURPOSE_CHARS}`}</Txt>
          ) : null}
        </View>
      </View>
    </View>
  );
}
