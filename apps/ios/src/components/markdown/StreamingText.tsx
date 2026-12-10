// Ownership: Moment 2 on the web preview — core StreamingTextChunker (1 commit/frame). The revealed words render through
// the same safe inline renderer as a finished message, so `**bold**` and `code` never show as raw syntax mid-stream.
import { prepareProse } from "../../lib/prepareProse";
import { StreamingTextChunker, type StreamChunkerSnapshot } from "@parley/core";
import { useEffect, useRef, useState } from "react";
import { useMotionPrefs } from "../../theme/ThemeProvider";
import { hideOpenMarkers } from "./hideOpenMarkers";
import { InlineMarkdown } from "./InlineText";

export function useStreamChunks(target: string, reduceMotion: boolean): StreamChunkerSnapshot | null {
  const [snap, setSnap] = useState<StreamChunkerSnapshot | null>(null);
  const chunker = useRef<StreamingTextChunker | null>(null);
  if (!chunker.current) {
    chunker.current = new StreamingTextChunker({
      reducedMotion: reduceMotion,
      wordsPerFrame: 2,
      scheduler: {
        requestFrame: (cb) => requestAnimationFrame(cb),
        cancelFrame: (h) => cancelAnimationFrame(h),
        now: () => Date.now(),
      },
      onCommit: setSnap,
    });
  }
  useEffect(() => {
    chunker.current?.setTargetText(target);
  }, [target]);
  useEffect(() => () => chunker.current?.reset(), []);
  return snap;
}

export function StreamingText({ text }: { text: string }) {
  const { reduceMotion } = useMotionPrefs();
  const snap = useStreamChunks(text, reduceMotion);
  return <InlineMarkdown markdown={prepareProse(hideOpenMarkers(snap?.revealedText ?? ""))} onLink={() => undefined} document={false} caret />;
}
