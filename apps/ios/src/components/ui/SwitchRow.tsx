// Ownership: A settings row with a label, an optional hint and a switch (ink 1 when on, a well when off). Shared by Settings and
// Settings, Alerts.
import { Switch, View } from "react-native";
import { useThemeContext } from "../../theme/ThemeProvider";
import { Row } from "./Sheet";
import { Txt } from "./Txt";

export function SwitchRow({ label, value, onChange, last, hint, disabled }: { label: string; value: boolean; onChange: (v: boolean) => void; last?: boolean; hint?: string; disabled?: boolean }) {
  const { theme: t } = useThemeContext();
  return (
    <Row last={last ?? false}>
      <View style={{ flex: 1 }}>
        <Txt variant="label">{label}</Txt>
        {hint ? (
          <Txt variant="caption" tone="ink3">
            {hint}
          </Txt>
        ) : null}
      </View>
      <Switch accessibilityLabel={label} disabled={disabled} value={value} onValueChange={onChange} trackColor={{ true: t.c.ink1, false: t.c.s2 }} thumbColor={t.isDark && value ? t.c.ground : undefined} ios_backgroundColor={t.c.s2} {...({ activeThumbColor: t.isDark ? t.c.ground : t.c.s1 } as object)} />
    </Row>
  );
}
