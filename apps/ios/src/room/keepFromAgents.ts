// Ownership: "Keep from agents" (B9): which objects offer it, and its words. Text documents and the live kinds
// can be kept; pictures, audio, video, PDFs, office files and links are not read by agents as text, so they do not offer it.
const KEEPABLE = new Set(["blocks", "markdown", "html", "app", "svg", "csv", "json", "code", "map", "board", "list"]);

export function canKeepFromAgents(kind: string): boolean {
  return KEEPABLE.has(kind);
}

export const KEEP_LABEL = "Keep from agents";
export const UNKEEP_LABEL = "Let agents read this";
export const KEPT_MARK = "Kept from agents";
export const KEPT_TOAST = "Kept from agents. They can't list, read or change it.";
export const UNKEPT_TOAST = "Agents can read this again.";
