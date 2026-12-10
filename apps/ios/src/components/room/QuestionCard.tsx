// Ownership: The question card — a header-less card: the question in `bodyStrong`, then option rows
// over hairlines (44 px, a key cap with the number, the option in `callout` ink 1), the last row with free text allowed
// ("Or say it in your own words", an outlined cap with a plus), and a footer ("Open until Friday"). Options are never primary
// buttons, so it cannot be mistaken for an approval. States: open, answering (the tapped row presses, the rest drop to 40%),
// answered (the chosen row keeps ink 1 and its cap becomes `primary.fill`, the rest ink 3), closed (rows ink 3, not pressable).
// It renders from `question`, never from the message text. Answering calls `actions.answerQuestion`, which makes the server
// post exactly one message of the owner's; offline it is disabled and says why in one sentence.
import { useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useRoomActions, useRoomSelector } from "../../data/RoomContext";
import type { QuestionView } from "../../data/types";
import { formatShortTime } from "../../lib/format";
import { haptics } from "../../lib/haptics";
import { answeredLine, cardAccessibilityLabel, cardLabel, questionState } from "../../room/questions";
import { QUESTION_COPY } from "../../room/questionCopy";
import { useFlash } from "../../room/threadNav";
import { fontFamily } from "../../theme/fonts";
import { useTheme } from "../../theme/ThemeProvider";
import { balanceWrap, hueFor, radius, size, type } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Card } from "../ui/Card";
import { Dot } from "../ui/Dot";
import { Enter } from "../ui/Enter";
import { KeyCap } from "../ui/KeyCap";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

const isWeb = typeof document !== "undefined";
const ROW = 44;

export function QuestionCard({ messageId, question }: { messageId: string; question: QuestionView }) {
  const t = useTheme();
  const actions = useRoomActions();
  const members = useRoomSelector((v) => v.state.members);
  const offline = useRoomSelector((v) => v.state.connection === "offline");
  const flashing = useFlash(messageId);
  const s = questionState(question, members);
  const open = s.kind === "open";
  const [busy, setBusy] = useState<number | "text" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  // The first tap wins: a second tap while the round trip runs does nothing (one message, never two).
  const locked = useRef(false);

  const submit = async (answer: { option: number } | { text: string }, which: number | "text") => {
    if (locked.current || offline) return;
    locked.current = true;
    setBusy(which);
    setError(null);
    haptics.selection();
    try {
      await actions.answerQuestion(question, answer);
    } catch (err) {
      locked.current = false;
      setBusy(null);
      setError(err instanceof Error ? err.message : QUESTION_COPY.answerFailed);
    }
  };

  const dim = (i: number | "text") => (busy !== null && busy !== i) || offline;
  const label = cardAccessibilityLabel(question, s, formatShortTime);
  const answered = s.kind === "answered";
  const closed = s.kind === "closed";
  // Which row was chosen once answered: the option whose text the answer line names (a free-text answer chooses the last row).
  const chosen = answered ? question.options.findIndex((o) => answeredLine(s).includes(o)) : -1;

  return (
    <Card testID="question-card" accessible={!open} accessibilityLabel={open ? undefined : label} style={flashing ? { borderColor: t.c.line2 } : undefined}>
      {/* Open: the label and the question are one element ("Question from Muse. Which night…? Four options."); the options stay buttons. */}
      <View testID="question-head" accessible={open} accessibilityLabel={open ? label : undefined} style={{ padding: 12, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Dot color={hueFor(t, question.agent)} px={6} />
          <Txt testID="question-label" variant="caption" tone="ink3">
            {cardLabel(question)}
          </Txt>
        </View>
        {/* Plain text: nothing in a question is a link or a mention. */}
        <Txt testID="question-text" variant="bodyStrong" tone={open ? "ink1" : "ink2"} style={balanceWrap}>
          {question.text}
        </Txt>
      </View>

      {open ? (
        <View testID="question-options" style={{ borderTopWidth: 1, borderTopColor: t.c.hairline }}>
          {question.options.map((option, i) => (
            <PressableScale
              key={`${i}:${option}`}
              testID={`question-option-${i}`}
              accessibilityRole="button"
              accessibilityLabel={option}
              accessibilityState={{ disabled: dim(i) && busy !== i }}
              disabled={offline || (busy !== null && busy !== i)}
              dimWhenDisabled={false}
              onPress={() => void submit({ option: i }, i)}
              visualSize={{ height: ROW }}
              pressedStyle={{ backgroundColor: t.c.pressed }}
              style={{ minHeight: ROW, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.c.hairline, opacity: dim(i) ? 0.4 : 1 }}
            >
              <KeyCap label={String(i + 1)} />
              <Txt variant="callout" tone="ink1" style={{ flex: 1 }}>
                {option}
              </Txt>
            </PressableScale>
          ))}
          {question.allowText ? (
            <View testID="question-field" style={{ minHeight: ROW, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12, paddingRight: 8, borderBottomWidth: 1, borderBottomColor: t.c.hairline, opacity: dim("text") ? 0.4 : 1 }}>
              <KeyCap outline />
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                editable={!offline && busy === null}
                maxLength={1000}
                placeholder={QUESTION_COPY.placeholder}
                placeholderTextColor={t.c.ink3}
                accessibilityLabel={QUESTION_COPY.placeholder}
                returnKeyType="send"
                onSubmitEditing={() => draft.trim() && void submit({ text: draft.trim() }, "text")}
                style={[{ flex: 1, minHeight: ROW - 2, color: t.c.ink1, fontFamily: fontFamily("sans", 400), fontSize: type.callout.fontSize, letterSpacing: type.callout.letterSpacing }, isWeb ? ({ outlineStyle: "none" } as object) : null]}
              />
              {focused || draft.trim() ? (
                // Send sits at the right end of the field, only inside the focused field; it sends only the owner's own words.
                <Pressable
                  testID="question-send"
                  accessibilityRole="button"
                  accessibilityLabel={QUESTION_COPY.send}
                  disabled={!draft.trim() || offline || busy !== null}
                  onPress={() => void submit({ text: draft.trim() }, "text")}
                  style={{ width: size.send, height: size.send, borderRadius: radius.small, alignItems: "center", justifyContent: "center", backgroundColor: draft.trim() ? t.c.primary : t.c.s3 }}
                >
                  <Icon name="arrow-up" size={18} color={draft.trim() ? t.c.onPrimary : t.c.ink4} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {offline || error ? (
            <Txt testID="question-note" variant="caption" tone={error && !offline ? "danger" : "ink2"} accessibilityLiveRegion="polite" style={{ padding: 12 }}>
              {offline ? QUESTION_COPY.offline : error}
            </Txt>
          ) : null}
        </View>
      ) : null}

      {answered ? (
        <Enter kind="fade" testID="question-answered" style={{ borderTopWidth: 1, borderTopColor: t.c.hairline }}>
          {question.options.map((option, i) => (
            <View key={`${i}:${option}`} style={{ minHeight: ROW, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
              <KeyCap label={String(i + 1)} primary={i === chosen} />
              <Txt variant="callout" tone={i === chosen ? "ink1" : "ink3"} style={{ flex: 1 }}>
                {option}
              </Txt>
              {i === chosen ? (
                <Txt variant="caption" tone="ink3" tabularNums>
                  {s.at !== null ? `you, ${formatShortTime(s.at)}` : "you"}
                </Txt>
              ) : null}
            </View>
          ))}
          {chosen < 0 ? (
            <View style={{ paddingHorizontal: 12, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name="check" size={14} color={t.c.ink1} />
              <Txt variant="callout" tone="ink1" style={{ flexShrink: 1 }}>
                {answeredLine(s)}
              </Txt>
              <Txt variant="caption" tone="ink3" tabularNums>
                {s.at !== null ? `you, ${formatShortTime(s.at)}` : "you"}
              </Txt>
            </View>
          ) : null}
        </Enter>
      ) : null}

      {closed ? (
        <View style={{ borderTopWidth: 1, borderTopColor: t.c.hairline }}>
          {question.options.map((option, i) => (
            <View key={`${i}:${option}`} style={{ minHeight: ROW, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
              <KeyCap label={String(i + 1)} />
              <Txt variant="callout" tone="ink3" style={{ flex: 1 }}>
                {option}
              </Txt>
            </View>
          ))}
          <Txt testID="question-closed" variant="callout" tone="ink2" style={{ padding: 12 }}>
            {s.sentence}
          </Txt>
        </View>
      ) : null}

      <View style={{ minHeight: 32, justifyContent: "center", paddingHorizontal: 12 }}>
        <Txt testID="question-footer" variant="caption" tone="ink3" tabularNums numberOfLines={1}>
          {s.footer}
        </Txt>
      </View>
    </Card>
  );
}
