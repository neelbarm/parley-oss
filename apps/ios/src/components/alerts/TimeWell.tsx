// Ownership: A time well for quiet hours: the time in a bordered pill with an up-down glyph. Off the web there is no
// picker yet, so a tap steps half an hour; the web version (`TimeWell.web.tsx`) is the browser's own time list.
import { View } from "react-native";
import { clockLabel } from "../../lib/alertsState";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

export type TimeWellProps = { label: string; value: number; onChange: (min: number) => void; testID?: string };

export function TimeWell({ label, value, onChange, testID }: TimeWellProps) {
  const t = useTheme();
  return (
    <PressableScale testID={testID} accessibilityLabel={`${label}, ${clockLabel(value)}`} accessibilityRole="button" onPress={() => onChange((value + 30) % 1440)} style={{ minHeight: 44, justifyContent: "center" }}>
      <View style={{ height: 40, minWidth: 112, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: t.c.line2, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Txt variant="label" tabularNums>
          {clockLabel(value)}
        </Txt>
        <Icon name="chevrons-up-down" size={14} color={t.c.ink2} />
      </View>
    </PressableScale>
  );
}
