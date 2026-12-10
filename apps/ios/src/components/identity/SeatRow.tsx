// Ownership: Agent list rows for People and Invite: the dot in its state (a `seat` node), the name in
// `bodyStrong`, the status sentence in `label` 400 ink 2, 10 px above and below on a hairline, and at most one action beside it.
import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { Button } from "../ui/Buttons";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

/** A list row: the seat (a dot), the name, one sentence, optional action. */
export function SeatRow({
  seat,
  name,
  sentence,
  action,
  onPress,
  last,
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
}: {
  seat: ReactNode;
  name: string;
  sentence: string;
  action?: ReactNode;
  onPress?: () => void;
  last?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: "checkbox" | "button";
  accessibilityState?: { checked?: boolean };
}) {
  const t = useTheme();
  const label = accessibilityLabel ?? `${name}, ${sentence}`;
  const body = (
    <>
      <View style={{ marginTop: 8, width: 7, alignItems: "center", alignSelf: "flex-start" }}>{seat}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="bodyStrong">{name}</Txt>
        <Txt variant="label" weight={400} tone="ink2">
          {sentence}
        </Txt>
      </View>
    </>
  );
  // The action is a sibling of the pressable row body, never nested inside it (no button in a button).
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}>
      {onPress ? (
        <PressableScale
          accessibilityLabel={label}
          onPress={onPress}
          {...(accessibilityRole ? { accessibilityRole } : {})}
          {...(accessibilityState ? { accessibilityState } : {})}
          style={{ flex: 1, flexDirection: "row", alignItems: "flex-start", gap: 10 }}
        >
          {body}
        </PressableScale>
      ) : (
        <View accessible accessibilityLabel={label} style={{ flex: 1, flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          {body}
        </View>
      )}
      {action}
    </View>
  );
}

/** A small secondary button ("Open", "Set up", "Resume"). */
export function WellAction({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button small label={label} onPress={onPress} />;
}
