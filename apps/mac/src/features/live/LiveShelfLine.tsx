// Ownership: the words under a live object on the Playground: the change line of "Changed since you looked" (who did
// what, the server's own sentence, plain), and on the shelf the second line that says suggestions wait. Nothing else is signalled.
import type { ParticipantHandle } from "@parley/core";
import { Dot } from "../../ui/Dot";
import { newCountWords, plain, type LiveKindName } from "./liveModel";
import { shapeTotals } from "./LiveThumb";
import { useIsLedger } from "./openKind";
import { useLiveShelf } from "./useLiveObject";

export function LiveShelfLine({ id, kind, mode }: { id: string; kind: LiveKindName | "document"; mode: "changed" | "shelf" }) {
  const e = useLiveShelf()[id];
  const ledger = useIsLedger(id);
  if (!e) return null;
  // `openProposals` counts proposals (one per agent on a document), not changes: the line says only that something waits.
  const noun = ledger ? (e.openProposals === 1 ? "proposal waits" : "proposals wait") : e.openProposals === 1 ? "suggestion waits" : "suggestions wait";
  const waits = e.openProposals > 0 ? `${e.openProposals} ${noun}` : null;
  if (mode === "changed" && kind !== "document") {
    const who: ParticipantHandle = e.lastChangeBy ?? "host";
    return (
      <>
        <Dot handle={who} small />
        <span>
          {(e.lastChangeSummary ? plain(e.lastChangeSummary) : shapeTotals(kind, e.shape)).replace(/\.$/, "")}
          {waits ? `. ${waits[0]!.toUpperCase()}${waits.slice(1)}` : ""}
        </span>
      </>
    );
  }
  // The shelf row: "3 new" once others changed it since the owner opened it, then the suggestions waiting.
  const parts = [newCountWords(e.changesSinceSeen), waits].filter((x): x is string => x !== null).map((x) => x[0]!.toUpperCase() + x.slice(1));
  if (parts.length === 0) return null;
  return <span className="lv-shelf-line">{parts.join(". ")}</span>;
}
