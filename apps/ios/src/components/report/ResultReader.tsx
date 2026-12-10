// Ownership: The result in review as a full-screen reader (iPhone): a top bar (back, the task name in `headline`, a menu,
// close), the arranged page, and a dock that is always on screen with "Send it back" and **Accept the result**. Send it back opens one line
// for the lead above the same two buttons. Accept is off until the text is mounted and sends the hash of exactly the bytes both views draw.
// FINISH: the owner's finish line sits in the dock above the two buttons, so it is in view when the owner decides: one line until the owner opens it (FINISH
// review: the open list took 40% of a 393 x 852 screen); while Send it back is open the box
// starts with what is not met and not checked, and the list steps aside for the keyboard.
import { TASK_COPY, type TaskFinishCheck } from "@parley/core";
import { useState } from "react";
import { Platform, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { TaskReleaseItem } from "../../data/tasks/types";
import { nameOf, type ResultSections } from "../../room/taskWords";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius, type } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { AppMenu } from "../ui/AppMenu";
import { Bar } from "../ui/Bar";
import { Button, IconButton, TextButton } from "../ui/Buttons";
import { Dot } from "../ui/Dot";
import { Txt } from "../ui/Txt";
import type { MenuItem } from "../ui/UiProvider";
import { BoardFacts } from "./BoardFacts";
import { FinishLine } from "./FinishLine";
import { Hero } from "./Hero";
import { ReportView, type Credited } from "./ReportView";

export type ResultReaderProps = {
  title: string;
  lead: Credited;
  /** The filed text, or null while it has not loaded. */
  text: string | null;
  credited: readonly Credited[];
  meta: string;
  sections: ResultSections;
  releases: TaskReleaseItem[];
  onClose: () => void;
  menu: MenuItem[];
  onMenu: (id: string) => void;
  acceptLabel: string;
  sendBackLabel: string;
  acceptBusy: boolean;
  onAccept: () => void;
  sendBackOpen: boolean;
  onSendBackOpen: (open: boolean) => void;
  note: string;
  onNote: (v: string) => void;
  sendBusy: boolean;
  onSend: () => void;
  takeOverLabel: string;
  takeOverBusy: boolean;
  onTakeOver: () => void;
  /** A council's verdict: "How they got here" replaces the board's card (a council has no board). */
  council?: React.ReactNode;
  /** FINISH: the owner's finish line and the filer's checks; nothing is drawn without a line. */
  doneWhen?: readonly string[];
  checks?: readonly TaskFinishCheck[];
};

function Release({ releases }: { releases: TaskReleaseItem[] }) {
  const t = useTheme();
  if (!releases.length) return null;
  return (
    <View testID="release-list" style={{ gap: 6, marginTop: 14 }}>
      <Txt variant="caption" tone="ink2">Accepting also shares these with the room:</Txt>
      {releases.map((r) => (
        <View key={r.artifactId} testID={`release-${r.artifactId}`} accessible accessibilityLabel={`${r.title}, ${r.kind}, by ${nameOf(r.author)}`} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 }}>
          <Dot color={hueFor(t, r.author)} px={7} />
          <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}>{r.title}</Txt>
          <Txt variant="caption" tone="ink3">{r.kind}</Txt>
        </View>
      ))}
    </View>
  );
}

export function ResultReader(p: ResultReaderProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [focus, setFocus] = useState(false);
  // The note box grows with its text (a prefilled Send it back runs to three lines), up to a cap that keeps the buttons in reach.
  const [noteH, setNoteH] = useState(72);
  const top = Platform.OS === "ios" ? 8 : insets.top;
  const after = (
    <View>
      {p.council ? p.council : <BoardFacts sections={p.sections} />}
      <Release releases={p.releases} />
      <Txt variant="caption" tone="ink3" style={{ marginTop: 14 }}>{p.council ? `${p.lead.name} wrote the verdict. Parley arranged the section above from the rounds. Accepting files it; nothing is sent anywhere.` : `${p.lead.name} wrote the result. Parley wrote the card above from the board. Accepting files it; nothing is sent anywhere.`}</Txt>
      <TextButton label={p.takeOverLabel} disabled={p.takeOverBusy} onPress={p.onTakeOver} style={{ marginTop: 6 }} />
    </View>
  );
  return (
    <View testID="task-result" style={{ flex: 1, backgroundColor: t.c.ground }}>
      <Bar edge="top" style={{ paddingTop: top, zIndex: 2 }}>
        <View style={{ height: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 2 }}>
          <IconButton icon="chevron-left" label="Back" iconSize={20} onPress={p.onClose} />
          <Txt variant="headline" numberOfLines={1} accessibilityRole="header" style={{ flex: 1, paddingLeft: 4 }}>{p.title}</Txt>
          <AppMenu items={p.menu} onSelect={p.onMenu} accessibilityLabel="More">
            <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Icon name="more" size={20} color={t.c.ink2} />
            </View>
          </AppMenu>
          <IconButton icon="x" label="Close" iconSize={20} onPress={p.onClose} />
        </View>
      </Bar>
      {p.text !== null ? (
        <ReportView text={p.text} credited={p.credited} lead={p.lead} meta={p.meta} fallbackTitle={p.title} after={after} />
      ) : (
        <View style={{ flex: 1 }}>
          <Hero hero={{ by: p.lead, meta: p.meta, title: p.title }} />
          <View style={{ padding: 20 }}>
            <Txt variant="body" tone="ink2">{TASK_COPY.result.noResult}</Txt>
          </View>
        </View>
      )}
      <Bar edge="bottom" testID="result-dock" style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 16) + (Platform.OS === "web" ? 14 : 0), gap: 10 }}>
        {p.sendBackOpen ? null : <FinishLine collapsible doneWhen={p.doneWhen} checks={p.checks} byName={p.lead.name} />}
        {p.sendBackOpen ? (
          <View testID="send-back-field">
            <TextInput
              value={p.note}
              onChangeText={p.onNote}
              placeholder={`One line for ${p.lead.name}`}
              placeholderTextColor={t.c.ink3}
              accessibilityLabel="Note for the lead"
              multiline
              onContentSizeChange={(e) => setNoteH(Math.min(144, Math.max(72, Math.ceil(e.nativeEvent.contentSize.height) + (Platform.OS === "web" ? 0 : 20))))}
              onFocus={() => setFocus(true)}
              onBlur={() => setFocus(false)}
              selectionColor={t.c.ink1}
              keyboardAppearance={t.isDark ? "dark" : "light"}
              style={{ ...type.body, color: t.c.ink1, minHeight: 72, height: noteH, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.card, borderWidth: 1, borderColor: focus ? t.c.focus : t.c.line2, backgroundColor: t.c.s1, textAlignVertical: "top", ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null) }}
            />
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {p.sendBackOpen ? (
            <>
              <Button label="Cancel" align="grow" onPress={() => p.onSendBackOpen(false)} />
              <Button label={p.sendBackLabel} kind="primary" align="grow" busy={p.sendBusy} onPress={p.onSend} />
            </>
          ) : (
            <>
              <Button label={p.sendBackLabel} align="grow" onPress={() => p.onSendBackOpen(true)} />
              <Button label={p.acceptLabel} kind="primary" align="grow" disabled={p.text === null} busy={p.acceptBusy} onPress={p.onAccept} />
            </>
          )}
        </View>
        {p.releases.length > 0 && !p.sendBackOpen ? (
          // The list itself sits under the page; Accept is always in reach, so the dock says what else it shares (TB4 S2).
          <Txt variant="caption" tone="ink2" testID="dock-release">{`Accepting also shares ${p.releases.length === 1 ? "1 document" : `${p.releases.length} documents`} with the room.`}</Txt>
        ) : null}
        {p.text === null && !p.sendBackOpen ? (
          <Txt variant="caption" tone="ink2" testID="accept-needs-text">You can accept it once its text has loaded.</Txt>
        ) : null}
      </Bar>
    </View>
  );
}
