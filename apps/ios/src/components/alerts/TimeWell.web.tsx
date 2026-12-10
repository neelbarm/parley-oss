// Ownership: The web time well for quiet hours: a native select (the system's own list, which iOS draws as a wheel) dressed as the
// D3 pill. Half-hour steps; a stored time that is not on the grid is kept as its own option so nothing is silently rounded.
import { View } from "react-native";
import { clockLabel } from "../../lib/alertsState";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Txt } from "../ui/Txt";
import type { TimeWellProps } from "./TimeWell";

const GRID = Array.from({ length: 48 }, (_, i) => i * 30);

export function TimeWell({ label, value, onChange, testID }: TimeWellProps) {
  const t = useTheme();
  const options = GRID.includes(value) ? GRID : [...GRID, value].sort((a, b) => a - b);
  return (
    <View testID={testID} style={{ minHeight: 44, justifyContent: "center" }}>
      <View style={{ height: 40, minWidth: 112, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: t.c.line2, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Txt variant="label" tabularNums>
          {clockLabel(value)}
        </Txt>
        <Icon name="chevrons-up-down" size={14} color={t.c.ink2} />
        <select
          aria-label={`${label}, ${clockLabel(value)}`}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", fontSize: 16 }}
        >
          {options.map((m) => (
            <option key={m} value={m}>
              {clockLabel(m)}
            </option>
          ))}
        </select>
      </View>
    </View>
  );
}
