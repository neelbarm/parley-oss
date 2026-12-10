// Ownership: Which room the app shows — demo, live (paired device session) or pairing — and the provider host for it.
import { ConvexProvider } from "convex/react";
import { CalmRetry, RoomBoundary } from "../components/RoomBoundary";
import { handleUnauthorized } from "./authErrors";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { readLaunchParams } from "../lib/launchParams";
import { cancelClipboardGuard } from "../lib/clipboardGuard";
import { clearRoomCache } from "../lib/roomCache";
import { forgetPlace } from "../places/lastPlace";
import { dropAllHeldSetups } from "../room/copySetup";
import { STORE_KEYS } from "../lib/alertsState";
import { push } from "../lib/push";
import { deleteItem, readItem, writeItem } from "../lib/storage";
import { api, getConvexClient } from "./convexApi";
import { DemoConnectionsProvider, LiveConnectionsProvider } from "./connections/ConnectionsContext";
import { setCalendarPref } from "./connections/deviceCalendar";
import { DemoRoomsProvider } from "./DemoRoomsProvider";
import { DemoTasksProvider, LiveTasksProvider } from "./tasks/TasksContext";
import { DemoLiveProvider, LiveObjectsProvider } from "./live/LiveContext";
import { DemoSuggestProvider, LiveSuggestProvider } from "./suggest/SuggestContext";
import { LiveRoomsProvider } from "./LiveRoomsProvider";
import { stopPlayback } from "../media/player";
import { clearImageCache } from "../media/imageSrc";
import { clearSession, CONVEX_URL, readSession, writeSession, type DeviceSession } from "./session";

export type AppMode =
  | { kind: "boot" }
  | { kind: "pair"; notice: string | null }
  | { kind: "demo" }
  | { kind: "live"; session: DeviceSession };

type AppModeApi = {
  mode: AppMode;
  enterDemo: () => void;
  /** Out of the demo: to the paired session if this device has one, else to pairing. */
  leaveDemo: () => Promise<"live" | "pair">;
  paired: (s: DeviceSession) => Promise<void>;
  signedOut: (notice?: string) => void;
  liveAvailable: boolean;
};

const Ctx = createContext<AppModeApi | null>(null);
const DEMO_KEY = "parley.demo";

export function useAppMode(): AppModeApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAppMode outside AppModeProvider");
  return v;
}

export function AppModeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<AppMode>({ kind: "boot" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (readLaunchParams().demo) return setMode({ kind: "demo" });
      const session = await readSession();
      if (cancelled) return;
      if (session && CONVEX_URL) return setMode({ kind: "live", session });
      const demo = await readItem(DEMO_KEY).catch(() => null);
      setMode(demo === "1" ? { kind: "demo" } : { kind: "pair", notice: null });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const api = useMemo<AppModeApi>(
    () => ({
      mode,
      liveAvailable: Boolean(CONVEX_URL),
      enterDemo: () => {
        void writeItem(DEMO_KEY, "1").catch(() => undefined);
        setMode({ kind: "demo" });
      },
      leaveDemo: () => {
        stopPlayback();
        clearImageCache();
        forgetPlace();
        void deleteItem(DEMO_KEY).catch(() => undefined);
        // A demo the preview URL forced over a paired device goes back to that session; otherwise to pairing (B10 UI review).
        setMode({ kind: "boot" });
        return readSession()
          .catch(() => null)
          .then((session) => {
            if (session && CONVEX_URL) {
              setMode({ kind: "live", session });
              return "live" as const;
            }
            setMode({ kind: "pair", notice: null });
            return "pair" as const;
          });
      },
      paired: async (s) => {
        clearRoomCache();
        await writeSession(s);
        await deleteItem(DEMO_KEY).catch(() => undefined);
        // A setting kept from an earlier pairing (the Keychain outlives the app) doesn't carry over: off until the owner turns it on.
        setCalendarPref(false);
        setMode({ kind: "live", session: s });
      },
      signedOut: (notice) => {
        // Nothing the owner was listening to keeps playing on the pairing screen.
        stopPlayback();
        clearImageCache();
        void clearSession();
        forgetPlace();
        clearRoomCache();
        dropAllHeldSetups();
        cancelClipboardGuard();
        // Alerts stop with the device (WEB12): the browser's push subscription goes (the server's rows go with `auth.revokeDevice`),
        // the badge clears, and what this device remembered about alerts is forgotten.
        void push.unsubscribe().catch(() => undefined);
        void push.setBadge(0).catch(() => undefined);
        for (const k of Object.values(STORE_KEYS)) void deleteItem(k).catch(() => undefined);
        // A new pairing starts with the calendar off: nothing is sent until the owner turns it on again.
        setCalendarPref(false);
        setMode({ kind: "pair", notice: notice ?? null });
      },
    }),
    [mode],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Mounts the room provider that matches the mode; pairing and boot render without a room. */
export function RoomHost({ children }: { children: ReactNode }) {
  const { mode, leaveDemo, signedOut } = useAppMode();
  const onLiveSignedOut = useCallback(() => signedOut(), [signedOut]);
  if (mode.kind === "demo")
    return (
      <DemoConnectionsProvider>
        <DemoTasksProvider>
          <DemoLiveProvider>
            <DemoSuggestProvider>
              <DemoRoomsProvider onExit={leaveDemo}>{children}</DemoRoomsProvider>
            </DemoSuggestProvider>
          </DemoLiveProvider>
        </DemoTasksProvider>
      </DemoConnectionsProvider>
    );
  if (mode.kind === "live") {
    const client = getConvexClient();
    if (!client) return <>{children}</>;
    const { session } = mode;
    return (
      <ConvexProvider client={client}>
        <RoomBoundary
          onUnauthorized={() =>
            handleUnauthorized({
              revoke: () => client.mutation(api.auth.revokeDevice, { sessionToken: session.sessionToken, deviceId: session.deviceId as never }),
              signOut: (notice) => signedOut(notice),
            })
          }
          fallback={(retry) => (
            <CalmRetry
              title="Couldn't load the room"
              body="Parley hit a snag. You're still paired; nothing was signed out."
              onRetry={retry}
              secondary={{ label: "Pair again", onPress: () => signedOut() }}
            />
          )}
        >
          <LiveConnectionsProvider session={session}>
            <LiveTasksProvider session={session}>
              <LiveObjectsProvider session={session}>
                <LiveSuggestProvider session={session}>
                  <LiveRoomsProvider session={session} onSignedOut={onLiveSignedOut}>
                    {children}
                  </LiveRoomsProvider>
                </LiveSuggestProvider>
              </LiveObjectsProvider>
            </LiveTasksProvider>
          </LiveConnectionsProvider>
        </RoomBoundary>
      </ConvexProvider>
    );
  }
  return <>{children}</>;
}
