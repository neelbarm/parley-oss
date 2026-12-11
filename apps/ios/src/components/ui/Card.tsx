// Ownership: The one card (v7 Graphite+): `bg.2`, one real 1 px line, radius 12, overflow hidden; a 36 px header row (a
// 14 px kind icon in ink 3, the title in `labelStrong`, grey meta at the right, at most one 30 px icon button) over a line; a body
// with 12 px padding; a 32 px footer; and Details (a 36 px row that opens to key and value lines). A card never nests a card.
import { useState, type ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewProps, type ViewStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, size, space } from "../../theme/theme";
import { Icon, type AnyIconName } from "../icons/Icon";
import { PressableScale } from "./PressableScale";
import { Txt } from "./Txt";

export function Hairline({ style }: { style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[{ height: 1, backgroundColor: t.c.hairline }, style]} />;
}

type CardProps = ViewProps & { children: ReactNode; style?: StyleProp<ViewStyle> };

export function Card({ children, style, ...rest }: CardProps) {
  const t = useTheme();
  return (
    <View
      {...rest}
      style={[
        {
          backgroundColor: t.c.s1,
          borderRadius: radius.card,
          borderWidth: 1,
          borderColor: t.c.hairline,
          overflow: "hidden",
          // A 1 px lift under the card on the dark web build (decoration only; the edge is the real 1 px line).
          ...(Platform.OS === "web" && t.isDark ? ({ boxShadow: "0 1px 2px rgba(0, 0, 0, 0.18)" } as object) : null),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** A grouped list on a card: rows keep their own 1 px line below; the last one tucks under the card's edge. */
export function ListCard({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  return (
    <Card testID={testID} style={style}>
      <View style={{ marginBottom: -1 }}>{children}</View>
    </Card>
  );
}

/** A card the whole of which is pressable (file, document, board preview): `state.pressed` over the card. */
export function PressableCard({ children, onPress, style, testID, accessibilityLabel }: { children: ReactNode; onPress: () => void; style?: StyleProp<ViewStyle>; testID?: string; accessibilityLabel?: string }) {
  const t = useTheme();
  return (
    <PressableScale testID={testID} accessibilityLabel={accessibilityLabel} onPress={onPress} minHit={44} pressedStyle={{ backgroundColor: t.c.pressed }} style={[{ borderRadius: radius.card }, style]}>
      <Card style={{ borderRadius: radius.card }}>{children}</Card>
    </PressableScale>
  );
}

type HeaderProps = {
  icon: AnyIconName;
  title: string;
  meta?: string;
  right?: ReactNode;
  bare?: boolean;
  /** Hides the title and meta from screen readers when a label elsewhere already says them (the web artifact card's open target). */
  textHidden?: boolean;
};

export function CardHeader({ icon, title, meta, right, bare, textHidden }: HeaderProps) {
  const t = useTheme();
  const hidden = textHidden ? ({ "aria-hidden": true } as const) : null;
  return (
    <View style={{ height: size.cardHeader, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: space.cardPad, paddingRight: right ? 3 : space.cardPad, borderBottomWidth: bare ? 0 : 1, borderBottomColor: t.c.hairline }}>
      <Icon name={icon} size={14} color={t.c.ink3} />
      <Txt variant="labelStrong" numberOfLines={1} style={{ flexShrink: 1 }} {...hidden}>
        {title}
      </Txt>
      {meta ? (
        <Txt variant="caption" tone="ink3" tabularNums numberOfLines={1} style={{ marginLeft: "auto", paddingLeft: 8 }} {...hidden}>
          {meta}
        </Txt>
      ) : (
        <View style={{ flex: 1 }} />
      )}
      {right}
    </View>
  );
}

export function CardBody({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ padding: space.cardPad }, style]}>{children}</View>;
}

export function CardFooter({ children, right, style }: { children?: ReactNode; right?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: space.cardPad }, style]}>
      {typeof children === "string" ? (
        <Txt variant="caption" tone="ink3">
          {children}
        </Txt>
      ) : (
        children
      )}
      {right ? <View style={{ marginLeft: "auto", flexDirection: "row", gap: 4, alignItems: "center" }}>{right}</View> : null}
    </View>
  );
}

export type DetailLine = { key: string; value: string; mono?: boolean };

/** Details: closed by default; opens to key (ink 3) and value (ink 1, right-aligned) lines. */
export function CardDetails({ lines, label = "Details", open: openProp, onToggle, testID }: { lines: DetailLine[]; label?: string; open?: boolean; onToggle?: (open: boolean) => void; testID?: string }) {
  const t = useTheme();
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  return (
    <View testID={testID} style={{ borderTopWidth: 1, borderTopColor: t.c.hairline }}>
      <PressableScale
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        minHit={44}
        onPress={() => {
          setOwn(!open);
          onToggle?.(!open);
        }}
        pressedStyle={{ backgroundColor: t.c.pressed }}
        style={{ height: size.cardHeader, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.cardPad }}
      >
        <Txt variant="label" tone="ink2">
          {label}
        </Txt>
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon name="chevron-down" size={16} color={t.c.ink3} />
        </View>
      </PressableScale>
      {open ? <KeyValues lines={lines} style={{ paddingHorizontal: space.cardPad, paddingBottom: 10 }} /> : null}
    </View>
  );
}

export function KeyValues({ lines, style }: { lines: DetailLine[]; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={style}>
      {lines.map((l, i) => (
        <View key={`${l.key}-${i}`} style={{ flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 5 }}>
          <Txt variant="label" weight={400} tone="ink3">
            {l.key}
          </Txt>
          <Txt variant={l.mono ? "codeInline" : "label"} weight={l.mono ? undefined : 400} style={{ flexShrink: 1, textAlign: "right" }}>
            {l.value}
          </Txt>
        </View>
      ))}
    </View>
  );
}
