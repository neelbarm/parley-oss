// Ownership: Settings, Alerts on the iPhone web app: the state machine around `AlertsView`. It reads the browser
// (Home Screen, permission, subscription) and the server (`push.*`) and turns the owner's taps into calls.
//
// Permission is requested in one place only: `turnOn`, the handler of the "Turn on alerts" button. Nothing on load, on a re-read,
// on "Check again", from a banner or after pairing. Turning the switch off, or the device being revoked, drops both the browser's
// subscription and the server's. A test alert is a push the server sends and this page waits for (the worker tells it one arrived):
// if none comes the page says so and the phone stays silent until the native app (owner decision O1).
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertsView, type AlertsHandlers, type AlertsModel } from "../components/alerts/AlertsView";
import { Sheet } from "../components/ui/Sheet";
import { useUi } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { type AlertsDeps, type QuietHours } from "../data/pushData";
import { errorMessage } from "../data/convexApi";
import { STORE_KEYS, alertsKind, clockLabel, sinceLabel } from "../lib/alertsState";
import { haptics } from "../lib/haptics";
import { notifyPushSettingsChanged } from "../lib/pushSignals";
import type { PushEnv } from "../lib/push.shared";

const DEFAULT_QUIET: QuietHours = { startMin: 1320, endMin: 420, isDefault: true };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "today at 9:12 AM" or "on Dec 7 at 9:12 AM". */
function whenLabel(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const clock = clockLabel(d.getHours() * 60 + d.getMinutes());
  const same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return same ? `today at ${clock}` : `on ${MONTHS[d.getMonth()]} ${d.getDate()} at ${clock}`;
}

/** The server's own sentence when it refused (one test a minute), a plain one when the function is not deployed yet. */
function testFailure(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/could not find public function|no such function|push:sendTest/i.test(msg)) return "Test alerts are not on the server yet.";
  return errorMessage(err, "The test alert did not go out. Try again.");
}

export function AlertsScreen({ deps }: { deps: AlertsDeps }) {
  const router = useRouter();
  const ui = useUi();
  const { state, actions } = useRoom();
  const { push, backend, store, now } = deps;
  const current = state.devices.find((d) => d.isCurrent);
  const revokedAt = current?.revokedAt ?? deps.demoRevokedAt ?? null;

  const [env, setEnv] = useState<PushEnv>(() => push.env());
  const [loaded, setLoaded] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [previews, setPreviews] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [quiet, setQuiet] = useState<QuietHours>(DEFAULT_QUIET);
  const [since, setSince] = useState<number | null>(null);
  const [undelivered, setUndelivered] = useState(false);
  const [badgeOn, setBadgeOn] = useState(true);
  const [summary, setSummary] = useState<{ needs: number; dueToday: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const e = push.env();
    setEnv(e);
    const [st, key, qh, sinceRaw, bad, badgeOff, sum, browserSub] = await Promise.all([
      backend.status().catch(() => null),
      backend.publicKey().catch(() => null),
      backend.quietHours().catch(() => null),
      store.read(STORE_KEYS.since).catch(() => null),
      store.read(STORE_KEYS.undelivered).catch(() => null),
      store.read(STORE_KEYS.badgeOff).catch(() => null),
      backend.summary().catch(() => null),
      push.currentSubscription().catch(() => null),
    ]);
    if (!alive.current) return;
    if (st) {
      // "On" needs both halves: the server's row and this browser's subscription (iOS can drop its side, and a failed turn-off can
      // leave the server's). With only one, Turn on alerts shows and replaces the server's row.
      setSubscribed(st.subscribed && (!e.supported || browserSub !== null));
      setPreviews(st.previews);
    }
    setPublicKey(key);
    if (qh) setQuiet(qh);
    setSince(sinceRaw && Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : null);
    setUndelivered(bad === "1");
    setBadgeOn(badgeOff !== "1");
    if (sum) setSummary(sum);
    setLoaded(true);
    notifyPushSettingsChanged();
  }, [push, backend, store]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Coming back to the app after the Settings app (the denied steps) re-reads without asking anything.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const waiters = useRef<((arrived: boolean) => void)[]>([]);
  useEffect(
    () =>
      push.onMessage((m) => {
        if (m.type === "parley:push" && m.reason === "test") {
          const w = waiters.current;
          waiters.current = [];
          if (w.length > 0) w.forEach((f) => f(true));
          // A test push that comes after the wait ran out still proves delivery: the fallback clears.
          else void store.remove(STORE_KEYS.undelivered).then(refresh, () => undefined);
        }
      }),
    [push, store, refresh],
  );

  const fail = (err: unknown, fallback: string) => ui.toast(errorMessage(err, fallback));

  const turnOn = useCallback(async () => {
    if (busy || !publicKey) return;
    setBusy(true);
    try {
      // The one place permission is requested: this runs from the owner's tap on "Turn on alerts".
      const res = await push.subscribe(publicKey);
      if (!res.ok) {
        if (res.reason === "failed" || res.reason === "unsupported") ui.toast("Couldn't turn on alerts. Try again.");
        return;
      }
      try {
        await backend.subscribe(res.subscription);
      } catch (err) {
        await push.unsubscribe();
        fail(err, "Couldn't turn on alerts. Try again.");
        return;
      }
      await store.write(STORE_KEYS.since, String(now()));
      await store.remove(STORE_KEYS.undelivered);
      haptics.selection();
    } finally {
      if (alive.current) setBusy(false);
      await refresh();
    }
  }, [busy, publicKey, push, backend, store, now, refresh, ui]);

  const turnOff = useCallback(async () => {
    haptics.selection();
    await push.unsubscribe();
    await backend.unsubscribe().catch((err: unknown) => fail(err, "That did not save. Try again."));
    await store.remove(STORE_KEYS.since);
    await refresh();
  }, [push, backend, store, refresh, ui]);

  const sendTest = useCallback(async () => {
    if (testing) return;
    setTesting(true);
    const arrived = new Promise<boolean>((resolve) => {
      // A wait that ran out leaves the list, so a push that comes late is seen as late and clears the fallback.
      const done = (ok: boolean) => {
        waiters.current = waiters.current.filter((f) => f !== done);
        resolve(ok);
      };
      waiters.current.push(done);
      setTimeout(() => done(false), deps.testWaitMs);
    });
    try {
      await backend.sendTest();
    } catch (err) {
      waiters.current = [];
      ui.toast(testFailure(err));
      if (alive.current) setTesting(false);
      return;
    }
    const ok = await arrived;
    if (ok) {
      await store.remove(STORE_KEYS.undelivered);
      ui.toast("The test alert reached this iPhone.");
    } else {
      await store.write(STORE_KEYS.undelivered, "1");
    }
    if (alive.current) setTesting(false);
    await refresh();
  }, [testing, backend, store, deps.testWaitMs, refresh, ui]);

  const writeQuiet = useCallback(
    async (q: { startMin: number; endMin: number } | null) => {
      try {
        setQuiet(await backend.setQuietHours(q));
      } catch (err) {
        fail(err, "That did not save. Try again.");
      }
    },
    [backend, ui],
  );

  const kind = alertsKind({ revokedAt, undelivered, subscribed, env });
  const quietOn = quiet.startMin !== quiet.endMin;

  const model: AlertsModel = useMemo(
    () => ({
      kind,
      keyReady: publicKey !== null,
      since: sinceLabel(since, now()),
      previews,
      quiet: { on: quietOn, startMin: quiet.startMin, endMin: quiet.endMin },
      badgeOn,
      needs: summary?.needs ?? null,
      dueToday: summary?.dueToday ?? null,
      revokedWhen: revokedAt === null ? "" : whenLabel(revokedAt, now()),
      busy,
      testing,
    }),
    [kind, publicKey, since, previews, quietOn, quiet, badgeOn, summary, revokedAt, busy, testing, now],
  );

  const handlers: AlertsHandlers = {
    turnOn: () => void turnOn(),
    turnOff: () => void turnOff(),
    checkAgain: () => void refresh(),
    sendTest: () => void sendTest(),
    setPreviews: (on) => {
      haptics.selection();
      setPreviews(on);
      backend.setPreviews(on).catch((err: unknown) => {
        setPreviews(!on);
        fail(err, "That did not save. Try again.");
      });
    },
    setQuietOn: (on) => {
      haptics.selection();
      void writeQuiet(on ? null : { startMin: 0, endMin: 0 });
    },
    setQuietStart: (min) => {
      if (min !== quiet.endMin) void writeQuiet({ startMin: min, endMin: quiet.endMin });
    },
    setQuietEnd: (min) => {
      if (min !== quiet.startMin) void writeQuiet({ startMin: quiet.startMin, endMin: min });
    },
    setBadgeOn: (on) => {
      haptics.selection();
      setBadgeOn(on);
      void (on ? store.remove(STORE_KEYS.badgeOff) : store.write(STORE_KEYS.badgeOff, "1")).then(notifyPushSettingsChanged);
    },
    pairAgain: () => void actions.signOut(),
  };

  return (
    <Sheet title="Alerts" back={{ label: "Settings", onPress: () => (router.canGoBack() ? router.back() : router.replace("/")) }}>
      {loaded || kind === "revoked" ? <AlertsView m={model} h={handlers} /> : null}
    </Sheet>
  );
}
