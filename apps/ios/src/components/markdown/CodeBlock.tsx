// Ownership: The code card: a card with a `file-code` header (name, "language, version", Copy), up to 12 lines
// of mono `code` with line numbers (ink 3, right-aligned in a 34 px gutter), added lines on `code.addedFill`, monochrome, and
// "Show all N lines" below 12. Never wraps: it scrolls sideways. The accessibility label carries the code itself.
import * as Clipboard from "expo-clipboard";
import { useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { fontFamily } from "../../theme/fonts";
import { IconButton, TextButton } from "../ui/Buttons";
import { Card, CardHeader, Hairline } from "../ui/Card";
import { useUi } from "../ui/UiProvider";
import { tokenizeCode } from "./codeTokens";

export const CODE_PREVIEW_LINES = 12;

type Props = {
  code: string;
  /** The fence info or file name ("bash nightly-backup.sh"): the first word with a dot is the title, else the language. */
  info: string;
  closed?: boolean;
  /** Meta at the right of the header ("zsh, v2"). Defaults to the language. */
  meta?: string;
  /** 1-based lines drawn as added. */
  added?: number[];
  /** Show every line (the viewer); otherwise at most 12 and a footer. */
  all?: boolean;
  onShowAll?: () => void;
};

function titleOf(info: string): { title: string; lang: string } {
  const words = info.trim().split(/\s+/).filter(Boolean);
  const file = words.find((w) => /\.[A-Za-z0-9]{1,8}$/.test(w));
  const lang = words.find((w) => w !== file) ?? "";
  return { title: file ?? (lang || "Code"), lang };
}

/** The lines of a code card; shared by the chat card and the viewer. */
export function CodeLines({ code, info, added, max }: { code: string; info: string; added?: number[]; max?: number }) {
  const t = useTheme();
  const all = useMemo(() => tokenizeCode(code, info), [code, info]);
  const lines = max ? all.slice(0, max) : all;
  const mono = fontFamily("mono", 400);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 8, minWidth: "100%" }}>
      <View>
        {lines.map((line, li) => (
          <View key={li} style={{ flexDirection: "row", minHeight: 20, backgroundColor: added?.includes(li + 1) ? t.c.code.addedFill : "transparent", paddingRight: 12 }}>
            <Text style={{ width: 34, paddingRight: 12, textAlign: "right", fontFamily: mono, fontSize: 13, lineHeight: 20, color: t.c.ink3, fontVariant: ["tabular-nums"] }}>{li + 1}</Text>
            <Text selectable style={{ fontFamily: mono, fontSize: 13, lineHeight: 20, letterSpacing: 0, color: added?.includes(li + 1) ? t.c.code.ink : t.c.code.dim }}>
              {line.length === 0
                ? " "
                : line.map((tok, ti) => (
                    <Text key={ti} style={tok.kind === "comment" ? { color: t.c.code.comment } : undefined}>
                      {tok.text}
                    </Text>
                  ))}
            </Text>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

export function CodeBlock({ code, info, closed = true, meta, added, all, onShowAll }: Props) {
  const ui = useUi();
  const { title, lang } = titleOf(info);
  const total = useMemo(() => tokenizeCode(code, info).length, [code, info]);
  const [open, setOpen] = useState(false);
  const limited = !all && !open && total > CODE_PREVIEW_LINES;
  const copy = () => {
    void Clipboard.setStringAsync(code).then(() => ui.toast("Code copied"));
  };
  return (
    <Card
      accessibilityLabel={`Code${info.trim() ? `, ${info.trim()}` : ""}. ${code.length > 1500 ? `${code.slice(0, 1500)} and more` : code}`}
      {...({ accessibilityActions: closed ? [{ name: "copy", label: "Copy code" }] : [], onAccessibilityAction: copy } as object)}
    >
      <CardHeader icon="file-code" title={title} meta={closed ? (meta ?? lang) : "writing"} right={closed ? <IconButton icon="copy" label="Copy code" onPress={copy} box={30} iconSize={16} /> : undefined} />
      <CodeLines code={code} info={info} added={added} max={limited ? CODE_PREVIEW_LINES : undefined} />
      {limited ? (
        <>
          <Hairline />
          <View style={{ minHeight: 32, justifyContent: "center", paddingHorizontal: 12 }}>
            <TextButton quiet label={`Show all ${total} lines`} onPress={() => (onShowAll ? onShowAll() : setOpen(true))} />
          </View>
        </>
      ) : null}
    </Card>
  );
}
