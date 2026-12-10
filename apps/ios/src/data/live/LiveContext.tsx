// Ownership: Which live-objects backend the app uses (demo or live) and the small hooks the screens read it through. A backend that is
// absent (a test, a build without Convex) means "no live objects". The Labs switch gates only what creates objects
// (`useLiveEnabled`: New map / board / list, Start a map from this): reads and edits of an object that exists always work.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DeviceSession } from "../session";
import { getConvexClient } from "../convexApi";
import { createLiveObjects } from "./live";
import { getDemoLive } from "./demo";
import type { LiveBackend, LiveObjectView, LiveRequestRow, Unsub } from "./types";

export const LiveContext = createContext<LiveBackend | null>(null);
const EnabledContext = createContext<boolean>(false);

/** Mounts a backend and reads its on/off once for everything below it (one subscription, not one per screen). */
export function LiveScope({ backend, children }: { backend: LiveBackend | null; children: ReactNode }) {
  const on = useWatch<boolean>(backend, (x, cb) => x.watchEnabled(cb), "enabled") === true;
  return (
    <LiveContext.Provider value={backend}>
      <EnabledContext.Provider value={on}>{children}</EnabledContext.Provider>
    </LiveContext.Provider>
  );
}

export function DemoLiveProvider({ children }: { children: ReactNode }) {
  return <LiveScope backend={getDemoLive()}>{children}</LiveScope>;
}

export function LiveObjectsProvider({ session, children }: { session: DeviceSession; children: ReactNode }) {
  const token = session.sessionToken;
  const backend = useMemo(() => {
    const client = getConvexClient();
    return client ? createLiveObjects(client, token) : null;
  }, [token]);
  return <LiveScope backend={backend}>{children}</LiveScope>;
}

export function useLiveBackend(): LiveBackend | null {
  return useContext(LiveContext);
}

/** Subscribes while mounted; `undefined` is "not read yet". */
function useWatch<T>(backend: LiveBackend | null, watch: ((b: LiveBackend, cb: (v: T) => void) => Unsub) | null, key: string): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    setValue(undefined);
    if (!backend || !watch) return;
    return watch(backend, setValue);
    // `watch` is a stable literal at each call site; the key says when it means something else.
  }, [backend, key]);
  return value;
}

/** True only once the server has answered "on". */
export function useLiveEnabled(): boolean {
  return useContext(EnabledContext);
}

export function useLiveSwitch(): { enabled: boolean | undefined; set: (on: boolean) => Promise<boolean | undefined> } {
  const b = useLiveBackend();
  const enabled = useWatch<boolean>(b, (x, cb) => x.watchEnabled(cb), "enabled");
  const set = useCallback(async (on: boolean) => (b ? await b.setEnabled(on) : undefined), [b]);
  return { enabled, set };
}

/** The object, as the server serves it: `undefined` until read, `null` when it does not exist (or is not a live kind). */
export function useLiveObject(artifactId: string): LiveObjectView | null | undefined {
  const b = useLiveBackend();
  return useWatch<LiveObjectView | null>(b, (x, cb) => x.watchObject(artifactId, cb), `obj:${artifactId}`);
}

export function useLiveRequests(artifactId: string): LiveRequestRow[] {
  const b = useLiveBackend();
  return useWatch<LiveRequestRow[]>(b, (x, cb) => x.watchRequests(artifactId, cb), `req:${artifactId}`) ?? [];
}
