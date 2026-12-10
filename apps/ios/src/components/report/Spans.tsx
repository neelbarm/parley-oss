// Ownership: A paragraph's runs as nested text inside one native text view (never a view per run): text, strong at 600 and inline
// code. No run is a link or an image, so nothing here can be tapped.
import type { Span } from "@parley/core";
import { Txt, type TxtTone } from "../ui/Txt";
import type { TypeName } from "../../theme/theme";
import { capFirst, runsOf } from "./serif";

export function SpanText({ spans, variant = "body", tone = "body", capital, style, testID }: { spans: readonly Span[]; variant?: TypeName; tone?: TxtTone; capital?: boolean; style?: React.ComponentProps<typeof Txt>["style"]; testID?: string }) {
  const runs = runsOf(spans);
  return (
    <Txt variant={variant} tone={tone} style={style} testID={testID}>
      {runs.map((r, i) => {
        const text = i === 0 && capital ? capFirst(r.text) : r.text;
        if (r.t === "strong") return <Txt key={i} variant={variant} weight={600} tone="ink1">{text}</Txt>;
        if (r.t === "code") return <Txt key={i} variant="codeInline" tone="ink1">{text}</Txt>;
        return text;
      })}
    </Txt>
  );
}
