// Ownership: Untrusted agent message body — core-split prose/code segments, neutralised before rendering. Prose is
// Newsreader on the ground; code is a solid sheet with keywords in the author's hue (DESIGN-V4 §9.3, §9.5).
import { prepareProse } from "../../lib/prepareProse";
import { splitMarkdownSegments, type ParticipantHandle } from "@parley/core";
import { useMemo } from "react";
import { View } from "react-native";
import { CodeBlock } from "./CodeBlock";
import { ProseMarkdown } from "./ProseMarkdown";

type Props = { text: string; onLink: (url: string) => void; streaming?: boolean; selectable?: boolean; author?: ParticipantHandle; document?: boolean; /** The artifact reader's editorial headings. */ editorial?: boolean };

export function AgentMarkdown({ text, onLink, streaming, selectable, author, document, editorial }: Props) {
  const segments = useMemo(() => splitMarkdownSegments(text), [text]);
  return (
    <View style={{ gap: 10 }}>
      {segments.map((s, i) =>
        s.type === "code" ? (
          <CodeBlock key={i} code={s.code} info={s.info} closed={s.closed} {...(author ? { author } : {})} />
        ) : (
          <ProseMarkdown key={i} markdown={prepareProse(s.text)} onLink={onLink} streaming={Boolean(streaming) && i === segments.length - 1} selectable={Boolean(selectable)} document={Boolean(document)} editorial={Boolean(editorial)} />
        ),
      )}
    </View>
  );
}
