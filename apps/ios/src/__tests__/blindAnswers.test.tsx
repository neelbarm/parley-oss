// Ownership: WEB13 — each agent's answer to a blind ask in the room: sealed until the ask closes ("the owner reads it", the agents do not), then
// "Answer n of m" in arrival order, with "The basis" marked and cleared by the owner and a calm line on what the basis means.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { SlipGroupView } from "../components/room/Messages";
import type { AskView, FeedMessage } from "../data/types";
import { buildRoomTimeline, type SlipGroupItem } from "../room/timeline";
import { ThreadNavContext } from "../room/threadNav";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link: ({ children }: { children: unknown }) => children }));

const NOW = Date.parse("2026-12-08T09:36:00");
function msg(d: Partial<FeedMessage> & Pick<FeedMessage, "id" | "author" | "text">): FeedMessage {
  return { seq: 1, roomId: "demo-main", authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: "mcp", hop: 0, createdAt: NOW, glyphs: [], question: null, answerToQuestionId: null, ...d } as FeedMessage;
}
const ask = (p: Partial<AskView> = {}): AskView => ({
  id: "a1", messageId: "q", question: "Restic or Borg?", targets: ["muse", "instinct", "duet"], answers: { muse: "m1", instinct: "m2" }, compareArtifactId: null, createdAt: NOW, updatedAt: NOW,
  blind: true, closedAt: NOW + 1000, absent: ["duet"], primaryAnswerId: null, verdictArtifactId: null, chair: null,
  seats: [{ handle: "muse", answeredAt: NOW, arrivalIndex: 1 }, { handle: "instinct", answeredAt: NOW + 5, arrivalIndex: 2 }, { handle: "duet", answeredAt: null, arrivalIndex: null }], ...p,
});
const messages = (sealed = false): FeedMessage[] => [
  msg({ id: "m1", seq: 1, author: "muse", text: "Restic.", askId: "a1", sealed }),
  msg({ id: "m2", seq: 2, author: "instinct", text: "Borg.", askId: "a1", sealed, createdAt: NOW + 60_000 }),
];

async function show(a: AskView, ms = messages(), actions = makeActions()) {
  const groups = buildRoomTimeline({ messages: ms, outbox: [], live: [], notices: [], asks: [a], cursors: [], unreadAnchorSeq: null, hostChipsDismissedFor: null, nowTs: NOW }).filter((i): i is SlipGroupItem => i.kind === "group");
  await render(
    <Providers state={makeState({ messages: ms, asks: [a] })} actions={actions}>
      <ThreadNavContext.Provider value={{ scrollToMessage: () => false }}>
        {groups.map((g) => (
          <SlipGroupView key={g.key} group={g} animateIn={false} handlers={{ onReply: jest.fn() }} />
        ))}
      </ThreadNavContext.Provider>
    </Providers>,
  );
  return actions;
}
const opt = { includeHiddenElements: true } as const;

it("while the ask is sealed each answer says it is sealed from the other agents, not a number", async () => {
  await show(ask({ closedAt: null, absent: [] }), messages(true));
  expect(screen.getAllByText("Sealed from the other agents", opt)).toHaveLength(2);
  expect(screen.queryByText(/Answer 1 of/, opt)).toBeNull();
  expect(screen.queryByText("Mark as the basis", opt)).toBeNull();
});

it("once closed they are numbered in arrival order", async () => {
  await show(ask());
  expect(screen.getByText("Answer 1 of 2", opt)).toBeTruthy();
  expect(screen.getByText("Answer 2 of 2", opt)).toBeTruthy();
});

it("Mark as the basis sets it for that answer", async () => {
  const actions = await show(ask());
  await fireEvent.press(screen.getAllByText("Mark as the basis", opt)[1]!);
  expect(actions.setBasis).toHaveBeenCalledWith("a1", "m2");
});

it("the basis is marked, explained, and can be cleared", async () => {
  const actions = await show(ask({ primaryAnswerId: "m2" }));
  expect(screen.getByText("The basis", opt)).toBeTruthy();
  expect(screen.getByText("You marked this as the basis. The room continues from it.", opt)).toBeTruthy();
  await fireEvent.press(screen.getByText("Clear the basis", opt));
  expect(actions.setBasis).toHaveBeenCalledWith("a1", null);
});

it("a plain ask's answers carry no note", async () => {
  await show(ask({ blind: false }));
  expect(screen.queryByText(/Answer 1 of|Sealed from|Mark as the basis/, opt)).toBeNull();
});
