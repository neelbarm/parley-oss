// Ownership: The OAuth sign-in steps for a connection (DESIGN-V4 §9.18). A sign-in on another site is one sentence and
// needs "Continue" before the server issues anything; the system sign-in sheet opens only on the owner's tap, only over https and
// only at the host the owner saw. Client details live in a ref for one flow and are dropped when it ends, fails, or the sheet
// goes away; an answer that lands after the owner backed out opens nothing.
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { OFFLINE_TRY_AGAIN } from "../rooms";
import { hostOf } from "./copy";
import type { ConnectionsBackend, StartSignInInput, StartSignInResult } from "./types";

export type SignInStep =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "confirm"; signInHost: string; serverHost: string }
  | { kind: "opened"; signInHost: string }
  | { kind: "error"; text: string; code: string | null };

/** True when the URL is https and on exactly the host the owner was told about. */
export function authorizeUrlMatches(url: string, signInHost: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.host === signInHost;
  } catch {
    return false;
  }
}

/** The callback is a static Convex page, so this sheet never returns by redirect; it settles when the owner closes it. */
export const SIGN_IN_RETURN_URL = "parley://connections";

export function useSignInFlow(backend: ConnectionsBackend | null, offline: boolean, onSettled?: () => void) {
  const [step, setStep] = useState<SignInStep>({ kind: "idle" });
  const pending = useRef<{ connectorId: string; serverUrl: string; input: StartSignInInput } | null>(null);
  // The sign-in host in the sentence on screen, and the one the owner pressed Continue for.
  const shownHost = useRef<string | null>(null);
  const confirmedHost = useRef<string | null>(null);
  // The server said this sign-in needs a client ID (no automatic registration). Stays until the flow is cancelled.
  const [clientRequired, setClientRequired] = useState(false);
  const alive = useRef(true);
  const settled = useRef(onSettled);
  settled.current = onSettled;

  // Leaving the sheet ends the flow: a later answer opens nothing, and nothing stays held.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      pending.current = null;
      shownHost.current = null;
      confirmedHost.current = null;
    };
  }, []);

  const finish = useCallback(
    (r: StartSignInResult, serverUrl: string) => {
      // A sign-in on another site opens only for the exact host the owner confirmed, whatever the server's flags say.
      // Also ask when the sign-in host differs from the server's own, whatever the server's flags say.
      const elsewhere = r.crossOrigin || r.signInHost !== hostOf(serverUrl);
      if (r.needsConfirmation || (elsewhere && confirmedHost.current !== r.signInHost)) {
        shownHost.current = r.signInHost;
        setStep({ kind: "confirm", signInHost: r.signInHost, serverHost: hostOf(serverUrl) });
        return;
      }
      pending.current = null;
      confirmedHost.current = null;
      if (!r.authorizeUrl || !authorizeUrlMatches(r.authorizeUrl, r.signInHost)) {
        setStep({ kind: "error", text: "The sign-in address didn't match. Nothing was opened.", code: null });
        return;
      }
      setStep({ kind: "opened", signInHost: r.signInHost });
      // The demo never leaves the app. Live opens the system sign-in sheet (never an in-app web view).
      if (backend?.mode !== "live") {
        settled.current?.();
        return;
      }
      void WebBrowser.openAuthSessionAsync(r.authorizeUrl, SIGN_IN_RETURN_URL)
        .catch(() => undefined)
        .finally(() => {
          if (!alive.current) return;
          // The sheet is closed: the "Finish signing in" sentence no longer applies.
          setStep({ kind: "idle" });
          settled.current?.();
        });
    },
    [backend],
  );

  const call = useCallback(
    async (input: StartSignInInput) => {
      const p = pending.current;
      if (!alive.current || !p || !backend) return;
      if (offline) {
        pending.current = null;
        setStep({ kind: "error", text: OFFLINE_TRY_AGAIN, code: null });
        return;
      }
      setStep({ kind: "working" });
      try {
        const r = await backend.startSignIn(p.connectorId, input);
        // The owner backed out, or started over, while this was in flight: it opens nothing.
        if (!alive.current || pending.current !== p) return;
        finish(r, p.serverUrl);
      } catch (e) {
        if (!alive.current || pending.current !== p) return;
        pending.current = null;
        const code = (e as { code?: unknown } | null)?.code;
        if (code === "OAUTH_CLIENT_REQUIRED") setClientRequired(true);
        setStep({ kind: "error", text: e instanceof Error && e.message ? e.message : "Couldn't start the sign-in.", code: typeof code === "string" ? code : null });
      }
    },
    [backend, offline, finish],
  );

  const start = useCallback(
    (connectorId: string, serverUrl: string, input: StartSignInInput) => {
      // The owner left the screen while something else was in flight: the client details go nowhere.
      if (!alive.current) return;
      pending.current = { connectorId, serverUrl, input };
      shownHost.current = null;
      confirmedHost.current = null;
      void call(input);
    },
    [call],
  );

  const confirm = useCallback(() => {
    const p = pending.current;
    if (!p || offline) return;
    confirmedHost.current = shownHost.current;
    // The same client details again (the first answer saved nothing), plus the owner's confirmation.
    void call({ ...p.input, confirmCrossOrigin: true });
  }, [call, offline]);

  const cancel = useCallback(() => {
    pending.current = null;
    shownHost.current = null;
    confirmedHost.current = null;
    setClientRequired(false);
    setStep({ kind: "idle" });
  }, []);

  return { step, start, confirm, cancel, clientRequired };
}
