// Ownership: app root — theme, demo vs live mode, session gate (pair → room), providers.
import { DESKS, isPlace, type Desk } from "@parley/core";
import { MotionConfig } from "motion/react";
import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Toaster, toast } from "sonner";
import { freezeClock } from "./clock";
import { parseScenario } from "../data/demo/presenceFixtures";
import { DemoBackend, type DemoVariant } from "../data/demo/demoBackend";
import type { TaskScene } from "../data/demo/demoTasks";
import type { TaskListItem } from "../data/tasks/types";
import { LiveBackend, checkSession, pairDevice } from "../data/live/liveBackend";
import { RoomProvider } from "../data/RoomContext";
import type { RoomBackend } from "../data/types";
import { AppShell } from "../features/shell/AppShell";
import { PairingScreen, type PairResult } from "../features/pairing/PairingScreen";
import { RunnerHost } from "../features/runner/RunnerHost";
import { isTauri, onBlockedNavigation, sessionVault } from "../platform/native";
import { Icon } from "../ui/icons";
import { KEYCHAIN_READ_FAILED, KEYCHAIN_SAVE_FAILED, readStoredSession, saveSession } from "./sessionGate";
import { CONVEX_SITE_URL, CONVEX_URL, isDemo } from "./config";
import { useTheme } from "./useTheme";
import { uiActions } from "./uiStore";
import { rememberMade } from "../features/live/openKind";

type Gate =
  | { kind: "checking" }
  | { kind: "pair"; notice?: string; keychainRetry?: boolean }
  | { kind: "room"; token: string; saved: boolean };

function Room({ backend, banner }: { backend: RoomBackend; banner?: ReactNode }) {
  useEffect(() => backend.start(), [backend]);
  return (
    <RoomProvider backend={backend}>
      {banner}
      <RunnerHost backend={backend} />
      <AppShell />
    </RoomProvider>
  );
}

/** Strict mode runs the effect twice; a demo is seeded once. */
const seeded = new WeakSet<object>();

function DemoRoom() {
  const backend = useMemo(() => {
    const p = new URLSearchParams(window.location.search);
    const variant = (p.get("state") ?? "full") as DemoVariant;
    const size = Number(p.get("size") ?? 0) || 0;
    // `?frozen=1` stops the client clock (shots); `?scenario=` picks the presence fixture (MAC4).
    if (p.get("frozen") === "1") freezeClock();
    return new DemoBackend(variant, Math.min(size, 5000), parseScenario(p.get("scenario")));
  }, []);
  useEffect(() => {
    // Demo-only handle for visual QA (toggle connectivity: parleyDemo.setConn("offline")).
    (window as unknown as { parleyDemo?: DemoBackend }).parleyDemo = backend;
    // Demo-only UI handle for visual QA (e.g. parleyUi.openPasteReply("dots", null, "…")).
    (window as unknown as { parleyUi?: typeof uiActions }).parleyUi = uiActions;
    const p = new URLSearchParams(window.location.search);
    const roomParam = p.get("room");
    if (roomParam) {
      const target = backend.getState().rooms.find((r) => r.slug === roomParam || r.id === roomParam);
      if (target) backend.switchRoom(target.id);
    }
    const open = p.get("open");
    // `?live=on` switches maps, boards and lists on (demo and shots only); `?open=live-map-1` opens the demo map in the main pane.
    if (p.get("live") === "on") void backend.objects.setEnabled(true);
    if (open) {
      if (open.startsWith("live-")) rememberMade(open);
      uiActions.openArtifact(open);
    }
    const sheet = p.get("sheet");
    if (sheet === "invite") uiActions.openInvite("duet");
    else if (sheet === "people") uiActions.setPeople(true);
    else if (sheet === "settings") uiActions.openSettings();
    else if (sheet === "connections") {
      uiActions.openConnections(p.get("connection"));
      const add = p.get("add");
      if (add) uiActions.setConnectionAdd(add);
    }
    else if (sheet === "new-room") uiActions.setNewRoom(true);
    else if (sheet === "room-settings") uiActions.setRoomSettings(true);
    else if (sheet === "archived") uiActions.setArchived(true);
    // `?tasks=on` switches tasks on; `?tasks=running,review` also builds those scenes (demo and shots only).
    const tasksParam = p.get("tasks");
    if (tasksParam && !seeded.has(backend)) {
      seeded.add(backend);
      void (async () => {
        await backend.tasks.setEnabled(true);
        if (p.get("reads") === "on") await backend.tasks.setAgentReads(true);
        for (const scene of tasksParam.split(",")) {
          if (scene && scene !== "on") await backend.tasks.seed(scene as TaskScene);
        }
        const openTask = p.get("task");
        if (openTask) {
          const list: TaskListItem[] = await new Promise((resolve) => {
            const off = backend.tasks.watchList((items) => {
              resolve(items);
              queueMicrotask(off);
            });
          });
          const t = list[Number(openTask) - 1] ?? list[0];
          if (t) uiActions.openTask(t.id, { full: p.get("full") === "1" });
        }
        if (p.get("newtask") === "1") uiActions.openNewTask(p.get("goal") ?? "");
      })();
    }
    const rail = p.get("rail");
    if (rail === "open") uiActions.setRailCollapsed(false);
    else if (rail === "collapsed") uiActions.setRailCollapsed(true);
    const place = p.get("place");
    if (isPlace(place)) {
      uiActions.openPlace(place);
      const desk = p.get("desk");
      if (place === "today" && desk && (DESKS as readonly string[]).includes(desk)) {
        uiActions.openTodayDesk(desk as Desk);
      }
    }
  }, [backend]);
  return <Room backend={backend} />;
}

async function devSessionFromBridge(): Promise<string | null> {
  if (!import.meta.env.DEV || isTauri) return null;
  try {
    const r = await fetch("/__parley/dev-session", { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { sessionToken?: unknown };
    return typeof j.sessionToken === "string" ? j.sessionToken : null;
  } catch {
    return null;
  }
}

function KeychainBanner({ onRetry }: { onRetry: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="keychain-banner" role="alert">
      <Icon name="alert-circle" size={14} />
      <span>{KEYCHAIN_SAVE_FAILED}. You'll need a new setup code after quitting.</span>
      <button
        type="button"
        className="link-btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onRetry().finally(() => setBusy(false));
        }}
      >
        Retry
      </button>
    </div>
  );
}

function LiveRoot() {
  const [gate, setGate] = useState<Gate>({ kind: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setGate({ kind: "checking" });
    (async () => {
      const found = await readStoredSession(sessionVault);
      if (!alive) return;
      if (found.kind === "keychain-error") return setGate({ kind: "pair", notice: KEYCHAIN_READ_FAILED, keychainRetry: true });
      const fromBridge = found.kind === "none" ? await devSessionFromBridge() : null;
      const stored = found.kind === "token" ? found.token : fromBridge;
      if (!stored) return alive && setGate({ kind: "pair" });
      const status = await checkSession(CONVEX_URL, stored, 4000);
      if (!alive) return;
      if (status === "invalid") {
        await sessionVault.clear().catch(() => undefined);
        setGate({ kind: "pair", notice: "This Mac was signed out. Pair again with a new setup code." });
      } else {
        // A dev-bridge session (browser preview) is saved once; Keychain sessions are already stored.
        const saved = fromBridge ? await saveSession(sessionVault, stored) : true;
        setGate({ kind: "room", token: stored, saved });
      }
    })().catch(() => alive && setGate({ kind: "pair" }));
    return () => {
      alive = false;
    };
  }, [attempt]);

  const backend = useMemo(
    () =>
      gate.kind === "room"
        ? new LiveBackend(CONVEX_URL, CONVEX_SITE_URL, gate.token, (reason) => {
            void sessionVault.clear().catch(() => toast.error("Couldn't clear this Mac's Keychain entry."));
            setGate({
              kind: "pair",
              notice:
                reason === "signed-out"
                  ? "Signed out of this Mac. Pair again with a new setup code to use it."
                  : "This Mac's session ended. Pair again with a new setup code.",
            });
          })
        : null,
    // The backend is tied to the token only; `saved` flips must not recreate it.
    [gate.kind === "room" ? gate.token : null],
  );

  if (!CONVEX_URL) {
    return <PairingScreen onPair={async () => ({ ok: false, code: "NETWORK", message: "This build has no Convex URL. Set CONVEX_URL in .env.local and rebuild." })} notice="This build isn't connected to a Parley backend. Open ?demo=1 to explore." />;
  }
  if (gate.kind === "checking") return <div className="boot" aria-busy="true" aria-label="Opening Parley" data-tauri-drag-region />;
  if (gate.kind === "pair") {
    return (
      <PairingScreen
        notice={gate.notice}
        onRetryKeychain={gate.keychainRetry ? () => setAttempt((n) => n + 1) : undefined}
        onPair={async (code): Promise<PairResult> => {
          const r = await pairDevice(CONVEX_URL, code, isTauri ? "Parley Mac" : "Parley Mac (preview)", isTauri ? "mac" : "web");
          if (!r.ok) return r;
          // The one-time code is spent: never lose the session. If the Keychain write fails, keep it in memory.
          const saved = await saveSession(sessionVault, r.token);
          setGate({ kind: "room", token: r.token, saved });
          return { ok: true };
        }}
      />
    );
  }
  if (!backend) return null;
  const token = gate.token;
  return (
    <Room
      backend={backend}
      banner={
        gate.saved ? null : (
          <KeychainBanner
            onRetry={async () => {
              const ok = await saveSession(sessionVault, token);
              if (ok) setGate({ kind: "room", token, saved: true });
              else toast.error(`${KEYCHAIN_SAVE_FAILED}. Try again.`);
              return ok;
            }}
          />
        )
      }
    />
  );
}

export function App() {
  useTheme();
  useEffect(() => onBlockedNavigation((url) => uiActions.confirmLink(url)), []);
  return (
    <MotionConfig reducedMotion="user">
      <Tooltip.Provider delay={350} closeDelay={0}>
        {isDemo() ? <DemoRoom /> : <LiveRoot />}
        {/* One at a time, bottom centre of the main pane, 20 up; the tick only on success, the alert only on an error. */}
        <Toaster
          position="bottom-center"
          offset={20}
          visibleToasts={1}
          gap={8}
          icons={{
            success: <Icon name="check" size={16} className="is-success" />,
            error: <Icon name="alert-circle" size={16} className="is-error" />,
            info: null,
            warning: null,
            loading: null,
          }}
          toastOptions={{ unstyled: true, className: "toast", duration: 2400 }}
        />
      </Tooltip.Provider>
    </MotionConfig>
  );
}
