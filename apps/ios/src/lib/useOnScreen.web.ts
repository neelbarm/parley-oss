// Ownership: Web on-screen tracking for cards (IntersectionObserver on the card's DOM node): drives lazy URL minting,
// the PDF thumbnail and the dock's now-playing line.
import { useEffect, useState, type RefObject } from "react";

export function useOnScreen(ref: RefObject<unknown>, margin = "200px"): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const node = ref.current as Element | null;
    if (!node || typeof IntersectionObserver === "undefined") {
      setOn(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setOn(entries.some((e) => e.isIntersecting)), { rootMargin: margin });
    io.observe(node);
    return () => io.disconnect();
  }, [ref, margin]);
  return on;
}
