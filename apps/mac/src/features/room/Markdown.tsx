// Ownership: safe markdown for untrusted agent text — Streamdown (word fade), Inter prose, monochrome code.
import { code } from "@streamdown/code";
import { memo, useMemo, type ReactNode } from "react";
import { Streamdown, defaultRehypePlugins, defaultRemarkPlugins, type Components, type ThemeRegistrationAny } from "streamdown";
import { uiActions } from "../../app/uiStore";
import { useReducedMotion } from "../../app/useReducedMotion";

type MdNode = { type: string; value?: string; children?: MdNode[]; data?: Record<string, unknown> };

const MENTION = /([@＠](?:duet|muse|instinct|dots|host|owner|everyone))\b/gi;

function remarkMentions() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      if (!node.children) return;
      const next: MdNode[] = [];
      for (const child of node.children) {
        if (child.type === "text" && child.value && MENTION.test(child.value)) {
          MENTION.lastIndex = 0;
          for (const part of child.value.split(MENTION)) {
            if (!part) continue;
            if (/^[@＠]/.test(part) && MENTION.test(part)) {
              MENTION.lastIndex = 0;
              next.push({ type: "mention", children: [{ type: "text", value: part }], data: { hName: "parley-mention" } });
            } else next.push({ type: "text", value: part });
          }
        } else {
          if (child.type !== "code" && child.type !== "inlineCode" && child.type !== "link") walk(child);
          next.push(child);
        }
      }
      node.children = next;
    };
    walk(tree);
  };
}

const remarkPlugins = [...Object.values(defaultRemarkPlugins), remarkMentions];

type SanitizeSchema = { tagNames?: string[] } & Record<string, unknown>;

/** No raw HTML. Streamdown only widens its sanitize schema by `allowedTags` when the default list is passed unchanged, so the
 * mention tag is added to the schema here (without it the sanitizer drops the tag and a mention reads as plain text). */
const rehypePlugins = Object.entries(defaultRehypePlugins)
  .filter(([key]) => key !== "raw")
  .map(([key, plugin]) => {
    if (key !== "sanitize" || !Array.isArray(plugin)) return plugin;
    const [fn, schema] = plugin as unknown as [unknown, SanitizeSchema];
    return [fn, { ...schema, tagNames: [...(schema.tagNames ?? []), "parley-mention"] }] as unknown as typeof plugin;
  });

/** Monochrome code: `code.dim` for code, `code.comment` for comments. No syntax colours. */
function monoTheme(name: string, type: "light" | "dark"): ThemeRegistrationAny {
  return {
    name,
    type,
    colors: {
      "editor.foreground": "var(--v6-color-code-dim)",
      "editor.background": "transparent",
    },
    tokenColors: [
      { settings: { foreground: "var(--v6-color-code-dim)" } },
      {
        scope: ["comment", "punctuation.definition.comment"],
        settings: { foreground: "var(--v6-color-code-comment)" },
      },
    ],
  };
}

const MONO_LIGHT_THEME = monoTheme("parley-mono-light", "light");
const MONO_DARK_THEME = monoTheme("parley-mono-dark", "dark");

function LinkButton({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
  return (
    <a
      href={href}
      className="md-link"
      onClick={(e) => {
        e.preventDefault();
        uiActions.confirmLink(href);
      }}
      rel="noreferrer noopener"
    >
      {children}
    </a>
  );
}

const components: Components = {
  a: ({ href, children }) => <LinkButton href={href}>{children}</LinkButton>,
  img: ({ alt }) => <span className="md-img-off">Image not loaded{alt ? `: ${alt}` : ""}. Remote images are off.</span>,
  "parley-mention": ({ children }) => <b className="mention-token">{children as ReactNode}</b>,
};

type Props = { text: string; streaming?: boolean; className?: string };

export const Markdown = memo(function Markdown({ text, streaming = false, className }: Props) {
  const reduced = useReducedMotion();
  const animated = useMemo(
    () => (reduced ? false : ({ animation: "fadeIn", duration: 120, easing: "ease", sep: "word" } as const)),
    [reduced],
  );
  return (
    <Streamdown
      className={`md ${className ?? ""}`}
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      animated={animated}
      skipHtml
      rehypePlugins={rehypePlugins}
      remarkPlugins={remarkPlugins}
      allowedTags={{ "parley-mention": [] }}
      components={components}
      plugins={{ code }}
      shikiTheme={[MONO_LIGHT_THEME, MONO_DARK_THEME]}
      controls={{ code: { copy: true, download: false }, table: false }}
      linkSafety={{ enabled: false }}
    >
      {text}
    </Streamdown>
  );
});
