// Ownership: tells the Mac shell how many owner messages are still pending across all rooms so Quit can warn (live room only).
import { useEffect } from "react";
import { useBackend, useRoom } from "../data/RoomContext";
import { setPendingSends } from "../platform/native";

export function usePendingSends(): void {
  const backend = useBackend();
  const pending = useRoom((s) => s.pendingSendTotal);
  const live = backend.mode === "live";
  useEffect(() => {
    if (!live) return;
    void setPendingSends(pending).catch(() => undefined);
  }, [live, pending]);
  useEffect(
    () => () => {
      if (live) void setPendingSends(0).catch(() => undefined);
    },
    [live],
  );
}
