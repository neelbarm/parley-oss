// Ownership: iPhone v4 review fixes — outbox lines speak and dim, the offline sentence counts only waiting messages,
// emphasis is upright 500 (rule 10), the dock has its own scroll edge.
import { createOutboxState, enqueueOutboxMessage, markOutboxFailed } from "@parley/core";
import { render, screen } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";
import { InlineMarkdown } from "../components/markdown/InlineText";
import { OUTBOX_OPACITY, OutboxMessage, outboxLabel } from "../components/room/Messages";
import { useStatusSentence } from "../components/room/TopBar";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link: ({ children }: { children: unknown }) => children }));

const NOW = 1_000_000;
function outboxWith(...items: { clientId: string; text: string; failed?: boolean }[]) {
  let o = createOutboxState();
  for (const i of items) {
    o = enqueueOutboxMessage(o, { text: i.text, clientId: i.clientId, nowTs: NOW }).state;
    if (i.failed) o = markOutboxFailed(o, i.clientId, "no", NOW);
  }
  return o;
}

describe("outbox line", () => {
  it("speaks sending, queued and not sent; solid at 60% while sending, hollow and dashed when held", async () => {
    expect(outboxLabel("hi", false, false)).toBe("You, sending: hi");
    expect(outboxLabel("hi", false, true)).toBe("You, queued: hi");
    expect(outboxLabel("hi", true, true)).toBe("You, not sent: hi");
    const outbox = outboxWith({ clientId: "a", text: "hi" });
    const item = outbox.items[0]!;
    const { rerender } = await render(
      <Providers state={makeState({ outbox })} actions={makeActions()}>
        <OutboxMessage item={item} tightGap={false} />
      </Providers>,
    );
    let line = screen.getByTestId("outbox-line");
    expect(line.props.accessibilityLabel).toBe("You, sending: hi");
    expect(StyleSheet.flatten(screen.getByTestId("slip-sending").props.style).opacity).toBe(OUTBOX_OPACITY.sending);
    expect(OUTBOX_OPACITY.sending).toBe(0.6);
    await rerender(
      <Providers state={makeState({ outbox, connection: "offline" })} actions={makeActions()}>
        <OutboxMessage item={item} tightGap={false} />
      </Providers>,
    );
    line = screen.getByTestId("outbox-line");
    expect(line.props.accessibilityLabel).toBe("You, queued: hi");
    const unsent = StyleSheet.flatten(screen.getByTestId("slip-unsent").props.style);
    // v6 6.1: queued is the same bubble at 60%, with one caption under it.
    expect(unsent.opacity).toBe(OUTBOX_OPACITY.sending);
    expect(screen.getByText("Sends when you're back online.")).toBeTruthy();
  });
});

function Sentence() {
  return <Text testID="s">{useStatusSentence() ?? "none"}</Text>;
}

describe("offline sentence", () => {
  const mount = (outbox: ReturnType<typeof outboxWith>) =>
    render(
      <Providers state={makeState({ outbox, connection: "offline" })} actions={makeActions()}>
        <Sentence />
      </Providers>,
    );
  it("counts only messages still waiting, not failed ones", async () => {
    await mount(outboxWith({ clientId: "a", text: "one" }, { clientId: "b", text: "two", failed: true }));
    expect(screen.getByTestId("s").props.children).toBe("You're offline. 1 message will send when you're back.");
  });
  it("falls back to the plain sentence when only failed messages remain", async () => {
    await mount(outboxWith({ clientId: "b", text: "two", failed: true }));
    expect(screen.getByTestId("s").props.children).toBe("You're offline. New messages arrive when you're back.");
  });
});

describe("emphasis (rule 10)", () => {
  it("is weight 600 in ink 1, never italic", async () => {
    const { toJSON } = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <InlineMarkdown markdown="a *soft* word" onLink={() => undefined} />
      </Providers>,
    );
    const json = JSON.stringify(toJSON());
    expect(json).toContain("Inter_600SemiBold");
    expect(json).toContain('"fontStyle":"normal"');
    expect(json).not.toContain("Italic");
  });
});
