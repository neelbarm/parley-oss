// Ownership: B10 suggested edits on a document, run through the real viewer route and the demo suggestions backend (which uses core's own diff and
// compose): the banner, the review, the picks, the one write bound to the version and the hash the owner was shown, Undo as a new version, and agent text
// drawn as plain text. Nothing here talks to a server.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useMemo, useState } from "react";
import { StyleSheet } from "react-native";
import ArtifactRoute from "../../app/artifact/[id]";
import { RoomProvider } from "../data/RoomContext";
import { LiveError } from "../data/live/types";
import { PLAN_ID, PLAN_TITLE, PLAN_VERSIONS } from "../data/suggest/demoSeed";
import { createDemoSuggest } from "../data/suggest/demo";
import { SuggestScope } from "../data/suggest/SuggestContext";
import type { DocDiff, SuggestBackend } from "../data/suggest/types";
import { UiProvider } from "../components/ui/UiProvider";
import { ThemeProvider } from "../theme/ThemeProvider";
import { THEMES } from "../theme/theme";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { ArtifactSummary, RoomActions, VersionMeta } from "../data/types";
import { makeActions, makeState } from "./harness";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ id: "plan" }),
  Redirect: () => null,
  Link: Object.assign(({ children }: { children: unknown }) => children, { AppleZoomTarget: ({ children }: { children: unknown }) => children }),
}));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("../data/placesData", () => ({ invalidateShelf: jest.fn(), useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const NOW = Date.parse("2026-12-09T10:00:00");

const summary = (head: number): ArtifactSummary => ({ id: PLAN_ID, roomId: "demo-main", author: "owner", title: PLAN_TITLE, kind: "markdown", currentVersion: head, filedBy: null, ticks: {}, slug: null, createdAt: NOW - 9e6, updatedAt: NOW - 6e5, pinOrder: null, preview: null }) as ArtifactSummary;
const metas = (head: number): VersionMeta[] => Array.from({ length: head }, (_, i) => ({ id: `${PLAN_ID}-v${i + 1}`, n: i + 1, kind: "markdown", title: PLAN_TITLE, mime: "text/plain", size: 10, madeBy: "owner", url: null, createdAt: NOW - (head - i) * 6e5 }) as VersionMeta).reverse();
const textsOf = (extra: Record<string, string> = {}) => ({ ...Object.fromEntries(PLAN_VERSIONS.map((t, i) => [`${PLAN_ID}-v${i + 1}`, t])), ...extra });

let actions: jest.Mocked<RoomActions>;
let backend: SuggestBackend;
let setHead: (n: number) => void;
let added: string[] = [];

let harnessKind: ArtifactSummary["kind"] = "markdown";
let harnessRoomId: string | null = "demo-main";

function Harness({ be }: { be: SuggestBackend }) {
  const [head, setH] = useState(4);
  const [extra, setExtra] = useState<Record<string, string>>({});
  setHead = setH;
  const acts = useMemo(() => {
    actions.demoAddVersion = jest.fn((_id: string, text: string) => {
      added.push(text);
      const n = head + 1;
      setExtra((e) => ({ ...e, [`${PLAN_ID}-v${n}`]: text }));
      setH(n);
      return n;
    });
    return actions;
  }, [head]);
  const state = makeState({ artifacts: { [PLAN_ID]: { ...summary(head), kind: harnessKind } }, versions: { [PLAN_ID]: metas(head).map((m) => ({ ...m, kind: harnessKind })) }, content: harnessKind === "blocks" ? { [`${PLAN_ID}-v${head}`]: JSON.stringify({ blocks: [{ type: "text", text: "Backups" }] }) } : textsOf(extra), roomId: harnessRoomId });
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <UiProvider>
          <RoomProvider value={useMemo(() => ({ state, actions: acts }), [state, acts])}>
            <SuggestScope backend={be}>
              <ArtifactRoute />
            </SuggestScope>
          </RoomProvider>
        </UiProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const draw = async (be: SuggestBackend = backend) => {
  await render(<Harness be={be} />);
  await screen.findByTestId("suggestion-banner");
};
const review = async () => {
  fireEvent.press(screen.getByTestId("suggestion-banner"));
  await screen.findByTestId("suggestions");
};

beforeEach(() => {
  harnessKind = "markdown";
  harnessRoomId = "demo-main";
  actions = makeActions();
  added = [];
  backend = createDemoSuggest({ seed: "all", now: () => NOW, mainRoomId: "demo-main" });
});

describe("suggested edits on a document", () => {
  it("shows one banner naming who suggested, and never the changed text", async () => {
    await draw();
    expect(screen.getByLabelText(/^Muse suggested an edit to this document/)).toBeTruthy();
    expect(screen.queryByText(/Wake the NAS/)).toBeNull();
    expect(actions.ensureArtifact).not.toHaveBeenCalledWith("other");
  });

  it("reviews the changed items in order: the sub-line, the note, plain text, and 0 of N answered", async () => {
    await draw();
    await review();
    expect(screen.getByTestId("suggestions-sub").props.children).toBeTruthy();
    expect(screen.getByTestId("suggestions-note")).toBeTruthy();
    expect(screen.getByText(/Wake the NAS at 01:55/)).toBeTruthy();
    expect(screen.getByTestId("dock-answered").props.children).toMatch(/^0 of \d+ answered$/);
  });

  it("accepts one, writes only that one, and sends the version and the hash the owner was shown", async () => {
    const resolve = jest.spyOn(backend, "resolve");
    const diff = (await backend.diff(`${PLAN_ID}-p1`)) as DocDiff;
    await draw();
    await review();
    const first = diff.items[0]!.index;
    await act(async () => fireEvent.press(screen.getByTestId(`suggestion-${first}-accept`)));
    expect(screen.getByTestId("dock-answered").props.children).toMatch(/^1 of \d+ answered$/);
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(resolve.mock.calls[0]![0]).toMatchObject({ proposalId: `${PLAN_ID}-p1`, contentHash: diff.contentHash, decision: "accept", items: [first], expectedVersion: 4 });
    expect(added).toHaveLength(1);
    expect(added[0]).toContain("No Docker, no daemon");
    expect(added[0]).not.toContain("Wake the NAS");
    expect(added[0]).toContain("after the photo library rescan");
    await screen.findByTestId("written-notice");
    expect(screen.getByTestId("written-sentence").props.children).toMatch(/5/);
  });

  it("rejecting everything writes no version", async () => {
    const resolve = jest.spyOn(backend, "resolve");
    await draw();
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("reject-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    expect(resolve.mock.calls[0]![0]).toMatchObject({ decision: "reject" });
    expect(added).toHaveLength(0);
  });

  it("Undo after a write adds a new version with the earlier text and never rewrites history", async () => {
    await draw();
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await screen.findByTestId("written-undo");
    await act(async () => fireEvent.press(screen.getByTestId("written-undo")));
    await waitFor(() => expect(added).toHaveLength(2));
    expect(added[1]).toBe(PLAN_VERSIONS[3]);
    expect(actions.undoVersion).not.toHaveBeenCalled();
    expect(screen.queryByTestId("written-notice")).toBeNull();
  });

  it("offers Undo only while the head is still the version the write made", async () => {
    await draw();
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await screen.findByTestId("written-undo");
    await act(async () => setHead(6));
    await waitFor(() => expect(screen.queryByTestId("written-undo")).toBeNull());
  });

  it("draws agent text as plain text: markup, links and control characters are not interpreted", async () => {
    const real = await backend.diff(`${PLAN_ID}-p1`);
    const hostile: DocDiff = { ...real!, note: "See [here](https://evil.example) <b>now</b>‮", items: real!.items.map((it, i) => (i === 0 ? { ...it, afterText: "![x](https://evil.example/p.png) <script>1</script>", op: "replace" as const } : it)) };
    const be: SuggestBackend = { ...backend, diff: async () => hostile };
    await draw(be);
    await review();
    expect(screen.getByText(/See \[here\]\(https:\/\/evil.example\) <b>now<\/b>/)).toBeTruthy();
    expect(screen.getByText(/!\[x\]\(https:\/\/evil.example\/p.png\) <script>1<\/script>/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("image")).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain("‮");
  });

  it("when the document moved under the owner it reads the diff again, clears the picks and does not send again", async () => {
    const real = await backend.diff(`${PLAN_ID}-p1`);
    const diff = jest.fn(async () => real);
    const resolve = jest.fn(async () => {
      throw new LiveError("This document changed while you were reading.", "VERSION_CHANGED");
    });
    await draw({ ...backend, diff, resolve });
    await review();
    expect(diff).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await waitFor(() => expect(diff).toHaveBeenCalledTimes(2));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("dock-answered").props.children).toMatch(/^0 of/);
  });

  it("has 44 pt targets for Accept, Reject and the write button, and a VoiceOver label per suggestion", async () => {
    await draw();
    await review();
    expect(screen.getAllByLabelText(/^Suggestion 1 of \d+ from Muse\./).length).toBe(1);
    expect(screen.getAllByLabelText(/^Accept suggestion \d+$/).length).toBeGreaterThan(0);
  });

  it("sends back the hash of the diff the owner was shown, not whatever the list row carried", async () => {
    const real = (await backend.diff(`${PLAN_ID}-p1`)) as DocDiff;
    const resolve = jest.fn(backend.resolve);
    const be: SuggestBackend = { ...backend, resolve, watchOpen: (id, cb) => backend.watchOpen(id, (rows) => cb(rows.map((r) => ({ ...r, contentHash: "row-hash" })))) };
    await draw(be);
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(resolve.mock.calls[0]![0].contentHash).toBe(real.contentHash);
    expect(resolve.mock.calls[0]![0].expectedVersion).toBe(real.currentVersion);
  });

  it.each(["HASH_MISMATCH", "PROPOSAL_CLOSED"])("on %s it reads the diff again and sends nothing more", async (code) => {
    const real = await backend.diff(`${PLAN_ID}-p1`);
    const diff = jest.fn(async () => real);
    const resolve = jest.fn(async () => {
      throw new LiveError("Moved.", code);
    });
    await draw({ ...backend, diff, resolve });
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await waitFor(() => expect(diff).toHaveBeenCalledTimes(2));
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("a refusal that does not mean the suggestion moved keeps the owner's picks and does not read again", async () => {
    const real = await backend.diff(`${PLAN_ID}-p1`);
    const diff = jest.fn(async () => real);
    const resolve = jest.fn(async () => {
      throw new LiveError("Account storage quota reached.", "STORAGE_LIMIT_EXCEEDED");
    });
    await draw({ ...backend, diff, resolve });
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(diff).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("dock-answered").props.children).not.toMatch(/^0 of/);
  });

  it("a change cut for length is shown whole before it can be written: accepting it draws all of it", async () => {
    const real = (await backend.diff(`${PLAN_ID}-p1`))!;
    const long = `${"Restic keeps every snapshot. ".repeat(80)}The last sentence says delete the cloud copy.`;
    const be: SuggestBackend = { ...backend, diff: async () => ({ ...real, items: real.items.map((it, i) => (i === 0 ? { ...it, op: "add" as const, beforeText: null, afterText: long } : it)) }) };
    await draw(be);
    await review();
    const first = real.items[0]!.index;
    expect(screen.getByTestId(`suggestion-${first}-after`).props.children).not.toContain("delete the cloud copy");
    expect(screen.getByTestId(`suggestion-${first}-more`)).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId(`suggestion-${first}-accept`)));
    expect(screen.getByTestId(`suggestion-${first}-after`).props.children).toContain("The last sentence says delete the cloud copy.");
  });

  it("with nothing accepted the write is a reject, and it is not the bright button", async () => {
    await draw();
    await review();
    const flat = StyleSheet.flatten(screen.getByTestId("write-version").props.style) as { backgroundColor?: string };
    expect([THEMES.dark.c.primary, THEMES.light.c.primary]).not.toContain(flat.backgroundColor);
    const real = (await backend.diff(`${PLAN_ID}-p1`))!;
    await act(async () => fireEvent.press(screen.getByTestId(`suggestion-${real.items[0]!.index}-accept`)));
    const after = StyleSheet.flatten(screen.getByTestId("write-version").props.style) as { backgroundColor?: string };
    expect([THEMES.dark.c.primary, THEMES.light.c.primary]).toContain(after.backgroundColor);
  });

  it("a suggestion that no longer fits says so after the write, not that it was rejected", async () => {
    const resolve = jest.fn(async () => ({ status: "stale", version: null, acceptedItems: [], summary: null }));
    await draw({ ...backend, resolve });
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await screen.findByTestId("written-notice");
    expect(screen.getByTestId("written-sentence").props.children).toBe("Muse's suggestion no longer fits this version. Nothing was written.");
  });

  it("a blocks document takes suggestions too (the server diffs blocks)", async () => {
    harnessKind = "blocks";
    await draw();
    expect(screen.getByTestId("suggestion-banner")).toBeTruthy();
  });

  it("Undo names the document's own room, not whatever room the viewer holds", async () => {
    harnessRoomId = null;
    const undo = jest.fn(backend.undo);
    await draw({ ...backend, undo });
    await review();
    await act(async () => fireEvent.press(screen.getByTestId("accept-all")));
    await act(async () => fireEvent.press(screen.getByTestId("write-version")));
    await screen.findByTestId("written-undo");
    await act(async () => fireEvent.press(screen.getByTestId("written-undo")));
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    expect(undo.mock.calls[0]![0]).toBe("demo-main");
  });

  it("Accept, Reject and the write button reach 44 pt", async () => {
    await draw();
    await review();
    const real = (await backend.diff(`${PLAN_ID}-p1`))!;
    for (const id of [`suggestion-${real.items[0]!.index}-accept`, `suggestion-${real.items[0]!.index}-reject`, "write-version"]) {
      const el = screen.getByTestId(id);
      const h = (StyleSheet.flatten(el.props.style) as { height?: number; minHeight?: number }).height ?? 0;
      const slop = (el.props.hitSlop ?? { top: 0, bottom: 0 }) as { top: number; bottom: number };
      expect(h + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
    }
  });
});
