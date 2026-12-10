// Ownership: a paragraph's text spans. One paragraph can hold about 25k spans, so neighbours of one kind merge and
// past a small bound the rest is a single text node (the words stay, the emphasis goes). Plain text only: never markup, never a link.
import { Fragment, type ReactNode } from "react";
import type { Span } from "@parley/core";

/** The most nodes one paragraph draws before the rest becomes one plain text node. */
export const SPAN_NODE_LIMIT = 160;

export function mergeSpans(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && last.t === s.t) last.text += s.text;
    else out.push({ t: s.t, text: s.text });
  }
  return out;
}

export function Spans({ spans, capital }: { spans: readonly Span[]; /** Draw the first letter as a capital (a point's value after its label). */ capital?: boolean }) {
  const merged = mergeSpans(spans);
  const head = merged.slice(0, SPAN_NODE_LIMIT);
  const tail = merged.slice(SPAN_NODE_LIMIT);
  const nodes: ReactNode[] = head.map((s, i) => {
    const text = i === 0 && capital ? s.text.charAt(0).toUpperCase() + s.text.slice(1) : s.text;
    if (s.t === "strong") return <strong key={i}>{text}</strong>;
    if (s.t === "code") return <code key={i} className="rd-code">{text}</code>;
    return <Fragment key={i}>{text}</Fragment>;
  });
  if (tail.length > 0) nodes.push(<Fragment key="rest">{tail.map((s) => s.text).join("")}</Fragment>);
  return <>{nodes}</>;
}
