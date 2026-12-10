// Ownership: the approval card for what Host or an agent proposes, and files on their way into the room.
// Header-less: a sentence with a shield, what will change (a quote block or the argument lines), Deny and Allow (or the built
// labels), Details closed by default. Never raw JSON: a connection call opens straight to its argument lines (core's
// `describeArguments`), with Run it as the one primary and Not now; the tool's own name appears only in Details, in mono.
import { describeArguments, inspectUntrustedText, PARTICIPANT_DEFAULTS, type ArgumentLine } from "@parley/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import type { PendingActionView, UploadRow } from "../../data/types";
import { Dot } from "../../ui/Dot";
import { Icon, type IconName } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { CardDetails, type DetailLine } from "../artifacts/Card";
import { describePendingAction, hasHiddenChars, humanToolAction, possessive, toolCallSentence, toolCardView, type PendingCardModel } from "./pendingActions";
import { placeInComposer, roomKeyOf } from "../composer/makeCommand";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { copyPingText, openPingLink, pingTarget } from "./pingOpen";

/** Host text is untrusted: plain text only, control characters shown, never markdown or links. */
function plain(text: string): string {
  return inspectUntrustedText(text).displayPlainText;
}

function cardCopy(model: PendingCardModel, proposer: string): { prompt: string; quote: string | null; approve: string | null } {
  switch (model.kind) {
    case "ping": {
      const name = PARTICIPANT_DEFAULTS[model.target].displayName;
      return { prompt: `${proposer} suggests pinging ${name}.`, quote: model.reason ? plain(model.reason) : null, approve: pingTarget(model.target).openLabel };
    }
    case "ask":
      return { prompt: `${proposer} suggests asking everyone:`, quote: plain(model.question), approve: "Put in the composer" };
    case "post":
      return { prompt: `${proposer} drafted a message for you:`, quote: plain(model.text), approve: "Put in the composer" };
    case "tool":
      return { prompt: toolCallSentence(proposer, plain(model.tool), plain(model.connectorName)), quote: null, approve: "Run it" };
    case "unsupported":
      return { prompt: `${proposer} proposed something Parley can't do from here.`, quote: null, approve: null };
  }
}

/** The arguments of a stored connection payload, as plain lines (a payload that isn't an object has none). */
export function argumentLinesOf(payload: string): ArgumentLine[] {
  try {
    const p = JSON.parse(payload) as { args?: unknown };
    return describeArguments(p.args ?? {});
  } catch {
    return [];
  }
}

/** Run it needs every line shown whole: a line that was cut short, or had hidden characters removed, is not what would be sent. */
export const CUT_SHORT_SENTENCE = "Part of this request is cut short here, so Parley won't run it.";
export function requestIsWhole(lines: readonly ArgumentLine[]): boolean {
  return !lines.some((l) => l.truncated || l.hidden);
}

export type ApprovalState = "waiting" | "allowing" | "allowed" | "denied" | "expired" | "failed";

/** The argument lines: the label column in ink 3, the value in ink 1, hairlines between. Identifiers in mono. */
export function ArgumentLines({ lines }: { lines: readonly ArgumentLine[] }) {
  return (
    <dl className="arg-lines">
      {lines.map((l, i) => (
        <div key={`${l.label}-${i}`} className="arg-line">
          <dt>{plain(l.label)}</dt>
          <dd className={l.mono ? "is-mono" : undefined}>{plain(l.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The request's lines in a surface 2 block. When they are taller than the block it says so and reports whether the owner has
 * scrolled to the end, so the card can keep Run it off until the owner has seen every line.
 */
function ArgsBlock({ lines, label, onSeenAll }: { lines: readonly ArgumentLine[]; label: string; onSeenAll: (seen: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflow(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lines]);
  const seen = !overflow || atEnd;
  useEffect(() => onSeenAll(seen), [seen, onSeenAll]);
  return (
    <>
      <div
        ref={ref}
        className="args-sheet"
        role="region"
        tabIndex={0}
        aria-label={label}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) setAtEnd(true);
        }}
      >
        <ArgumentLines lines={lines} />
      </div>
      {overflow ? <p className="ap-fine">{`Scroll to see all ${lines.length} ${lines.length === 1 ? "line" : "lines"}.`}</p> : null}
    </>
  );
}

/** A quote block (6.8): surface 2, radius 8; an optional first line with a 12 px kind icon and a label. */
export function QuoteBlock({ icon, label, children }: { icon?: IconName | undefined; label?: string | undefined; children: ReactNode }) {
  return (
    <div className="ap-quote">
      {label ? (
        <span className="ap-quote-label">
          {icon ? <Icon name={icon} size={12} /> : null}
          {label}
        </span>
      ) : null}
      <span className="ap-quote-text pending-quote">{children}</span>
    </div>
  );
}

/**
 * The approval card as drawn. Pure: the live card and the demo gallery both render it.
 * `allow` is the one primary (absent: nothing to approve); `deny` is secondary. Return allows while the card has focus.
 */
export function ApprovalCardView({
  sentence,
  sentenceRole,
  state = "waiting",
  children,
  note,
  allow,
  deny,
  footer,
  details,
  detailsOpen,
  actionType,
}: {
  sentence: string;
  sentenceRole?: "status";
  state?: ApprovalState;
  children?: ReactNode;
  note?: ReactNode;
  allow?: { label: string; disabled?: boolean | undefined; hint?: string | undefined; onClick: () => void } | null;
  deny?: { label: string; ariaLabel?: string; disabled?: boolean; onClick: () => void } | null;
  footer?: { text: string; danger?: boolean; onRetry?: () => void } | null;
  details: DetailLine[];
  detailsOpen?: boolean | undefined;
  actionType?: string;
}) {
  const settled = state === "allowed" || state === "denied" || state === "expired" || state === "failed";
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || e.target !== e.currentTarget || settled || !allow || allow.disabled) return;
    e.preventDefault();
    allow.onClick();
  };
  return (
    <div className={`c-card approval-card is-${state}`} data-action-type={actionType} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="ap-body">
        <p className="ap-sentence" role={sentenceRole}>
          <Icon name="shield-check" size={16} className="ap-shield" />
          <span>{sentence}</span>
        </p>
        {children}
        {note}
        {!settled && (allow || deny) ? (
          <div className="ap-acts">
            {deny ? (
              <button type="button" className="btn-well" aria-label={deny.ariaLabel} disabled={deny.disabled || state === "allowing"} onClick={deny.onClick}>
                {deny.label}
              </button>
            ) : null}
            {allow ? (
              <button
                type="button"
                className="btn-primary"
                disabled={allow.disabled || state === "allowing"}
                aria-busy={state === "allowing" || undefined}
                title={allow.hint}
                onClick={allow.onClick}
              >
                {state === "allowing" ? <span className="spinner" aria-hidden="true" /> : null}
                {allow.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {footer ? (
        <div className={`c-foot ap-foot ${footer.danger ? "is-danger" : ""}`}>
          {footer.danger ? <Icon name="alert-circle" size={14} /> : null}
          <span>{footer.text}</span>
          {footer.onRetry ? (
            <button type="button" className="link-btn" onClick={footer.onRetry}>
              Try again
            </button>
          ) : null}
        </div>
      ) : null}
      <CardDetails lines={details} defaultOpen={detailsOpen} />
    </div>
  );
}

export function PendingActionCard({ action: live }: { action: PendingActionView }) {
  const backend = useBackend();
  const offline = useRoom((s) => s.conn !== "online");
  const [busy, setBusy] = useState(false);
  // A long request keeps "Run it" off until the owner has scrolled to the end of it.
  const [seenAll, setSeenAll] = useState(false);
  const [expired, setExpired] = useState(() => Date.now() >= live.expiresAt);
  // An idle room doesn't rebuild its rows, so the card takes itself away when it runs out.
  useEffect(() => {
    const left = live.expiresAt - Date.now();
    if (left <= 0) return setExpired(true);
    const id = setTimeout(() => setExpired(true), Math.min(left, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [live.expiresAt]);
  // The card shows, and approval binds to, the payload it first rendered with. A later update to the same card can't change
  // what the owner approves (the server also re-checks the hash).
  const [action] = useState(live);
  const model = describePendingAction(action);
  const proposer = PARTICIPANT_DEFAULTS[action.proposedBy].displayName;
  const copy = cardCopy(model, proposer);
  // A connection card shows exactly what is hashed and sent, or it can't run.
  const tool = model.kind === "tool" ? toolCardView(action, hasHiddenChars) : null;

  // The lines come from the frozen action, the same payload Run it sends. A cut line keeps Run it off.
  const isTool = model.kind === "tool";
  const lines = useMemo(() => (isTool ? argumentLinesOf(action.payload) : []), [isTool, action.payload]);
  const whole = requestIsWhole(lines);
  const resolve = (decision: "approve" | "dismiss") => {
    if (decision === "approve" && (offline || (model.kind === "tool" && !whole))) return;
    const roomKey = roomKeyOf(backend);
    // Copying needs this tap's user activation, so it starts now; the link opens only after the approval comes back.
    const copied = decision === "approve" && model.kind === "ping" ? copyPingText(model.target) : undefined;
    setBusy(true);
    backend
      .resolvePendingAction(action, decision)
      .then((status) => {
        if (decision === "dismiss") return;
        if (status !== "approved") {
          if (model.kind === "tool") setExpired(true);
          toast(model.kind === "tool" ? "That request expired." : "That suggestion expired.");
          return;
        }
        if (model.kind === "tool") {
          toast("Running it.");
          return;
        }
        // Approving only unlocks the next step; nothing is sent or posted for you.
        // The composer gets exactly the text the card showed (control and bidi characters made visible), never the raw payload,
        // in the room the card was in, and never over what the owner has already typed.
        const here = roomKeyOf(backend);
        if (model.kind === "ping") openPingLink(model.target, copied);
        else if (model.kind === "ask") placeInComposer(`@everyone ${plain(model.question).trim()}`, roomKey, here);
        else if (model.kind === "post") placeInComposer(plain(model.text).trim(), roomKey, here);
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(false));
  };

  const expiredAt = `Expired at ${formatClock(action.expiresAt)}`;
  // The request is the proposer's message: its header (dot, name, time), then the card at the text indent (6.2, 6.3).
  const row = (card: ReactNode) => (
    <div className="ap-row" data-action-type={action.type}>
      <div className="ap-row-head">
        <Dot handle={action.proposedBy} />
        <span className="ap-row-name">{proposer}</span>
        <time className="ap-row-time tabular">{formatClock(action.createdAt)}</time>
      </div>
      <div className="ap-row-card">{card}</div>
    </div>
  );

  if (model.kind === "tool" && tool) {
    const toolId = plain(model.tool);
    const connector = plain(model.connectorName);
    const details: DetailLine[] = [
      { key: "Action", value: toolId, mono: true },
      { key: "Connector", value: connector },
      { key: "Applies to", value: "This one request" },
    ];
    if (expired) {
      return row(
        <ApprovalCardView
          sentence={`${possessive(proposer)} request to ${humanToolAction(toolId, connector)} expired.`}
          sentenceRole="status"
          state="expired"
          footer={{ text: expiredAt }}
          details={[]}
          actionType={action.type}
        />,
      );
    }
    return row(
      <ApprovalCardView
        sentence={copy.prompt}
        sentenceRole="status"
        state={busy ? "allowing" : "waiting"}
        note={
          <>
            {tool.problem ? <p className="ap-fine">{tool.problem}</p> : !whole ? <p className="ap-fine">{CUT_SHORT_SENTENCE}</p> : <p className="ap-fine">This is exactly what it will send.</p>}
            {offline && tool.runnable ? <p className="ap-fine">{OFFLINE_SENTENCE}</p> : null}
          </>
        }
        allow={tool.runnable ? { label: "Run it", disabled: busy || offline || !whole || !seenAll, hint: !whole ? CUT_SHORT_SENTENCE : seenAll ? undefined : "Read the whole request first.", onClick: () => resolve("approve") } : null}
        deny={{ label: "Not now", ariaLabel: `Not now, ${possessive(proposer)} request`, disabled: busy, onClick: () => resolve("dismiss") }}
        details={details}
        detailsOpen
        actionType={action.type}
      >
        {lines.length > 0 ? <ArgsBlock lines={lines} label={`What ${possessive(proposer)} request would send`} onSeenAll={setSeenAll} /> : <SeenNothing onSeen={setSeenAll} />}
      </ApprovalCardView>,
    );
  }

  if (expired) return null;

  const quoteLabel = model.kind === "ping" ? "Why" : model.kind === "ask" ? "Question" : model.kind === "post" ? "Draft" : undefined;
  return row(
    <ApprovalCardView
      sentence={copy.prompt}
      sentenceRole="status"
      state={busy ? "allowing" : "waiting"}
      note={offline && copy.approve ? <p className="ap-fine">{OFFLINE_SENTENCE}</p> : null}
      allow={copy.approve ? { label: copy.approve, disabled: busy || offline, onClick: () => resolve("approve") } : null}
      deny={{ label: "Dismiss", ariaLabel: `Dismiss ${possessive(proposer)} suggestion`, disabled: busy, onClick: () => resolve("dismiss") }}
      details={[
        { key: "Action", value: action.type, mono: true },
        { key: "Proposed by", value: proposer },
        { key: "Applies to", value: "This one request" },
      ]}
      actionType={action.type}
    >
      {copy.quote ? (
        <QuoteBlock icon={model.kind === "post" ? "sticky-note" : undefined} label={quoteLabel}>
          {copy.quote}
        </QuoteBlock>
      ) : null}
    </ApprovalCardView>,
  );
}

/** A call with no arguments has nothing to scroll through. */
function SeenNothing({ onSeen }: { onSeen: (seen: boolean) => void }) {
  useEffect(() => onSeen(true), [onSeen]);
  return null;
}

function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function uploadStatusLine(u: Pick<UploadRow, "phase" | "loaded" | "size" | "error">): string {
  switch (u.phase) {
    case "uploading":
      return `Uploading, ${u.size > 0 ? Math.min(100, Math.round((u.loaded / u.size) * 100)) : 0}%`;
    case "finishing":
      return "Checking the file…";
    case "done":
      return "Filed.";
    case "failed":
      return u.error ?? "The file didn't upload. Try again.";
  }
}

/** What a screen reader hears: the phase, not every progress tick. */
function phaseAnnouncement(u: Pick<UploadRow, "phase" | "loaded" | "size" | "error">): string {
  return u.phase === "uploading" ? "Uploading" : uploadStatusLine(u);
}

export function UploadRowView({ upload }: { upload: UploadRow }) {
  const backend = useBackend();
  const fraction = upload.phase === "uploading" ? (upload.size > 0 ? upload.loaded / upload.size : 0) : 1;
  return (
    <div className={`row row-owner row-upload is-${upload.phase}`}>
      <div className="upload-bubble upload-block">
        <p className="upload-name">
          <span className="upload-title">{upload.name}</span>
          <span className="upload-size tabular">{sizeLabel(upload.size)}</span>
        </p>
        {upload.phase === "failed" ? null : (
          <div
            className="plain-meter"
            role="progressbar"
            aria-label={`Uploading ${upload.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fraction * 100)}
            aria-valuetext={uploadStatusLine(upload)}
          >
            <span style={{ width: `${Math.round(fraction * 100)}%` }} />
          </div>
        )}
        <p className="upload-status">
          <span role="status">
            {upload.phase === "uploading" ? (
              <>
                <span className="sr-only">{phaseAnnouncement(upload)}</span>
                <span aria-hidden="true">{uploadStatusLine(upload)}</span>
              </>
            ) : (
              uploadStatusLine(upload)
            )}
          </span>
          {upload.phase === "uploading" ? (
            <button type="button" className="link-btn quiet" onClick={() => backend.cancelUpload(upload.id)}>
              Cancel
            </button>
          ) : null}
          {upload.phase === "failed" ? (
            <button type="button" className="link-btn quiet" onClick={() => backend.dismissUpload(upload.id)}>
              Dismiss
            </button>
          ) : null}
        </p>
      </div>
    </div>
  );
}
