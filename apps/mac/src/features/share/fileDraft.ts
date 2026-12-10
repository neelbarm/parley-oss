// Ownership: converts a dropped/pasted File or URL into a share-in draft (bytes stay local until the owner taps File into room).
import type { FileInDraft } from "../../data/types";

export function draftFromFile(file: File): FileInDraft {
  return { name: file.name || "Pasted file", size: file.size, mime: file.type || "application/octet-stream", isLink: false, file };
}

export function draftFromUrl(url: string): FileInDraft | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "https:") return null;
    return { name: u.toString(), size: 0, mime: "text/uri-list", isLink: true };
  } catch {
    return null;
  }
}
