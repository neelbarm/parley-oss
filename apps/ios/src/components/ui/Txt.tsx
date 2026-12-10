// Ownership: Text primitive bound to the v6 type roles and inks. Body-size roles scale with Dynamic
// Type up to 1.3x; tab labels and count badges do not. Colour is always an ink, never an agent's colour.
import { Text, type TextProps, type TextStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { PROSE_MAX_SCALE, tabular, type, weighted, type TypeName } from "../../theme/theme";

export type TxtTone = "ink1" | "body" | "ink2" | "ink3" | "ink4" | "onPrimary" | "danger" | "warning" | "success";

type Props = TextProps & {
  variant?: TypeName;
  tone?: TxtTone;
  /** Same role, another cut (600 for a bold run or a mention, 500 for a table's first column). */
  weight?: number;
  /** Force tabular figures (times, counts, sizes, versions). */
  tabularNums?: boolean;
  color?: string;
  align?: TextStyle["textAlign"];
};

const FIXED: ReadonlySet<TypeName> = new Set<TypeName>(["tab", "micro"]);

export function Txt({ variant = "body", tone = "ink1", weight, tabularNums, color, align, style, ...rest }: Props) {
  const t = useTheme();
  const toneColor: Record<TxtTone, string> = {
    ink1: t.c.ink1,
    body: t.c.inkBody,
    ink2: t.c.ink2,
    ink3: t.c.ink3,
    ink4: t.c.ink4,
    onPrimary: t.c.onPrimary,
    danger: t.c.danger,
    warning: t.c.warning,
    success: t.c.success,
  };
  return (
    <Text
      maxFontSizeMultiplier={FIXED.has(variant) ? 1 : PROSE_MAX_SCALE}
      style={[type[variant], { color: color ?? toneColor[tone] }, weight ? weighted(variant, weight) : null, tabularNums ? tabular : null, align ? { textAlign: align } : null, style]}
      {...rest}
    />
  );
}
