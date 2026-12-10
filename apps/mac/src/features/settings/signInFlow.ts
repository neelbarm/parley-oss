// Ownership: the OAuth sign-in steps for a connection (§9.18). A sign-in on another site is shown as one sentence and
// needs "Continue" before the server issues anything; the browser opens only on the owner's tap, and only at the host the owner saw.
// The client secret lives in a ref for the length of one flow and is dropped when it ends.
import { useCallback, useEffect, useRef, useState } from "react";
import { OFFLINE_SENTENCE } from "../../data/offline";
import type { RoomBackend, StartSignInInput, StartSignInResult } from "../../data/types";
import { openOrToast } from "../../platform/openLink";
import { hostOf } from "./connectionsCopy";

export type SignInStep =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "confirm"; signInHost: string; serverHost: string }
  | { kind: "opened"; signInHost: string }
  | { kind: "error"; text: string; code?: string };

/** True when the URL is https and on exactly the host the owner was told about. */
export function authorizeUrlMatches(url: string, signInHost: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.host === signInHost;
  } catch {
    return false;
  }
}

export function useSignInFlow(backend: RoomBackend, offline: boolean, onOpened?: () => void) {
  const [step, setStep] = useState<SignInStep>({ kind: "idle" });
  const pending = useRef<{ connectorId: string; serverUrl: string; input: StartSignInInput } | null>(null);
  // The sign-in host on screen in the confirm sentence, and the one the owner pressed Continue for.
  const shownHost = useRef<string | null>(null);
  const confirmedHost = useRef<string | null>(null);
  // The server said this sign-in needs a client ID (no automatic registration). Stays until the flow is cancelled.
  const [clientRequired, setClientRequired] = useState(false);

  // Leaving the screen ends the flow: an answer that arrives later must not open the browser, and nothing stays held.
  useEffect(
    () => () => {
      pending.current = null;
      shownHost.current = null;
      confirmedHost.current = null;
    },
    [],
  );

  const finish = useCallback(
    (r: StartSignInResult, serverUrl: string) => {
      // A sign-in on another site opens only for the exact host the owner confirmed, whatever the server's flags say.
      if (r.needsConfirmation || (r.crossOrigin && confirmedHost.current !== r.signInHost)) {
        // Shown every time, including when the server names a different site on the second call.
        shownHost.current = r.signInHost;
        setStep({ kind: "confirm", signInHost: r.signInHost, serverHost: hostOf(serverUrl) });
        return;
      }
      pending.current = null;
      confirmedHost.current = null;
      if (!r.authorizeUrl || !authorizeUrlMatches(r.authorizeUrl, r.signInHost)) {
        setStep({ kind: "error", text: "The sign-in address didn't match. Nothing was opened." });
        return;
      }
      // The demo never leaves the app; live opens the system browser through the https-only opener.
      if (backend.mode === "live") openOrToast(r.authorizeUrl);
      setStep({ kind: "opened", signInHost: r.signInHost });
      onOpened?.();
    },
    [backend, onOpened],
  );

  const call = useCallback(
    async (input: StartSignInInput) => {
      const p = pending.current;
      if (!p) return;
      if (offline) {
        pending.current = null;
        setStep({ kind: "error", text: OFFLINE_SENTENCE });
        return;
      }
      setStep({ kind: "working" });
      try {
        const r = await backend.startConnectionSignIn(p.connectorId, input);
        // The owner backed out (or started over) while this was in flight: it opens nothing.
        if (pending.current !== p) return;
        finish(r, p.serverUrl);
      } catch (e) {
        if (pending.current !== p) return;
        pending.current = null;
        const code = (e as { code?: unknown } | null)?.code;
        if (code === "OAUTH_CLIENT_REQUIRED") setClientRequired(true);
        setStep({
          kind: "error",
          text: e instanceof Error && e.message ? e.message : "Couldn't start the sign-in.",
          ...(typeof code === "string" ? { code } : {}),
        });
      }
    },
    [backend, offline, finish],
  );

  const start = useCallback(
    (connectorId: string, serverUrl: string, input: StartSignInInput) => {
      pending.current = { connectorId, serverUrl, input };
      shownHost.current = null;
      confirmedHost.current = null;
      void call(input);
    },
    [call],
  );

  const confirm = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    confirmedHost.current = shownHost.current;
    // The same client details again (the first answer saved nothing), plus the owner's confirmation.
    void call({ ...p.input, confirmCrossOrigin: true });
  }, [call]);

  const cancel = useCallback(() => {
    pending.current = null;
    shownHost.current = null;
    confirmedHost.current = null;
    setClientRequired(false);
    setStep({ kind: "idle" });
  }, []);

  return { step, start, confirm, cancel, clientRequired };
}
