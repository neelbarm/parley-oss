// Ownership: Which Connections backend the app uses (demo or live). It carries a backend only: no list, no key, no secret
// is ever kept here, so nothing a sheet typed can outlive the sheet.
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { DeviceSession } from "../session";
import { getConvexClient } from "../convexApi";
import { DeviceCalendarSync } from "./deviceCalendar";
import { demoConnections } from "./demo";
import { createLiveConnections } from "./live";
import type { ConnectionsBackend } from "./types";

export const ConnectionsContext = createContext<ConnectionsBackend | null>(null);

export function useConnections(): ConnectionsBackend | null {
  return useContext(ConnectionsContext);
}

export function DemoConnectionsProvider({ children }: { children: ReactNode }) {
  return <ConnectionsContext.Provider value={demoConnections}>{children}</ConnectionsContext.Provider>;
}

export function LiveConnectionsProvider({ session, children }: { session: DeviceSession; children: ReactNode }) {
  const token = session.sessionToken;
  const backend = useMemo(() => {
    const client = getConvexClient();
    return client ? createLiveConnections(client, token) : null;
  }, [token]);
  return (
    <ConnectionsContext.Provider value={backend}>
      <DeviceCalendarSync backend={backend} />
      {children}
    </ConnectionsContext.Provider>
  );
}
