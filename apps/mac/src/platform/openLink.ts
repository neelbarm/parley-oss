// Ownership: fire-and-forget external open that reports failure to the owner instead of swallowing it.
import { toast } from "sonner";
import { openExternal } from "./native";

export function openOrToast(url: string): void {
  void openExternal(url).catch(() => toast.error("Couldn't open that link."));
}
