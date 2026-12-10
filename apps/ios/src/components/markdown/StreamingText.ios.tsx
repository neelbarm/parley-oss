// Ownership: Moment 2 on iPhone — frame-coalesced text from core fed to enriched-markdown's native tail fade.
import { prepareProse } from "../../lib/prepareProse";
import { useMotionPrefs } from "../../theme/ThemeProvider";
import { ProseMarkdown } from "./ProseMarkdown";
import { useStreamChunks } from "./StreamingText";

export function StreamingText({ text }: { text: string }) {
  const { reduceMotion } = useMotionPrefs();
  const snap = useStreamChunks(text, reduceMotion);
  return <ProseMarkdown markdown={prepareProse(snap?.revealedText ?? "")} onLink={() => undefined} streaming />;
}
