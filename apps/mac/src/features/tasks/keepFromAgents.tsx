// Ownership: "Keep from agents" on a text document (`artifacts.setKeepFromAgents`): which kinds carry it, the toggle
// shared by the viewer's menu and the card's menu, and the quiet mark that says it is on. The mark is a caption in ink 3, never colour.
import { toast } from "sonner";
import { Icon } from "../../ui/icons";
import { useKeepFromAgents, useTasksPort } from "./useTasks";

/** Kinds an agent can read as text, or read and edit (B9): documents, memos, code, JSON, tables, markup, maps, boards, lists. The same set as the web. */
const TEXT_KINDS: ReadonlySet<string> = new Set(["blocks", "markdown", "html", "app", "svg", "csv", "json", "code", "map", "board", "list"]);
export function isTextKind(kind: string): boolean {
  return TEXT_KINDS.has(kind);
}

export const KEEP_LABELS = { keep: "Keep from agents", release: "Let agents read it", mark: "Kept from agents" } as const;

export function KeptMark() {
  return (
    <span className="kept-mark" data-testid="kept-mark">
      <Icon name="eye-off" size={12} />
      {KEEP_LABELS.mark}
    </span>
  );
}

/** What a menu needs: whether to offer it, the current state, the label and the toggle. */
export function useKeepToggle(artifactId: string | null, kind: string | null, ownerOnly?: boolean) {
  const port = useTasksPort();
  const offered = Boolean(port && artifactId && kind && isTextKind(kind));
  // The summary carries the mark (`ownerOnly`), so a card needs no read of its own; a source without it falls back to one read.
  const watched = useKeepFromAgents(offered && ownerOnly === undefined ? artifactId : null);
  const keep = ownerOnly !== undefined ? ownerOnly : watched;
  return {
    offered,
    keep: keep === true,
    known: keep !== null,
    label: keep === true ? KEEP_LABELS.release : KEEP_LABELS.keep,
    toggle: () => {
      if (!port || !artifactId || keep === null) return;
      const next = !keep;
      port.setKeep(artifactId, next).then(
        () => toast(next ? "Kept from agents" : "Agents can read it again"),
        (e: Error) => toast.error(e.message || "Couldn't change that. Try again."),
      );
    },
  };
}
