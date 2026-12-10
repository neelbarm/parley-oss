// Ownership: Test harness — theme, safe area, UI host and a controllable room context for component tests.
import { createOutboxState } from "@parley/core";
import { useMemo, type ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { UiProvider } from "../components/ui/UiProvider";
import { buildDemoRoom } from "../data/demoFixtures";
import { RoomProvider } from "../data/RoomContext";
import type { RoomActions, RoomState } from "../data/types";
import { ThemeProvider } from "../theme/ThemeProvider";

export function makeState(patch: Partial<RoomState> = {}): RoomState {
  const seed = buildDemoRoom(Date.parse("2026-12-07T21:00:00"));
  return {
    mode: "demo",
    roomKey: "demo-main",
    roomId: "demo-main",
    isMain: true,
    purpose: null,
    members: ["muse", "instinct", "duet", "dots", "host"],
    pendingActions: [],
    status: "ready",
    errorText: null,
    connection: "online",
    roomName: "Parley",
    roomPaused: false,
    maker: "host",
    hostEnabled: true,
    messages: seed.messages,
    hasMoreOlder: false,
    loadingOlder: false,
    artifacts: {},
    versions: {},
    content: {},
    contentFailed: {},
    agents: seed.agents,
    cursors: [],
    ownerLastReadSeq: 0,
    asks: [],
    live: [],
    notices: [],
    outbox: createOutboxState(),
    devices: [],
    siteUrl: "https://demo.convex.site",
    hostSpend: { spentCents: 142, reservedCents: 0, capCents: 200 },
    supports: { undoVersion: true, make: true, asks: true, tokensList: true },
    ...patch,
  };
}

export function makeActions(): jest.Mocked<RoomActions> {
  return {
    send: jest.fn(),
    retry: jest.fn(),
    dismissOutbox: jest.fn(),
    react: jest.fn(),
    answerQuestion: jest.fn(async () => undefined),
    loadOlder: jest.fn(),
    markRead: jest.fn(),
    loadContent: jest.fn(async () => undefined),
    ensureArtifact: jest.fn(),
    tick: jest.fn(),
    pin: jest.fn(async () => true),
    unpin: jest.fn(),
    undoVersion: jest.fn(),
    runChip: jest.fn(() => "done" as const),
    runNotice: jest.fn(),
    make: jest.fn(async () => ({ mode: "host" as const })),
    compareAsk: jest.fn(async () => ({ mode: "host" as const })),
    closeAsk: jest.fn(async () => ({ absent: [] })),
    setBasis: jest.fn(async () => undefined),
    requestVerdict: jest.fn(async () => ({ created: true })),
    watchAsk: jest.fn(() => () => undefined),
    resolvePendingAction: jest.fn(async () => "approved" as const),
    setAgentMode: jest.fn(),
    setAgentPaused: jest.fn(),
    setRoomPaused: jest.fn(),
    mintToken: jest.fn(async () => ({ token: "parley_tok_test", tokenId: "t1" })),
    listTokens: jest.fn(async () => []),
    revokeToken: jest.fn(async () => undefined),
    revokeDevice: jest.fn(async () => undefined),
    signOut: jest.fn(async () => undefined),
    postAsAgent: jest.fn(async () => true),
    shareFile: jest.fn(async () => undefined),
    fileUrl: jest.fn(async (versionId: string) => `https://demo.convex.site/files/signed/tok-${versionId}`),
    saveWaveform: jest.fn(async () => true),
    hideMessage: jest.fn(async () => undefined),
    unhideMessage: jest.fn(async () => undefined),
    listHidden: jest.fn(async () => []),
    demo: null,
  } as unknown as jest.Mocked<RoomActions>;
}

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

export function Providers({ children, state, actions }: { children: ReactNode; state: RoomState; actions: RoomActions }) {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <UiProvider>
          <RoomProvider value={useMemo(() => ({ state, actions }), [state, actions])}>{children}</RoomProvider>
        </UiProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
