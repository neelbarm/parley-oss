// Ownership: the one way to pick a value from a short list: a well with the current word and a chevron, and
// the list as the menu surface with a tick on the chosen row. Replaces the browser's own select, which draws default chrome.
import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Icon } from "./icons";

export type PickOption<T extends string | number> = { value: T; label: string; leading?: ReactNode };

export function PickMenu<T extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled,
  className,
  side = "bottom",
  align = "start",
}: {
  value: T;
  options: ReadonlyArray<PickOption<T>>;
  onChange: (v: T) => void;
  /** Names the control for assistive tech ("Ends", "To"); the shown word is the current option. */
  label: string;
  disabled?: boolean;
  className?: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
}) {
  const current = options.find((o) => o.value === value);
  return (
    <Menu.Root>
      <Menu.Trigger className={["pick-well", className ?? ""].filter(Boolean).join(" ")} disabled={disabled ?? false} aria-label={`${label}: ${current?.label ?? ""}`}>
        {current?.leading}
        <span className="pick-value">{current?.label ?? ""}</span>
        <Icon name="chevron-down" size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" side={side} align={align} sideOffset={6}>
          <Menu.Popup className="menu-surface pick-menu" aria-label={label}>
            {options.map((o) => (
              <Menu.Item key={String(o.value)} className="menu-row" onClick={() => onChange(o.value)}>
                {o.leading}
                <span className="menu-row-label">{o.label}</span>
                <span className="menu-row-hint">{o.value === value ? <Icon name="check" size={14} /> : null}</span>
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
