// Ownership: pairing screen — left-aligned on the ground, Inter, the setup code field, one primary; no hero, no artwork.
import { COPY } from "@parley/core";
import { useEffect, useState, type FormEvent } from "react";

export type PairResult = { ok: true } | { ok: false; code: string; message: string; retryAfterSeconds?: number };

const MESSAGES: Record<string, string> = {
  INVALID_SETUP_CODE: "That code didn't work. Codes are single-use, so make sure it's the newest one.",
  SETUP_CODE_NOT_CONFIGURED: "Pairing isn't set up on the server yet. Create a setup code first.",
  VALIDATION_ERROR: "That doesn't look like a setup code.",
  NETWORK: "Can't reach Parley. Check your connection and try again.",
};

export function PairingScreen({
  onPair,
  notice,
  onRetryKeychain,
}: {
  onPair: (code: string) => Promise<PairResult>;
  notice?: string | undefined;
  onRetryKeychain?: (() => void) | undefined;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(notice ?? null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!lockedUntil) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lockedUntil]);

  const locked = lockedUntil !== null && now < lockedUntil;
  const remaining = locked ? Math.ceil((lockedUntil - now) / 1000) : 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy || locked) return;
    setBusy(true);
    setError(null);
    let r: PairResult;
    try {
      r = await onPair(code.trim());
    } catch {
      r = { ok: false, code: "NETWORK", message: MESSAGES["NETWORK"] ?? "Can't reach Parley." };
    } finally {
      setBusy(false);
    }
    if (r.ok) return;
    if (r.code === "RATE_LIMITED") {
      setLockedUntil(Date.now() + (r.retryAfterSeconds ?? 900) * 1000);
      setNow(Date.now());
      return;
    }
    setError(MESSAGES[r.code] ?? r.message);
  };

  return (
    <main className="pair-screen">
      <div className="pair-drag" data-tauri-drag-region />
      <form className="pair-form" onSubmit={(e) => void submit(e)} aria-describedby="pair-help">
        <h1 className="pair-title">Welcome to Parley</h1>
        <p id="pair-help" className="pair-help">{COPY.settings.setupCodePrompt}. You only do this once on this Mac.</p>
        <label className="sr-only" htmlFor="setup-code">Setup code</label>
        <input
          id="setup-code"
          className="text-field pair-input"
          type="password"
          autoComplete="one-time-code"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Setup code"
          disabled={locked}
          aria-invalid={error !== null}
          aria-describedby={error ? "pair-error" : undefined}
          autoFocus
        />
        {locked ? (
          <p className="pair-status" role="status">
            Too many tries. You can try again in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}.
          </p>
        ) : error ? (
          <p id="pair-error" className="pair-error" role="alert">
            {error}
            {onRetryKeychain ? <> <button type="button" className="link-btn" onClick={onRetryKeychain}>Retry</button></> : null}
          </p>
        ) : null}
        <div className="pair-actions">
          <button type="submit" className="btn-primary" disabled={!code.trim() || busy || locked}>
            {busy ? "Pairing…" : "Pair this Mac"}
          </button>
        </div>
      </form>
    </main>
  );
}
