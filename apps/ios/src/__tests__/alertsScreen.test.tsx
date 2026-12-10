// Ownership: WEB12 — Settings, Alerts: the six states, the tap-only permission, turning a device on and off, quiet
// hours, previews, the badge switch and the test alert. Built against injected platform and server fakes.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AlertsScreen } from "../screens/AlertsScreen";
import type { AlertsDeps, PushBackend } from "../data/pushData";
import type { PushEnv, PushJson, PushMessage, PushPlatform, SubscribeResult } from "../lib/push.shared";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));

const JSON_SUB: PushJson = { endpoint: "https://web.push.apple.com/x", keys: { p256dh: "P", auth: "A" } };

type Setup = {
  env?: Partial<PushEnv>;
  subscribed?: boolean;
  publicKey?: string | null;
  previews?: boolean;
  quiet?: { startMin: number; endMin: number; isDefault: boolean };
  undelivered?: boolean;
  subscribeResult?: SubscribeResult;
  sendTest?: () => Promise<void>;
  testWaitMs?: number;
  badgeOff?: boolean;
  since?: number | null;
  /** This browser's own subscription; by default it matches the server's. */
  browserSub?: boolean;
};

function setup(o: Setup = {}) {
  let env: PushEnv = { supported: true, standalone: true, permission: "default", ...o.env };
  let subscribed = o.subscribed ?? false;
  const listeners = new Set<(m: PushMessage) => void>();
  const push = {
    env: jest.fn(() => env),
    registerWorker: jest.fn(async () => true),
    subscribe: jest.fn(async (): Promise<SubscribeResult> => {
      const r = o.subscribeResult ?? { ok: true, subscription: JSON_SUB };
      if (r.ok) env = { ...env, permission: "granted" };
      else if (r.reason === "denied") env = { ...env, permission: "denied" };
      return r;
    }),
    currentSubscription: jest.fn(async () => ((o.browserSub ?? subscribed) ? JSON_SUB : null)),
    unsubscribe: jest.fn(async () => undefined),
    setBadge: jest.fn(async () => undefined),
    onMessage: jest.fn((cb: (m: PushMessage) => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    }),
  } satisfies PushPlatform;
  let quiet = o.quiet ?? { startMin: 1320, endMin: 420, isDefault: true };
  let previews = o.previews ?? false;
  const backend: jest.Mocked<PushBackend> = {
    status: jest.fn(async () => ({ subscribed, previews })),
    publicKey: jest.fn(async () => (o.publicKey === undefined ? "BAUG" : o.publicKey)),
    subscribe: jest.fn(async (_sub: PushJson) => void (subscribed = true)),
    unsubscribe: jest.fn(async () => void (subscribed = false)),
    setPreviews: jest.fn(async (on: boolean) => void (previews = on)),
    quietHours: jest.fn(async () => quiet),
    setQuietHours: jest.fn(async (q) => (quiet = q ? { ...q, isDefault: false } : { startMin: 1320, endMin: 420, isDefault: true })),
    sendTest: jest.fn(o.sendTest ?? (async () => undefined)),
    summary: jest.fn(async () => ({ needs: 2, dueToday: 1 })),
  };
  const store = new Map<string, string>();
  if (o.undelivered) store.set("parley.push.undelivered", "1");
  if (o.badgeOff) store.set("parley.badge.off", "1");
  if (o.since !== undefined && o.since !== null) store.set("parley.push.since", String(o.since));
  const deps: AlertsDeps = {
    push,
    backend,
    now: () => new Date(2026, 11, 9, 15, 0).getTime(),
    testWaitMs: o.testWaitMs ?? 40,
    store: { read: async (k) => store.get(k) ?? null, write: async (k, v) => void store.set(k, v), remove: async (k) => void store.delete(k) },
  };
  const emit = (m: PushMessage) => listeners.forEach((l) => l(m));
  return { deps, push, backend, store, emit };
}

async function show(o: Setup = {}, state = makeState()) {
  const s = setup(o);
  const actions = makeActions();
  await render(
    <Providers state={state} actions={actions}>
      <AlertsScreen deps={s.deps} />
    </Providers>,
  );
  await waitFor(() => expect(s.backend.status).toHaveBeenCalled());
  return { ...s, actions };
}

const press = (label: string) => act(async () => fireEvent.press(screen.getByLabelText(label)));
const flip = (label: string, on: boolean) => act(async () => fireEvent(screen.getByLabelText(label), "valueChange", on));

describe("the six states", () => {
  it("not on the Home Screen: the steps, no button", async () => {
    await show({ env: { standalone: false } });
    expect(await screen.findByText("Add Parley to your Home Screen first")).toBeTruthy();
    expect(screen.getByText("iOS only lets a Home Screen app send alerts. This Safari tab cannot.")).toBeTruthy();
    expect(screen.getByText(/Share/)).toBeTruthy();
    expect(screen.getByText(/Open Parley from the new icon and come back to Settings, Alerts\./)).toBeTruthy();
    expect(screen.queryByLabelText("Turn on alerts")).toBeNull();
    // The groups below are shown but there is no switch for alerts on this device.
    expect(screen.getAllByText("Quiet hours").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Alerts on this iPhone")).toBeNull();
  });

  it("not yet allowed: one primary, and the promise that nothing is asked until the owner taps", async () => {
    await show();
    expect(await screen.findByText("Alerts are off on this iPhone")).toBeTruthy();
    expect(screen.getByText("Turn them on and iOS asks once whether Parley may send notifications. Nothing is asked until you tap.")).toBeTruthy();
    expect(screen.getByLabelText("Turn on alerts")).toBeTruthy();
    expect(screen.getByText("An alert carries names only: which agent, which room.")).toBeTruthy();
  });

  it("allowed: the This iPhone group with the switch, since when, and Send a test alert", async () => {
    await show({ env: { permission: "granted" }, subscribed: true, since: new Date(2026, 11, 9, 9, 41).getTime() });
    expect(await screen.findByText("On since today, 9:41 AM.")).toBeTruthy();
    expect(screen.getByLabelText("Alerts on this iPhone").props.value).toBe(true);
    expect(screen.getByLabelText("Send a test alert")).toBeTruthy();
    expect(screen.queryByLabelText("Turn on alerts")).toBeNull();
  });

  it("denied by iOS: the three steps and Check again, which never prompts", async () => {
    const s = await show({ env: { permission: "denied" } });
    expect(await screen.findByText("iOS is blocking Parley's alerts")).toBeTruthy();
    expect(screen.getByText("You chose Don't Allow, and Parley cannot ask a second time. To undo it:")).toBeTruthy();
    await press("Check again");
    expect(s.push.subscribe).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Turn on alerts")).toBeNull();
  });

  it("this device revoked: signed out, Pair this iPhone again, and no other groups", async () => {
    const revokedAt = new Date(2026, 11, 9, 9, 12).getTime();
    const state = makeState({ devices: [{ id: "d1", name: "This iPhone", platform: "ios", lastSeenAt: 1, revokedAt, isCurrent: true }] });
    const s = await show({}, state);
    expect(await screen.findByText("This iPhone was signed out")).toBeTruthy();
    expect(screen.getByText("You revoked it from your Mac today at 9:12 AM. Its alerts stopped at once and Parley deleted its push subscription.")).toBeTruthy();
    expect(screen.getByText("Quiet hours and previews are kept with your account. They come back when you pair.")).toBeTruthy();
    expect(screen.queryByLabelText("Show message previews")).toBeNull();
    expect(screen.queryByLabelText("Quiet hours")).toBeNull();
    await press("Pair this iPhone again");
    expect(s.actions.signOut).toHaveBeenCalled();
  });

  it("a test push that never arrived: the O1 fallback with Meanwhile, and a way to test again", async () => {
    await show({ env: { permission: "granted" }, subscribed: true, undelivered: true });
    expect(await screen.findByText("Alerts cannot reach this iPhone yet")).toBeTruthy();
    expect(screen.getByText("Parley tested a push to this phone and it never arrived, so the phone stays silent until the native app. Your Mac still alerts, and Today still counts what needs you.")).toBeTruthy();
    expect(screen.getByText("Meanwhile")).toBeTruthy();
    expect(screen.getByText("Alerts on your Mac")).toBeTruthy();
    expect(screen.getByText("3 need you or are due")).toBeTruthy();
    expect(screen.queryByLabelText("Show message previews")).toBeNull();
  });

  it("the server has no key yet: the Allow row is hidden", async () => {
    await show({ publicKey: null });
    expect(await screen.findByText("Alerts are off on this iPhone")).toBeTruthy();
    expect(screen.queryByLabelText("Turn on alerts")).toBeNull();
    expect(screen.getByText("Alerts are not set up on the server yet.")).toBeTruthy();
  });
});

describe("permission", () => {
  it("is never asked on load, on a re-read, or on Check again; only Turn on alerts subscribes", async () => {
    const s = await show();
    await screen.findByText("Alerts are off on this iPhone");
    expect(s.push.subscribe).not.toHaveBeenCalled();
    expect(s.push.registerWorker).not.toHaveBeenCalled();
    await press("Turn on alerts");
    expect(s.push.subscribe).toHaveBeenCalledTimes(1);
    expect(s.push.subscribe).toHaveBeenCalledWith("BAUG");
  });

  it("Turn on alerts stores the subscription on the server, remembers the time, and shows the on state", async () => {
    const s = await show();
    await press("Turn on alerts");
    await waitFor(() => expect(s.backend.subscribe).toHaveBeenCalledWith(JSON_SUB));
    expect(await screen.findByLabelText("Send a test alert")).toBeTruthy();
    expect(s.store.get("parley.push.since")).toBe(String(new Date(2026, 11, 9, 15, 0).getTime()));
  });

  it("the owner says Don't Allow: the denied state, nothing stored on the server", async () => {
    const s = await show({ subscribeResult: { ok: false, reason: "denied" } });
    await press("Turn on alerts");
    expect(await screen.findByText("iOS is blocking Parley's alerts")).toBeTruthy();
    expect(s.backend.subscribe).not.toHaveBeenCalled();
  });

  it("the owner dismisses the prompt: still not yet allowed, and the button is still there", async () => {
    const s = await show({ subscribeResult: { ok: false, reason: "dismissed" } });
    await press("Turn on alerts");
    expect(await screen.findByText("Alerts are off on this iPhone")).toBeTruthy();
    expect(screen.getByLabelText("Turn on alerts")).toBeTruthy();
    expect(s.backend.subscribe).not.toHaveBeenCalled();
  });

  it("the server refusing the subscription drops the browser's one, so the two never disagree", async () => {
    const s = setup();
    s.backend.subscribe.mockRejectedValueOnce(new Error("refused"));
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <AlertsScreen deps={s.deps} />
      </Providers>,
    );
    await press("Turn on alerts");
    await waitFor(() => expect(s.push.unsubscribe).toHaveBeenCalled());
    expect(await screen.findByText("Alerts are off on this iPhone")).toBeTruthy();
  });

  it("turning the switch off unsubscribes this device only: the browser's subscription and the server's", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true });
    await screen.findByLabelText("Alerts on this iPhone");
    await flip("Alerts on this iPhone", false);
    await waitFor(() => expect(s.backend.unsubscribe).toHaveBeenCalled());
    expect(s.push.unsubscribe).toHaveBeenCalled();
    expect(s.store.has("parley.push.since")).toBe(false);
    expect(await screen.findByText("Alerts are off on this iPhone")).toBeTruthy();
  });
});

describe("the groups below", () => {
  it("previews: the switch is the server's setting, off by default, with the lock-screen sentence", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true });
    await screen.findByLabelText("Show message previews");
    expect(screen.getByLabelText("Show message previews").props.value).toBe(false);
    expect(screen.getByText("Off: an alert says only who wrote and where. On: it also shows the start of the message, which anyone near your lock screen can read.")).toBeTruthy();
    await flip("Show message previews", true);
    await waitFor(() => expect(s.backend.setPreviews).toHaveBeenCalledWith(true));
  });

  it("quiet hours: the default 10:00 PM to 7:00 AM, the dropped-not-deferred sentence, wells that write minutes", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true });
    expect(await screen.findByLabelText("Quiet hours start, 10:00 PM")).toBeTruthy();
    expect(screen.getByLabelText("Quiet hours end, 7:00 AM")).toBeTruthy();
    expect(screen.getByText("New York time. Nothing alerts between these times. What was held arrives when they end: the alert itself if there is one, or a single note if there are several. A to-do you timed yourself still alerts.")).toBeTruthy();
    // Off the web the well steps half an hour on a tap; the browser's own picker (a select) writes the same minutes.
    await press("Quiet hours start, 10:00 PM");
    await waitFor(() => expect(s.backend.setQuietHours).toHaveBeenCalledWith({ startMin: 22 * 60 + 30, endMin: 420 }));
  });

  it("quiet hours off sets equal start and end (no quiet hours); on again restores the default", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true });
    await screen.findByLabelText("Quiet hours");
    await flip("Quiet hours", false);
    await waitFor(() => expect(s.backend.setQuietHours).toHaveBeenCalledWith({ startMin: 0, endMin: 0 }));
    await waitFor(() => expect(screen.queryByLabelText(/Quiet hours start/)).toBeNull());
    await flip("Quiet hours", true);
    await waitFor(() => expect(s.backend.setQuietHours).toHaveBeenLastCalledWith(null));
  });

  it("a start equal to the end is not written (that would switch quiet hours off by accident)", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true, quiet: { startMin: 390, endMin: 420, isDefault: false } });
    await screen.findByLabelText("Quiet hours start, 6:30 AM");
    await press("Quiet hours start, 6:30 AM");
    expect(s.backend.setQuietHours).not.toHaveBeenCalled();
  });

  it("what alerts this iPhone: values, not controls; other agent messages are Mac only", async () => {
    await show({ env: { permission: "granted" }, subscribed: true });
    expect(await screen.findByText("What alerts this iPhone")).toBeTruthy();
    expect(screen.getByText("An agent mentions you, answers you or asks you something")).toBeTruthy();
    expect(screen.getByText("15 minutes before")).toBeTruthy();
    expect(screen.getByText("Once")).toBeTruthy();
    expect(screen.getByText("Mac only")).toBeTruthy();
    expect(screen.getByText("Never: desk posts, anything from Jobs, changes on maps, boards and lists, suggested edits, and your own asides.")).toBeTruthy();
  });

  it("app badge: the sum in words, and the owner's switch is kept on this device", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true });
    expect(await screen.findByText("Needs you plus what is due today. Now 3: 2 need you, 1 is due today. Unread messages do not count.")).toBeTruthy();
    expect(screen.getByLabelText("Count on the Home Screen icon").props.value).toBe(true);
    await flip("Count on the Home Screen icon", false);
    await waitFor(() => expect(s.store.get("parley.badge.off")).toBe("1"));
    await flip("Count on the Home Screen icon", true);
    await waitFor(() => expect(s.store.has("parley.badge.off")).toBe(false));
  });
});

describe("Send a test alert", () => {
  it("a push that arrives: says so, and the state stays on", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true, testWaitMs: 500 });
    await screen.findByLabelText("Send a test alert");
    await press("Send a test alert");
    expect(s.backend.sendTest).toHaveBeenCalledTimes(1);
    await act(async () => s.emit({ type: "parley:push", reason: "test" }));
    expect(await screen.findByText("The test alert reached this iPhone.")).toBeTruthy();
    expect(screen.queryByText("Alerts cannot reach this iPhone yet")).toBeNull();
  });

  it("a push that never arrives: remembered, and the state becomes Alerts cannot reach this iPhone yet", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true, testWaitMs: 30 });
    await screen.findByLabelText("Send a test alert");
    await press("Send a test alert");
    expect(await screen.findByText("Alerts cannot reach this iPhone yet")).toBeTruthy();
    expect(s.store.get("parley.push.undelivered")).toBe("1");
  });

  it("Test again from the fallback, then a push arrives: the flag clears and the on state returns", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true, undelivered: true, testWaitMs: 500 });
    await screen.findByText("Alerts cannot reach this iPhone yet");
    await press("Test again");
    await act(async () => s.emit({ type: "parley:push", reason: "test" }));
    expect(await screen.findByText("The test alert reached this iPhone.")).toBeTruthy();
    expect(await screen.findByLabelText("Send a test alert")).toBeTruthy();
    expect(s.store.has("parley.push.undelivered")).toBe(false);
  });

  it("the server has no test function yet: says so plainly and does not mark the phone as silent", async () => {
    const s = await show({
      env: { permission: "granted" },
      subscribed: true,
      sendTest: async () => {
        throw new Error("[Request ID: x] Server Error Could not find public function for 'push:sendTest'");
      },
    });
    await screen.findByLabelText("Send a test alert");
    await press("Send a test alert");
    expect(await screen.findByText("Test alerts are not on the server yet.")).toBeTruthy();
    expect(s.store.has("parley.push.undelivered")).toBe(false);
  });

  it("a server refusal (one a minute) shows the server's own sentence", async () => {
    await show({
      env: { permission: "granted" },
      subscribed: true,
      sendTest: async () => {
        throw Object.assign(new Error("x"), { data: { code: "RATE_LIMITED", message: "One test a minute. Try again shortly." } });
      },
    });
    await screen.findByLabelText("Send a test alert");
    await press("Send a test alert");
    expect(await screen.findByText("One test a minute. Try again shortly.")).toBeTruthy();
  });
});

// WEB12 review: the O1 fallback must never be a dead end, and "on" must mean this browser really holds a subscription.
describe("review: the fallback and the subscription agree with reality", () => {
  it("a stale never-arrived flag with no subscription left (the server dropped it): Turn on alerts is offered", async () => {
    await show({ env: { permission: "granted" }, subscribed: false, undelivered: true });
    expect(await screen.findByLabelText("Turn on alerts")).toBeTruthy();
    expect(screen.queryByText("Alerts cannot reach this iPhone yet")).toBeNull();
  });

  it("the server says subscribed but this browser holds no subscription: Turn on alerts, not a false On", async () => {
    await show({ env: { permission: "granted" }, subscribed: true, browserSub: false });
    expect(await screen.findByLabelText("Turn on alerts")).toBeTruthy();
    expect(screen.queryByLabelText("Send a test alert")).toBeNull();
  });

  it("in the same session: the wait runs out, then the test push arrives late, and the flag clears", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true, testWaitMs: 30 });
    await press("Send a test alert");
    await screen.findByText("Alerts cannot reach this iPhone yet");
    await act(async () => s.emit({ type: "parley:push", reason: "test" }));
    expect(await screen.findByLabelText("Send a test alert")).toBeTruthy();
    expect(s.store.has("parley.push.undelivered")).toBe(false);
  });

  it("a test push that arrives after the wait ran out still clears the flag", async () => {
    const s = await show({ env: { permission: "granted" }, subscribed: true, undelivered: true });
    await screen.findByText("Alerts cannot reach this iPhone yet");
    await act(async () => s.emit({ type: "parley:push", reason: "test" }));
    expect(await screen.findByLabelText("Send a test alert")).toBeTruthy();
    expect(s.store.has("parley.push.undelivered")).toBe(false);
  });
});

// WEB12 review: VoiceOver must reach each step's words, and the test row must say when it is waiting.
describe("review: accessibility", () => {
  type Node = { props: Record<string, unknown>; parent: Node | null };
  const hiddenByLabel = (n: Node | null): boolean => {
    for (let p = n?.parent ?? null; p; p = p.parent) if (p.props.accessible === true && typeof p.props.accessibilityLabel === "string") return true;
    return false;
  };

  it("each install step's words are not replaced by a bare '1 of 3' label", async () => {
    await show({ env: { standalone: false } });
    const step = await screen.findByText("Open Parley from the new icon and come back to Settings, Alerts.");
    expect(hiddenByLabel(step as unknown as Node)).toBe(false);
    let item: Node | null = (step as unknown as Node).parent;
    while (item && item.props.role !== "listitem") item = item.parent;
    expect(item).not.toBeNull();
  });

  it("each denied step's words are reachable too", async () => {
    await show({ env: { permission: "denied" } });
    const step = await screen.findByText("Turn on", { exact: false });
    expect(hiddenByLabel(step as unknown as Node)).toBe(false);
  });

  it("the test row says it is waiting, and is busy, while the test runs", async () => {
    await show({ env: { permission: "granted" }, subscribed: true, testWaitMs: 500 });
    await press("Send a test alert");
    const row = await screen.findByLabelText("Waiting for the test alert…");
    expect(row.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  });
});

// WEB12 review: the dev preview's `?alerts=revoked` draws the revoked state (a live revoke goes straight to pairing, so the shot
// needs the demo).
describe("review: the demo's revoked state", () => {
  it("createDemoAlertsDeps('revoked') shows This iPhone was signed out", async () => {
    const { createDemoAlertsDeps } = jest.requireActual("../data/pushData") as typeof import("../data/pushData");
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <AlertsScreen deps={createDemoAlertsDeps("revoked", () => new Date(2026, 11, 9, 15, 0).getTime())} />
      </Providers>,
    );
    expect(await screen.findByText("This iPhone was signed out")).toBeTruthy();
    expect(screen.getByLabelText("Pair this iPhone again")).toBeTruthy();
  });
});
