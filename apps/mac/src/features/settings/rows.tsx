// Ownership: grouped rows for Settings, Connections and the room sheets — a section label, 32 px rows over
// hairlines, the label in body, the value or control at the right. No cards.
import type { ReactNode } from "react";
import { Icon, type IconName } from "../../ui/icons";

/** A group: an optional section label (labelStrong ink 2, a hairline under it), then its rows. */
export function Group({ label, note, children, list = false, className }: { label?: string; note?: ReactNode; children: ReactNode; list?: boolean; className?: string }) {
  const Rows = list ? "ul" : "div";
  return (
    <section className={["set-group", className ?? ""].filter(Boolean).join(" ")}>
      {label ? (
        <h3 className="set-label">
          {label}
          {note ? <span className="fine">{note}</span> : null}
        </h3>
      ) : null}
      <Rows className="set-rows">{children}</Rows>
    </section>
  );
}

/** A row with its control (a switch, a well, a button, a value) at the right. */
export function Row({
  label,
  detail,
  icon,
  danger,
  children,
  as: As = "div",
  className,
  detailId,
}: {
  label: ReactNode;
  detail?: ReactNode;
  /** An id for the detail, so a control can read it as its hint (`aria-describedby`). */
  detailId?: string;
  icon?: IconName;
  danger?: boolean;
  children?: ReactNode;
  as?: "div" | "li";
  className?: string;
}) {
  return (
    <As className={["set-row", danger ? "is-danger" : "", className ?? ""].filter(Boolean).join(" ")}>
      {icon ? <Icon name={icon} size={18} /> : null}
      <span className="set-row-text">
        <span className="set-row-label">{label}</span>
        {detail ? (
          <span className="set-row-detail" {...(detailId ? { id: detailId } : {})}>
            {detail}
          </span>
        ) : null}
      </span>
      {children}
    </As>
  );
}

/** A row that does something when pressed: a chevron when it navigates, a value in ink 3 before it. */
export function PressRow({
  label,
  detail,
  icon,
  value,
  chevron = true,
  danger,
  onClick,
  disabled,
  className,
  children,
  ...rest
}: {
  label: ReactNode;
  detail?: ReactNode;
  icon?: IconName;
  value?: ReactNode;
  chevron?: boolean;
  danger?: boolean;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
  "data-conn-id"?: string;
}) {
  return (
    <button
      type="button"
      className={["set-row", danger ? "is-danger" : "", className ?? ""].filter(Boolean).join(" ")}
      onClick={onClick}
      disabled={disabled ?? false}
      {...rest}
    >
      {icon ? <Icon name={icon} size={18} /> : null}
      <span className="set-row-text">
        {children ?? <span className="set-row-label">{label}</span>}
        {detail ? <span className="set-row-detail">{detail}</span> : null}
      </span>
      {value !== undefined && value !== null ? <span className="set-value">{value}</span> : null}
      {chevron ? <Icon name="chevron-right" size={16} className="set-chevron" /> : null}
    </button>
  );
}
