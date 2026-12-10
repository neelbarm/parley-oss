// Ownership: The mention picker: a menu (surface overlay, radius 12, padding 4) anchored above the composer, one
// row per agent with its dot, its name and its honest mode in `caption` ink 3. Rows are 44 px with radius 8 like every menu row.
import type { MentionCandidate } from "@parley/core";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Dot } from "../ui/Dot";
import { Enter } from "../ui/Enter";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { elev } from "../ui/UiProvider";

const MODE_LABEL = { connected: "connected", ping: "Ping only", paste: "paste" } as const;

export function MentionPicker({ candidates, onPick }: { candidates: MentionCandidate[]; onPick: (c: MentionCandidate) => void }) {
  const t = useTheme();
  if (!candidates.length) return null;
  return (
    <Enter kind="pop" exit accessibilityRole="menu" accessibilityLabel="Mention someone" style={{ backgroundColor: t.c.overlay, borderRadius: radius.card, padding: 4, ...elev(t.c.elev.overlay, t.c.line2) }}>
      {candidates.map((c) => (
        <PressableScale
          key={c.handle}
          accessibilityRole="menuitem"
          accessibilityLabel={`Mention ${c.label}${c.mode && c.mode !== "connected" ? `, ${MODE_LABEL[c.mode]}` : ""}${c.paused ? ", paused" : ""}`}
          onPress={() => onPick(c)}
          style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 44, paddingHorizontal: 10, borderRadius: radius.small }}
          pressedStyle={{ backgroundColor: t.c.pressed }}
        >
          <View style={{ width: 18, alignItems: "center" }}>{c.handle === "everyone" ? <Icon name="at" size={16} color={t.c.ink2} /> : <Dot color={hueFor(t, c.handle)} />}</View>
          <Txt variant="body">{c.label}</Txt>
          <View style={{ flex: 1 }} />
          <Txt variant="caption" tone="ink3">
            {c.paused ? "paused" : (c.roleHint ?? (c.mode && c.mode !== "connected" ? MODE_LABEL[c.mode] : ""))}
          </Txt>
        </PressableScale>
      ))}
    </Enter>
  );
}
