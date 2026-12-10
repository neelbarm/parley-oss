// Ownership: Prose markdown on the web preview — our safe inline renderer (no raw HTML, no remote images).
import { InlineMarkdown } from "./InlineText";

export type ProseMarkdownProps = { markdown: string; onLink: (url: string) => void; streaming?: boolean; selectable?: boolean; document?: boolean; editorial?: boolean };

export function ProseMarkdown({ markdown, onLink, document, editorial }: ProseMarkdownProps) {
  return <InlineMarkdown markdown={markdown} onLink={onLink} document={Boolean(document)} editorial={Boolean(editorial)} />;
}
