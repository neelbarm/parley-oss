// Ownership: thread behaviour (ported from the v5 slip tests; the paper, corner and contrast cases went with the slips) —
// Reduce Motion, VoiceOver grouping, keys, card-only messages, clamp, delivery states, 1,000 rows.
import fs from "node:fs";
import path from "node:path";
import type { RoomMessage } from "@parley/core";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import postcss, { type AtRule, type Rule } from "postcss";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { buildDemoFixture, buildLargeFixture } from "../../data/demo/fixtures";
import { RoomProvider } from "../../data/RoomContext";
import { emptyRoomState } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { AgentMessage, OutboxMessage, ThinkingRowView } from "./MessageRows";
import { RowView, Thread } from "./Thread";
import { buildThreadRows, groupThreadRows } from "./threadRows";

const t0 = Date.parse("2026-12-08T09:14:00Z");

/** Declarations of rules nested (at any depth) inside an `@media` whose params contain `feature`. */
function declsInMedia(file: string, feature: string): Array<{ selector?: string; prop: string; value: string }> {
  const root = postcss.parse(fs.readFileSync(path.resolve(__dirname, file), "utf8"));
  const out: Array<{ selector?: string; prop: string; value: string }> = [];
  root.walkAtRules("media", (at: AtRule) => {
    if (!at.params.replace(/\s+/g, " ").includes(feature)) return;
    at.walkDecls((d) => {
      const rule = d.parent?.type === "rule" ? (d.parent as Rule) : null;
      out.push(rule && !rule.selector.startsWith(":root") ? { selector: rule.selector, prop: d.prop, value: d.value } : { prop: d.prop, value: d.value });
    });
  });
  return out;
}

function makeMsg(seq: number, author: RoomMessage["author"], text: string, at: number, extra: Partial<RoomMessage> = {}): RoomMessage {
  return {
    id: `m${seq}`,
    seq,
    author,
    authorType: author === "owner" ? "human" : "agent",
    text,
    mentions: [],
    via: author === "owner" ? "app" : author === "host" ? "host" : "mcp",
    hop: author === "owner" ? 0 : 1,
    createdAt: at,
    status: "sent",
    ...extra,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("V6: Reduce Motion", () => {
  it("respects Reduce Motion (fades only, no floor blink)", () => {
    // The streaming caret stays solid; the floor dot's pulse is stopped in base.css.
    expect(declsInMedia("../../styles/thread.css", "prefers-reduced-motion: reduce").some((d) => d.prop === "animation" && d.value === "none" && (d.selector ?? "").includes("is-streaming"))).toBe(true);

    const origMatchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      ...(origMatchMedia ? origMatchMedia(query) : { media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }),
      matches: query === "(prefers-reduced-motion: reduce)",
    }));

    const { container } = renderInRoom(
      <>
        <AgentMessage m={makeMsg(1, "instinct", "Calm arrival.", Date.now() + 60_000)} fresh streaming={false} />
        <ThinkingRowView row={{ id: "think-1", handle: "muse", startedAt: Date.now() }} />
      </>,
    );
    expect(container.querySelector(".msg-text.is-agent")).toBeTruthy();
    expect(container.querySelector(".row-floor")?.textContent).toContain("has the floor");
    // A fresh message fades in place: no rise.
    const arriving = container.querySelector(".msg-wrap")?.parentElement as HTMLElement | null;
    expect(arriving?.style.transform ?? "").not.toMatch(/translateY\(4/);
  });
});

describe("VoiceOver group semantics, card-only message, clamp, delivery states, 1000 rows", () => {
  it("renders all five speakers in the demo fixture with their header dots and exposes a group as one VoiceOver element with its card next", async () => {
    const user = userEvent.setup();
    const fx = buildDemoFixture(t0);
    const state = {
      ...emptyRoomState(),
      phase: "ready" as const,
      participants: fx.participants,
      artifacts: Object.fromEntries(fx.artifacts.map((a) => [a.summary.id, a.summary])),
      messages: [
        makeMsg(1, "host", "Morning. Two things are due today.", t0),
        makeMsg(2, "instinct", "Fly Tuesday, come back Monday.", t0 + 60_000),
        makeMsg(3, "muse", "Then spend the saving on dinner.", t0 + 120_000),
        makeMsg(4, "dots", "Tram 28 is closed until April.", t0 + 180_000, { via: "paste" }),
        makeMsg(5, "duet", "I read the plan aloud.", t0 + 240_000),
        makeMsg(6, "duet", "Four minutes. Listen on the walk in.", t0 + 270_000, { artifactId: "a-audio" }),
        makeMsg(7, "owner", "Good. Book the Tuesday flight.", t0 + 360_000),
      ],
    };

    const grouped = groupThreadRows(buildThreadRows(state, t0 + 1_000_000, t0));
    const { container } = renderInRoom(
      <>
        {grouped.map((r) => (
          <RowView key={r.key} row={r} />
        ))}
      </>,
    );

    // 5 speakers + owner rendered
    for (const h of ["host", "instinct", "muse", "dots", "duet"] as const) {
      expect(container.querySelector(`.row-agent.hue-${h}`)).toBeTruthy();
      expect(container.querySelector(`.msg-head .dot.hue-${h}`)).toBeTruthy();
    }
    expect(container.querySelector(".row-owner .bubble")).toBeTruthy();

    // Duet's two messages form one VoiceOver group with the attached audio card as the next sibling element
    const groups = container.querySelectorAll<HTMLElement>('[data-thread-group="true"][role="group"]');
    expect(groups).toHaveLength(6);
    const duetGroup = groups[4]!;
    expect(duetGroup.getAttribute("aria-label")).toMatch(/^Duet, .*I read the plan aloud\. Four minutes\. Listen on the walk in\.$/);
    expect(duetGroup.querySelector(".artifact-card")).toBeNull();
    expect(duetGroup.nextElementSibling?.classList.contains("card-wrap")).toBe(true);
    expect(duetGroup.nextElementSibling?.querySelector(".artifact-card")).toBeTruthy();

    // Owner group reads "You. Good. Book the Tuesday flight."
    expect(groups[5]!.getAttribute("aria-label")).toBe("You. Good. Book the Tuesday flight.");

    // Two messages in Duet's group, one header; the owner's bubble has no header and no dot.
    expect(duetGroup.querySelectorAll(".msg-text.is-agent")).toHaveLength(2);
    expect(duetGroup.querySelectorAll(".msg-head")).toHaveLength(1);
    expect(groups[5]!.querySelector(".msg-head, .dot")).toBeNull();

    // Keyboard navigation between groups and R to reply
    duetGroup.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(groups[5]);
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(duetGroup);
    await user.keyboard("r");
    expect(ui.get().composerSeed?.text).toBe("@Duet ");
    uiActions.consumeComposerSeed(ui.get().composerSeed!.nonce);

    // Axe accessibility check on the rows
    const axeResults = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(axeResults.violations).toEqual([]);
  });

  it("renders a card-only message as the header and its card, with no text block", () => {
    const state = {
      ...emptyRoomState(),
      phase: "ready" as const,
      messages: [makeMsg(1, "host", "   ", t0, { artifactId: "a-memo" })],
    };
    const grouped = groupThreadRows(buildThreadRows(state, t0 + 1000, t0));
    const { container } = renderInRoom(
      <>
        {grouped.map((r) => (
          <RowView key={r.key} row={r} />
        ))}
      </>,
    );
    expect(container.querySelector(".msg-head")?.textContent).toContain("Host");
    expect(container.querySelector(".msg-text")).toBeNull();
    expect(container.querySelector(".card-wrap.is-wordless .artifact-card")).toBeTruthy();
  });

  it("clamps long messages at 18 lines on Mac with Show all / Show less", async () => {
    const user = userEvent.setup();
    const twentyLines = Array.from({ length: 20 }, (_, i) => `Line ${i + 1} of the long note.`).join("\n");
    renderInRoom(<AgentMessage m={makeMsg(1, "duet", twentyLines, t0)} fresh={false} streaming={false} />);
    const btn = screen.getByRole("button", { name: "Show all" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Line 20/)).toBeNull();
    await user.click(btn);
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Line 20/)).toBeTruthy();
  });

  it("renders the owner's sending, queued offline, and failed states", () => {
    const baseItem = { clientId: "c1", text: "Hold two rooms.", attempts: 1, createdAt: 1, updatedAt: 1 };

    // Sending (online + pending)
    const sendingBackend = new DemoBackend("full");
    const { container: c1 } = render(
      <RoomProvider backend={sendingBackend}>
        <OutboxMessage item={{ ...baseItem, status: "pending" }} stackedTop={false} />
      </RoomProvider>,
    );
    expect(c1.querySelector(".bubble.is-sending")).toBeTruthy();
    expect(c1.querySelector(".send-state")).toBeNull();

    // Queued offline (offline + pending)
    const offlineBackend = new DemoBackend("offline");
    act(() => {
      offlineBackend.start();
    });
    const { container: c2 } = render(
      <RoomProvider backend={offlineBackend}>
        <OutboxMessage item={{ ...baseItem, status: "pending" }} stackedTop={false} />
      </RoomProvider>,
    );
    expect(c2.querySelector(".bubble.is-queued.is-unsent")).toBeTruthy();
    expect(c2.querySelector(".send-state")?.textContent).toBe("Sends when you're back online.");

    // Failed
    const { container: c3 } = render(
      <RoomProvider backend={sendingBackend}>
        <OutboxMessage item={{ ...baseItem, status: "failed" }} stackedTop />
      </RoomProvider>,
    );
    expect(c3.querySelector(".bubble.is-failed.is-unsent")).toBeTruthy();
    expect(c3.querySelector(".send-state")?.textContent).toContain("Didn't send.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();
  });

  it("builds and mounts 1,000 rows cleanly", async () => {
    const large = buildLargeFixture(t0, 1000);
    const state = { ...emptyRoomState(), phase: "ready" as const, messages: large };
    const start = performance.now();
    const rows = buildThreadRows(state, t0 + 1000, t0);
    const grouped = groupThreadRows(rows);
    const elapsed = performance.now() - start;
    expect(rows.filter((r) => r.kind === "message")).toHaveLength(1000);
    expect(grouped.filter((r) => r.kind === "message_group").length).toBe(1000);
    expect(elapsed).toBeLessThan(250);

    const backend = new DemoBackend("full", 1000);
    act(() => {
      backend.start();
    });
    const { container } = render(
      <RoomProvider backend={backend}>
        <Thread />
      </RoomProvider>,
    );
    expect(await screen.findByRole("log", { name: "Room messages" })).toBeTruthy();
    expect(container.querySelector(".thread-wrap")).toBeTruthy();
  });
});
