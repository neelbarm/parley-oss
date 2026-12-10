// Ownership: the one card — surface 1, the card elevation, radius 12, a 32 px header, a 12 px body, a 32 px
// footer, a Details row, and the five body states (loading, empty, offline, error, expired). Every made thing uses these parts.
import type { ParticipantHandle } from "@parley/core";
import { useId, useState, type ReactNode } from "react";
import { DotStack } from "../../ui/Dot";
import { Icon, type IconName } from "../../ui/icons";

/** The 32 px header: a 16 px kind icon in ink 3, the title (one line), meta at the right, at most one icon button. */
export function CardHeader({
  icon,
  title,
  meta,
  action,
  titleId,
}: {
  icon: IconName;
  title: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  titleId?: string;
}) {
  return (
    <div className="c-head">
      <Icon name={icon} size={16} className="c-kind" />
      <span className="c-title" id={titleId}>
        {title}
      </span>
      {meta ? <span className="c-meta tabular">{meta}</span> : null}
      {action ? <span className="c-action">{action}</span> : null}
    </div>
  );
}

/** The 32 px footer: one caption line in ink 3, and an optional row of 6 px dots at its right end. */
export function CardFooter({
  children,
  dots,
  dotsLabel,
  className,
}: {
  children?: ReactNode;
  dots?: readonly (ParticipantHandle | string)[] | undefined;
  dotsLabel?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={["c-foot", className ?? ""].filter(Boolean).join(" ")}>
      <span className="c-foot-text">{children}</span>
      {dots && dots.length > 0 ? <DotStack handles={dots} {...(dotsLabel ? { label: dotsLabel } : {})} /> : null}
    </div>
  );
}

export type DetailLine = { key: string; value: string; mono?: boolean | undefined };

/** Details: a 32 px row over a hairline; opens to key and value lines. Identifiers are mono. Closed by default. */
export function CardDetails({ lines, label = "Details", defaultOpen = false }: { lines: DetailLine[]; label?: string; defaultOpen?: boolean | undefined }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  if (lines.length === 0) return null;
  return (
    <div className="c-details" data-open={open}>
      <button type="button" className="c-details-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span>{label}</span>
        <Icon name="chevron-down" size={16} className="c-chevron" />
      </button>
      {open ? (
        <dl className="c-kv" id={id}>
          {lines.map((l, i) => (
            <div key={`${l.key}-${i}`} className="c-kv-row">
              <dt>{l.key}</dt>
              <dd className={l.mono ? "is-mono" : undefined}>{l.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** Loading: three surface 2 bars at 100%, 92% and 60%. No shimmer. */
export function CardLoading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="c-body c-loading" aria-busy="true" aria-label={label}>
      <span className="skeleton" />
      <span className="skeleton" />
      <span className="skeleton" />
    </div>
  );
}

export const OFFLINE_OPEN_SENTENCE = "Opens when you're back online.";
export const LOAD_ERROR_SENTENCE = "Couldn't load this.";

/** Empty or offline: one callout sentence in ink 3. Error: the alert icon, the sentence in danger ink, and "Try again". */
export function CardNote({ tone, children, onRetry }: { tone: "empty" | "offline" | "error"; children?: ReactNode; onRetry?: () => void }) {
  if (tone === "error") {
    return (
      <div className="c-body c-note is-error" role="alert">
        <span className="c-note-line">
          <Icon name="alert-circle" size={14} />
          <span>{children ?? LOAD_ERROR_SENTENCE}</span>
        </span>
        {onRetry ? (
          <button type="button" className="link-btn" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </div>
    );
  }
  return <p className="c-body c-note">{children ?? (tone === "offline" ? OFFLINE_OPEN_SENTENCE : "Nothing in this file yet.")}</p>;
}

/** The surface 2 file row inside a card (a task's result, an approval's note): 40 px, radius 8. */
export function FileRow({ icon = "file-text", title, meta }: { icon?: IconName; title: string; meta?: string }) {
  return (
    <div className="c-filerow">
      <Icon name={icon} size={16} className="c-kind" />
      <span className="c-filerow-title">{title}</span>
      {meta ? <span className="c-meta">{meta}</span> : null}
    </div>
  );
}
