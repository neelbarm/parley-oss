// Ownership: React bindings for presence. One subscription to the room store and one to the shared clock; a light or sentence
// is recomputed from facts and the clock, so it changes with no query, and a component re-renders only when what it draws changes.
import type { RoomMemberHandle } from "@parley/core";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { clockNow, subscribeClock } from "../../app/clock";
import { useBackend } from "../../data/RoomContext";
import type { RoomState } from "../../data/types";
import { getRoomParticipants } from "../../data/types";
import { seatFor, type AgentSeat, type PresenceScope } from "./presenceModel";

/** A selector over room state and the clock, memoised: the same value comes back until `same` says it changed. */
export function useClocked<T>(select: (s: RoomState, now: number) => T, same: (a: T, b: T) => boolean, dep?: unknown): T {
  const backend = useBackend();
  const selRef = useRef(select);
  selRef.current = select;
  const sameRef = useRef(same);
  sameRef.current = same;
  const cache = useRef<{ state: RoomState; now: number; dep: unknown; value: T } | null>(null);
  const subscribe = useCallback(
    (cb: () => void) => {
      const a = backend.subscribe(cb);
      const b = subscribeClock(cb);
      return () => {
        a();
        b();
      };
    },
    [backend],
  );
  const get = (): T => {
    const state = backend.getState();
    const now = clockNow();
    const c = cache.current;
    if (c && c.state === state && c.now === now && Object.is(c.dep, dep)) return c.value;
    const next = selRef.current(state, now);
    const value = c && sameRef.current(c.value, next) ? c.value : next;
    cache.current = { state, now, dep, value };
    return value;
  };
  return useSyncExternalStore(subscribe, get, get);
}

/** The shared clock alone (the doctor sheet and the read line tick on it). */
export function useNow(): number {
  return useSyncExternalStore(subscribeClock, clockNow, clockNow);
}

const sameSeats = (a: AgentSeat[], b: AgentSeat[]): boolean =>
  a.length === b.length &&
  a.every((x, i) => {
    const y = b[i]!;
    return x.handle === y.handle && x.keyState === y.keyState && x.lightState === y.lightState && x.sentence === y.sentence && x.facts === y.facts;
  });

/** Seats (key fill, light, sentence) for the open room's participants, or for every participant across rooms. */
export function seatsOf(s: RoomState, now: number, scope: PresenceScope): AgentSeat[] {
  const people = scope === "room" ? getRoomParticipants(s) : s.participants;
  const facts = s.presence?.facts ?? [];
  const hostBusy = s.thinking.some((t) => t.handle === "host") || s.messages.some((m) => m.author === "host" && m.id in s.streaming);
  return people.map((p) =>
    seatFor(p, facts.find((f) => f.participant === p.handle), now, scope, {
      hostBusy,
      presenceLoaded: s.presence !== null,
      roomName: s.roomName,
      isMember: s.currentRoomMembers.includes(p.handle as RoomMemberHandle),
    }),
  );
}

export function useSeats(scope: PresenceScope): AgentSeat[] {
  return useClocked((s, now) => seatsOf(s, now, scope), sameSeats);
}
