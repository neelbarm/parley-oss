// Ownership: Reactions under a message: a chip per glyph, 8 below the
// message, 6 apart, in glyph order: 26 high, radius 8, a hairline, a 12 px Lucide icon in ink 2, then who reacted as 6 px dots in
// the order they reacted (you are an ink 1 dot). No numbers, no words. A chip you are in sits on surface 2 with an ink 1 icon.
// Tapping a chip opens a popover with each reactor's dot, name, glyph word and the note. The 44 pt hit area is hit slop.
import { PARTICIPANT_DEFAULTS, REACTION_LABELS, type ParticipantHandle } from "@parley/core";
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, View } from "react-native";
import type { FeedMessage, GlyphView } from "../../data/types";
import { capsuleLabel, capsulesOf, glyphIcon } from "../../room/reactions";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius, space } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Dot } from "../ui/Dot";
import { Enter } from "../ui/Enter";
import { HitArea } from "../ui/HitArea";
import { Txt } from "../ui/Txt";
import { useUi } from "../ui/UiProvider";

function Reactor({ who }: { who: ParticipantHandle }) {
  const t = useTheme();
  return <Dot testID={who === "owner" ? "owner-dot" : undefined} color={hueFor(t, who)} px={6} />;
}

/** The popover body: per reactor the dot, the name in `labelStrong`, the glyph word in `caption` ink 3, then the note in `callout` ink 2. */
function NotesBody({ group }: { group: GlyphView }) {
  return (
    <View testID="reaction-popover" style={{ gap: 10 }}>
      {group.participants.map((who) => {
        const note = group.notes.find((n) => n.participant === who)?.note.trim();
        return (
          <View key={who} style={{ gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Reactor who={who} />
              <Txt variant="labelStrong">{who === "owner" ? "You" : PARTICIPANT_DEFAULTS[who].displayName}</Txt>
              <Txt variant="caption" tone="ink3">
                {REACTION_LABELS[group.glyph]}
              </Txt>
            </View>
            {note ? (
              <Txt variant="callout" tone="ink2" style={{ paddingLeft: 14 }}>
                {note}
              </Txt>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function Chip({ group, open, onOpen }: { group: GlyphView; open: boolean; onOpen: (anchor: ComponentRef<typeof View> | null) => void }) {
  const t = useTheme();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const icon = glyphIcon(group.glyph);
  const mine = group.participants.includes("owner");
  const pad = (44 - 26) / 2;
  return (
    <Pressable
      ref={ref}
      testID={`capsule-${group.glyph}`}
      accessibilityRole="button"
      accessibilityLabel={capsuleLabel(group)}
      accessibilityState={{ expanded: open }}
      onPress={() => onOpen(ref.current)}
      hitSlop={{ top: pad, bottom: pad, left: 4, right: 4 }}
      style={{
        height: 26,
        borderRadius: radius.small,
        paddingHorizontal: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        backgroundColor: mine || open ? t.c.s2 : "transparent",
        borderWidth: 1,
        borderColor: t.c.hairline,
      }}
    >
      {icon ? <Icon name={icon} size={12} color={mine ? t.c.ink1 : t.c.ink2} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
        {group.participants.map((who) => (
          <Reactor key={who} who={who} />
        ))}
      </View>
      <HitArea slop={{ top: pad, bottom: pad, left: 4, right: 4 }} />
    </Pressable>
  );
}

/** The chips for one message, hanging under it. `side` is the speaker's side (yours right, agents indented 15). */
export function ReactionCapsules({ message, side }: { message: Pick<FeedMessage, "id" | "glyphs">; side: "left" | "right" }) {
  const ui = useUi();
  const [openGlyph, setOpenGlyph] = useState<string | null>(null);
  const groups = capsulesOf(message);
  if (!groups.length) return null;
  return (
    <Enter
      kind="rise"
      testID="reaction-capsules"
      style={{ flexDirection: "row", gap: 6, marginTop: 8, alignSelf: side === "right" ? "flex-end" : "flex-start", ...(side === "left" ? { marginLeft: space.textIndent } : null) }}
    >
      {groups.map((g) => (
        <Chip
          key={g.glyph}
          group={g}
          open={openGlyph === g.glyph}
          onOpen={(node) => {
            setOpenGlyph(g.glyph);
            node?.measureInWindow((x, y, width, height) => ui.openPopover({ anchor: { x, y, width, height }, content: <NotesBody group={g} />, onClose: () => setOpenGlyph(null) }));
          }}
        />
      ))}
    </Enter>
  );
}
