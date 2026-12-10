// Ownership: Small controls for Connections (DESIGN-V4 §9.18): segments (selected = ink 1 fill, the rest a well), a labelled
// field on a solid panel (secure fields never autofill, autocorrect or offer to save), the round 18 checkbox, and the
// 32 well "…" that opens a connection's or a tool's menu.
import { Platform, TextInput, View, type TextInputProps } from "react-native";
import { haptics } from "../../lib/haptics";
import { useTheme } from "../../theme/ThemeProvider";
import { type } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { AppMenu } from "../ui/AppMenu";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import type { MenuItem } from "../ui/UiProvider";

export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const t = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", gap: 6, opacity: disabled ? 0.45 : 1 }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <PressableScale
            key={o.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: Boolean(disabled) }}
            accessibilityLabel={o.label}
            disabled={disabled}
            hitSlop={4}
            onPress={() => {
              if (on || disabled) return;
              haptics.selection();
              onChange(o.id);
            }}
            // Each segment is as wide as its words and the rest is shared, so "Ask before acting" stays on one line.
            style={{ flexGrow: 1, flexShrink: 1, flexBasis: "auto", minHeight: 36, borderRadius: 18, paddingHorizontal: 12, alignItems: "center", justifyContent: "center", backgroundColor: on ? t.c.ink1 : t.c.s2 }}
          >
            <Txt variant="button" style={{ fontSize: 14, lineHeight: 18, textAlign: "center" }} color={on ? t.c.ground : t.c.ink1}>
              {o.label}
            </Txt>
          </PressableScale>
        );
      })}
    </View>
  );
}

type FieldProps = {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secure?: boolean;
  readOnly?: boolean;
  /** A sentence under the field (validation, or a pointer to setup steps). */
  note?: string | null;
  last?: boolean;
  testID?: string;
  keyboardType?: TextInputProps["keyboardType"];
};

export function Field({ label, value, onChange, placeholder, secure, readOnly, note, last, testID, keyboardType }: FieldProps) {
  const t = useTheme();
  const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
  return (
    <View style={{ paddingVertical: 6, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}>
      <Txt variant="caption" tone="ink2">
        {label}
      </Txt>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={readOnly ? undefined : onChange}
        editable={!readOnly}
        placeholder={placeholder}
        placeholderTextColor={t.c.ink3}
        accessibilityLabel={label}
        accessibilityHint={note ?? undefined}
        accessibilityState={{ disabled: Boolean(readOnly) }}
        secureTextEntry={secure ?? false}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        autoComplete="off"
        importantForAutofill="no"
        textContentType="none"
        keyboardType={keyboardType ?? "default"}
        selectionColor={t.c.ink1}
        keyboardAppearance={t.isDark ? "dark" : "light"}
        style={{ ...type.label, color: readOnly ? t.c.ink2 : t.c.ink1, paddingVertical: 8, minHeight: 44, ...web }}
      />
      {note ? (
        <Txt variant="caption" tone="ink2" style={{ paddingBottom: 4 }}>
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

/** Round 18 checkbox: filled ink 1 with a tick when on, a ring in ink 3 when off. */
export function RoundCheck({ checked, label, onPress, disabled }: { checked: boolean; label: string; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: Boolean(disabled) }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      visualSize={{ height: 18, width: 18 }}
      style={{ opacity: disabled ? 0.45 : 1 }}
    >
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 9,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: checked ? t.c.ink1 : "transparent",
          borderWidth: checked ? 0 : 1.5,
          borderColor: t.c.ink3,
        }}
      >
        {checked ? <Icon name="check" size={12} color={t.c.ground} /> : null}
      </View>
    </PressableScale>
  );
}

export function MoreMenu({ items, onSelect, label }: { items: MenuItem[]; onSelect: (id: string) => void; label: string }) {
  const t = useTheme();
  return (
    <AppMenu items={items} onSelect={onSelect} accessibilityLabel={label}>
      <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.c.s2, alignItems: "center", justifyContent: "center" }}>
        <Icon name="more" size={16} color={t.c.ink2} />
      </View>
    </AppMenu>
  );
}
