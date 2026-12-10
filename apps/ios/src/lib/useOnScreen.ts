// Ownership: Native on-screen tracking: the list recycles rows off screen, so a mounted card counts as on screen.
import type { RefObject } from "react";

export function useOnScreen(_ref: RefObject<unknown>, _margin?: string): boolean {
  return true;
}
