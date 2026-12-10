// Ownership: The always-mounted side of web push (WEB12), inside the tabs: registers the worker (hosted live room only: `push.web`
// refuses anywhere else, and this renders nothing in the demo room or on pairing), keeps the Home Screen badge at needs.count + due
// today (`today.summary`, core's `badgeCount`), and opens the room a tapped alert names (a message from the worker while the app is
// open, or `#open=<room>` when the tap had to launch it). It never asks for permission.
import { useQuery } from "convex/react";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../data/convexApi";
import { useAppMode } from "../../data/AppMode";
import { realStore } from "../../data/pushData";
import { useRooms } from "../../data/RoomsContext";
import { STORE_KEYS, appBadge } from "../../lib/alertsState";
import { push } from "../../lib/push";
import { onPushSettingsChanged } from "../../lib/pushSignals";

/** The worker only ever sends an id of this shape (`sw.js` ID_SHAPE); anything else, from a link or a message, opens nothing. */
const ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

/** The room a `#open=<id>` hash names, or "" for none or a malformed one (a bad escape must not throw on load). */
export function roomFromHash(hash: string): string {
  if (!hash.startsWith("#open=")) return "";
  try {
    const id = decodeURIComponent(hash.slice("#open=".length));
    return ID_SHAPE.test(id) ? id : "";
  } catch {
    return "";
  }
}

export function PushBridge() {
  const { mode } = useAppMode();
  if (mode.kind !== "live") return null;
  return <LiveBridge token={mode.session.sessionToken} />;
}

function LiveBridge({ token }: { token: string }) {
  const router = useRouter();
  const { actions } = useRooms();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openRoom = useCallback(
    (roomId: string) => {
      if (!ID_SHAPE.test(roomId)) return;
      let tries = 0;
      const attempt = () => {
        if (actionsRef.current.canOpen(roomId)) router.push(`/room/${roomId}`);
        else if (++tries < 20) timer.current = setTimeout(attempt, 300);
      };
      attempt();
    },
    [router],
  );

  useEffect(() => {
    void push.registerWorker();
    const off = push.onMessage((m) => {
      if (m.type === "parley:open") openRoom(m.roomId);
    });
    if (typeof window !== "undefined" && window.location?.hash?.startsWith("#open=")) {
      const id = roomFromHash(window.location.hash);
      window.history?.replaceState(null, "", window.location.pathname + window.location.search);
      if (id) openRoom(id);
    }
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [openRoom]);

  return push.env().supported ? <BadgeSync token={token} /> : null;
}

function BadgeSync({ token }: { token: string }) {
  const summary = useQuery(api.today.summary, { sessionToken: token });
  const [version, setVersion] = useState(0);
  useEffect(() => onPushSettingsChanged(() => setVersion((v) => v + 1)), []);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const f = () => document.visibilityState === "visible" && setVersion((v) => v + 1);
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, []);
  const needs = summary?.needs.count;
  const due = summary?.due.open;
  useEffect(() => {
    if (needs === undefined || due === undefined) return;
    let live = true;
    void realStore.read(STORE_KEYS.badgeOff).then((off) => {
      if (live) void push.setBadge(appBadge({ needs, dueToday: due, on: off !== "1", permission: push.env().permission }));
    });
    return () => {
      live = false;
    };
  }, [needs, due, version]);
  return null;
}
