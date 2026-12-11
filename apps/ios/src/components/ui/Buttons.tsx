// Ownership: The five buttons (v7 Graphite+): Primary (indigo `#6E78F0`, white text, a 1 px top highlight on the web),
// Secondary (`bg.3` with a 1 px `line.2` edge), Ghost (no fill, the same edge), Text and Icon. 34 px high (28 small), radius 8, `button`
// type, 44 px hit slop. Primary is the one bright thing per surface; a destructive action is a Secondary with a danger label.
import { ActivityIndicator, Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, size, type } from "../../theme/theme";
import { Icon, type AnyIconName } from "../icons/Icon";
import { PressableScale } from "./PressableScale";
import { Txt } from "./Txt";

export type ButtonKind = "primary" | "secondary" | "ghost";

type ButtonProps = {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  small?: boolean;
  /** 44 px, `bodyStrong`: the phone reader's footer. */
  large?: boolean;
  icon?: AnyIconName;
  /** Label in danger ink (a destructive Secondary). */
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** `start` hugs its text on the left; `stretch` fills the row; `grow` shares a row equally. */
  align?: "start" | "stretch" | "grow";
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, onPress, kind = "secondary", small, large, icon, danger, busy, disabled, align = "start", accessibilityLabel, accessibilityHint, testID, style }: ButtonProps) {
  const t = useTheme();
  const off = Boolean(disabled);
  const fill = off ? t.c.s2 : kind === "primary" ? t.c.primary : kind === "secondary" ? t.c.s2 : "transparent";
  const ink = off ? t.c.ink4 : kind === "primary" ? t.c.onPrimary : danger ? t.c.danger : t.c.ink1;
  const height = small ? size.buttonSmall : large ? 44 : size.button;
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy: Boolean(busy) }}
      disabled={off || Boolean(busy)}
      dimWhenDisabled={false}
      onPress={onPress}
      visualSize={{ height }}
      pressedStyle={kind === "primary" ? { backgroundColor: t.c.primaryPressed } : { backgroundColor: t.c.pressed }}
      style={[
        {
          height,
          borderRadius: radius.button,
          backgroundColor: fill,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          paddingHorizontal: small ? 10 : 14,
          ...(kind !== "primary" || off ? { borderWidth: 1, borderColor: off ? t.c.hairline : t.c.line2 } : null),
          ...(kind === "primary" && !off && Platform.OS === "web" ? ({ boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.16)" } as object) : null),
          ...(align === "start" ? { alignSelf: "flex-start" as const } : align === "grow" ? { flex: 1 } : { alignSelf: "stretch" as const }),
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={ink} style={{ transform: [{ scale: 0.8 }] }} /> : icon ? <Icon name={icon} size={small ? 14 : 16} color={ink} /> : null}
      <Txt variant={small ? "label" : large ? "bodyStrong" : "button"} color={ink} numberOfLines={1}>
        {label}
      </Txt>
    </PressableScale>
  );
}

type TextButtonProps = {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  /** `quiet` is the second action beside a first one: `label` in ink 2. */
  quiet?: boolean;
  danger?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

/** The text button (5.1): `labelStrong` ink 1, or `label` ink 2 when quiet; pressed is opacity 0.6. 44 px target. */
export function TextButton({ label, onPress, accessibilityLabel, quiet, danger, disabled, testID, style }: TextButtonProps) {
  const color = disabled ? undefined : danger ? "danger" : quiet ? "ink2" : "ink1";
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      dimWhenDisabled={false}
      onPress={onPress}
      visualSize={{ height: 20 }}
      pressedStyle={{ opacity: 0.6 }}
      style={style}
    >
      <Txt variant={quiet ? "label" : "labelStrong"} tone={color ?? "ink4"} numberOfLines={1}>
        {label}
      </Txt>
    </PressableScale>
  );
}

type IconButtonProps = {
  icon: AnyIconName;
  label: string;
  onPress: () => void;
  /** Drawn size: 36 (default) or 30 inside a card header. */
  box?: number;
  iconSize?: number;
  /** Ink 1 instead of ink 2 (the active or selected control). */
  active?: boolean;
  /** Surface 1 with the card edge: the buttons beside a tab screen's title (8.2). */
  raised?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function IconButton({ icon, label, onPress, box = size.iconButton, iconSize = 20, active, raised, disabled, testID, style }: IconButtonProps) {
  const t = useTheme();
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(active) }}
      disabled={disabled}
      dimWhenDisabled={false}
      onPress={onPress}
      visualSize={{ width: box, height: box }}
      pressedStyle={{ backgroundColor: t.c.pressed }}
      style={[
        { width: box, height: box, borderRadius: radius.small, alignItems: "center", justifyContent: "center" },
        raised ? { backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline, borderRadius: 10 } : null,
        style,
      ]}
    >
      <Icon name={icon} size={iconSize} color={disabled ? t.c.ink4 : active ? t.c.ink1 : t.c.ink2} />
    </PressableScale>
  );
}

export const TEXT_BUTTON = { gap: 16, lineHeight: type.labelStrong.lineHeight } as const;

/** A row of buttons that share the width equally; the primary goes last (on the right). */
export function ButtonRow({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: "row", gap: 8 }, style]}>{children}</View>;
}
