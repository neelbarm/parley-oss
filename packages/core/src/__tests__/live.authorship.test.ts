/**
 * Ownership: B9 C1 tests: a live node's text author and note author are tracked apart, so an owner's
 * note edit never relabels an agent's accepted rewording (and the reverse). Packages/core/live.
 */

import { describe, expect, it } from "vitest";
import {
  liveAcceptProposal,
  liveAgentView,
  liveCanonicalDoc,
  liveEdit,
  liveNoteBy,
  liveTextBy,
  type LiveDoc,
  type LiveNode,
} from "../live";
import { ids } from "./liveFixtures";

function node(id: string, parentId: string | null, author: LiveNode["author"], extra: Partial<LiveNode> = {}): LiveNode {
  return { id, parentId, order: 0, text: id, author, createdV: 1, ...extra };
}
const mk = (nodes: LiveNode[]): LiveDoc => liveCanonicalDoc({ kind: "map", version: 3, nodes, unseen: [], loose: [] });
const view = (doc: LiveDoc) => liveAgentView({ doc, title: "t", policy: "open" });
const nodeOf = (doc: LiveDoc, id: string) => view(doc).outline.find((n) => n.id === id) ?? view(doc).outline.flatMap((n) => n.children ?? []).find((n) => n.id === id)!;

describe("live nodes: text author and note author are tracked apart (B9 C1)", () => {
  it("accept Muse's rewording of the owner's node, then the owner edits the note: the text stays labelled agent", () => {
    const start = mk([node("a", null, "owner", { text: "Plan" })]);
    const proposed = liveEdit({ doc: start, actor: "muse", ops: [{ op: "edit", id: "a", text: "Muse's plan" }], newId: ids("p") });
    const accepted = liveAcceptProposal({ doc: start, proposer: "muse", ops: proposed.proposal!.ops, newId: ids("acc") });
    const afterNote = liveEdit({ doc: accepted.doc, actor: "owner", ops: [{ op: "edit", id: "a", note: "my own note" }], newId: ids("n") });
    const a = afterNote.doc.nodes.find((n) => n.id === "a")!;
    expect(a).toMatchObject({ text: "Muse's plan", note: "my own note", editedBy: "owner", textBy: "muse", noteBy: "owner" });
    // The old reading (editedBy owner + author owner) called this human; the text is Muse's.
    expect(nodeOf(afterNote.doc, "a")).toMatchObject({ author_type: "agent", text_by: "muse", text_by_type: "agent", note_by: "owner", note_by_type: "human" });
  });

  it("the reverse: the owner's text, then Muse's note: the node is agent text (the note is hers) and each field names its writer", () => {
    const start = mk([node("a", null, "owner", { text: "Plan" })]);
    const proposed = liveEdit({ doc: start, actor: "muse", ops: [{ op: "edit", id: "a", note: "from Muse" }], newId: ids("p") });
    const accepted = liveAcceptProposal({ doc: start, proposer: "muse", ops: proposed.proposal!.ops, newId: ids("acc") });
    const afterText = liveEdit({ doc: accepted.doc, actor: "owner", ops: [{ op: "edit", id: "a", text: "Plan B" }], newId: ids("t") });
    const a = afterText.doc.nodes.find((n) => n.id === "a")!;
    expect(a).toMatchObject({ text: "Plan B", note: "from Muse", editedBy: "owner", textBy: "owner", noteBy: "muse" });
    expect(nodeOf(afterText.doc, "a")).toMatchObject({ author_type: "agent", text_by_type: "human", note_by: "muse", note_by_type: "agent" });
  });

  it("a node of Muse's that the owner rewrote with no note is the owner's text: human", () => {
    const start = mk([node("a", null, "muse", { text: "Muse's" })]);
    const res = liveEdit({ doc: start, actor: "owner", ops: [{ op: "edit", id: "a", text: "Mine now" }], newId: ids("o") });
    expect(nodeOf(res.doc, "a")).toMatchObject({ author_type: "human", text_by: "owner" });
  });

  it("legacy nodes (no textBy or noteBy) never read as human when an agent wrote either: editedBy covers both", () => {
    const legacy = node("a", null, "owner", { text: "x", note: "n", editedBy: "muse", editedV: 2 });
    expect(liveTextBy(legacy)).toBe("muse");
    expect(liveNoteBy(legacy)).toBe("muse");
    expect(nodeOf(mk([legacy]), "a").author_type).toBe("agent");
    // After the owner's edit of the note on such a node, the text is still pinned to the agent.
    const res = liveEdit({ doc: mk([legacy]), actor: "owner", ops: [{ op: "edit", id: "a", note: "mine" }], newId: ids("l") });
    expect(res.doc.nodes.find((n) => n.id === "a")).toMatchObject({ textBy: "muse", noteBy: "owner" });
    expect(nodeOf(res.doc, "a").author_type).toBe("agent");
    // An all-human legacy node stays human.
    expect(nodeOf(mk([node("h", null, "owner", { editedBy: "owner", editedV: 2 })]), "h").author_type).toBe("human");
  });
});
