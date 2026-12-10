// Ownership: The one suggestion (Agent suggestion): in the 32 px slot, the suggesting agent's dot, one line in
// `callout` ink 2 and a text button; a dismiss X. It shares the slot with now playing, which wins. Tap acts or seeds the composer;
// the X (or the accessibility "dismiss" action) hides it for this turn. Dims to 45% while typing. The caller hides it when the
// room is paused or offline, or a menu is open.
import type { AgentHandle, SuggestionChip } from "@parley/core";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor } from "../../theme/theme";
import { Dot } from "../ui/Dot";
import { Enter } from "../ui/Enter";
import { IconButton, TextButton } from "../ui/Buttons";

/** Who is suggesting: the agent a ping is for, otherwise Host. */
export function suggesterOf(chip: SuggestionChip): AgentHandle | "host" {
  return chip.action.type === "ping_agent" ? (chip.action.handle as AgentHandle) : "host";
}

type Props = { chip: SuggestionChip | null; onPress: (chip: SuggestionChip) => void; onDismiss: () => void; dimmed?: boolean };

export function Suggestion({ chip, onPress, onDismiss, dimmed }: Props) {
  const t = useTheme();
  if (!chip) return null;
  const who = suggesterOf(chip);
  return (
    <Enter kind="rise" exit key={chip.id} style={{ flexDirection: "row", alignSelf: "flex-start", alignItems: "center", height: 32, borderRadius: 16, borderWidth: 1, borderColor: t.c.line2, paddingLeft: 10, maxWidth: "100%" }}>
      <View testID="suggestion-content" style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1, opacity: dimmed ? 0.45 : 1 }}>
        <Dot color={hueFor(t, who)} />
        <TextButton quiet label={chip.label} accessibilityLabel={chip.label} onPress={() => onPress(chip)} />
      </View>
      <View style={{ opacity: dimmed ? 0.45 : 1 }}>
        <IconButton icon="x" label="Dismiss suggestions" iconSize={14} box={30} onPress={onDismiss} />
      </View>
    </Enter>
  );
}
