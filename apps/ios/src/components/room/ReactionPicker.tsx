// Ownership: The reaction picker: one overlay row of five cells, 48 x 52 on iPhone (the first row of the long-press
// menu), an 18 px Lucide icon over its word in `tab` type, always together ("a bookmark alone does not say Keep"). The cell for a
// glyph you have set sits on `state.selected` in ink 1. Cells are toggle buttons named by their word.
import { REACTION_LABELS, type ReactionGlyph } from "@parley/core";
import { View } from "react-native";
import { glyphIcon } from "../../room/reactions";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

export const PICKER_CELL = { width: 48, height: 52 } as const;

export function ReactionPickerCells({ glyphs, active, cell = PICKER_CELL, onPick }: { glyphs: readonly ReactionGlyph[]; active: ReadonlySet<ReactionGlyph>; cell?: { width: number; height: number }; onPick: (g: ReactionGlyph) => void }) {
  const t = useTheme();
  return (
    <View testID="reaction-picker" accessibilityRole="toolbar" accessibilityLabel="React" style={{ flexDirection: "row", justifyContent: "space-between" }}>
      {glyphs.map((g) => {
        const icon = glyphIcon(g);
        const on = active.has(g);
        return (
          <PressableScale
            key={g}
            testID={`picker-${g}`}
            accessibilityRole="button"
            accessibilityLabel={REACTION_LABELS[g]}
            accessibilityState={{ selected: on }}
            onPress={() => onPick(g)}
            visualSize={cell}
            minHit={Math.min(cell.width, cell.height)}
            pressedStyle={{ backgroundColor: t.c.pressed }}
            style={{ width: cell.width, height: cell.height, borderRadius: radius.small, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: on ? t.c.selected : "transparent" }}
          >
            {icon ? <Icon name={icon} size={18} color={on ? t.c.ink1 : t.c.ink2} /> : null}
            <Txt variant="tab" color={on ? t.c.ink1 : t.c.ink2}>
              {REACTION_LABELS[g]}
            </Txt>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** The standalone picker overlay that replaces the web hover bar's React button (surface overlay, radius 12, padding 4). */
export function ReactionPickerCapsule({ glyphs, active, onPick }: { glyphs: readonly ReactionGlyph[]; active: ReadonlySet<ReactionGlyph>; onPick: (g: ReactionGlyph) => void }) {
  const t = useTheme();
  return (
    <View testID="reaction-picker-capsule" style={{ backgroundColor: t.c.overlay, borderRadius: radius.card, padding: 4, alignSelf: "flex-start", boxShadow: t.c.elev.overlay } as object}>
      <ReactionPickerCells glyphs={glyphs} active={active} cell={{ width: 52, height: 46 }} onPick={onPick} />
    </View>
  );
}
