// Ownership: small shared controls — the tooltip, the 28 px icon button, shortcut hints, switch, segment.
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Tooltip } from "@base-ui/react/tooltip";
import { forwardRef, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/** Hover/focus tooltip on the overlay surface (never the only label: buttons carry aria-label too). */
export function Tip({ label, shortcut, children, side = "bottom" }: { label: string; shortcut?: string; children: ReactElement; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner className="positioner" side={side} sideOffset={6}>
          <Tooltip.Popup className="tooltip">
            {label}
            {shortcut ? <Kbd>{shortcut}</Kbd> : null}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  icon: IconName;
  label: string;
  shortcut?: string;
  filled?: boolean;
  iconSize?: 14 | 16 | 18;
  tipSide?: "top" | "bottom" | "left" | "right";
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, shortcut, filled, iconSize = 16, className, tipSide, ...rest },
  ref,
) {
  return (
    <Tip label={label} {...(shortcut ? { shortcut } : {})} {...(tipSide ? { side: tipSide } : {})}>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        className={["icon-btn", className ?? ""].filter(Boolean).join(" ")}
        {...rest}
      >
        <Icon name={icon} size={iconSize} filled={filled ?? false} />
      </button>
    </Tip>
  );
});

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  describedBy,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
  /** Ids of the fine print read after the label and state, as a hint. */
  describedBy?: string;
}) {
  return (
    <BaseSwitch.Root
      className="switch"
      checked={checked}
      onCheckedChange={(v) => onChange(v)}
      aria-label={label}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
      disabled={disabled ?? false}
    >
      <BaseSwitch.Thumb className="switch-thumb" />
    </BaseSwitch.Root>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon?: IconName }>;
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="seg-group" role="radiogroup" aria-label={label} aria-disabled={disabled ? true : undefined}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className="seg-btn"
          disabled={disabled ?? false}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            e.preventDefault();
            const i = options.findIndex((x) => x.value === value);
            const next = options[(i + (e.key === "ArrowRight" ? 1 : options.length - 1)) % options.length];
            if (next) {
              onChange(next.value);
              const sib = (e.currentTarget.parentElement?.querySelectorAll("button") ?? [])[options.indexOf(next)];
              (sib as HTMLButtonElement | undefined)?.focus();
            }
          }}
          tabIndex={o.value === value ? 0 : -1}
        >
          {o.icon ? <Icon name={o.icon} size={14} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}
