// Ownership: the one context menu used by the thread and Playground rows (overlay surface, radius 12, 4 px padding,
// 32 px rows) — opened by right-click, long-press, Shift+F10 or the ContextMenu key; focus moves to the first item, arrows/Home/End
// move it, Escape or Tab closes and focus goes back to what opened it. Outside pointer-down closes. Destructive items go last,
// after a separator, in danger ink.
import { Fragment, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon, type IconName } from "./icons";

export type ContextMenuItem = {
  label: string;
  onSelect: () => void;
  /** Optional 16 px icon in ink 2 before the label. */
  icon?: IconName;
  /** Optional shortcut hint at the right, caption ink 3. */
  shortcut?: string;
  /** A destructive item: danger ink, moved after a separator at the end. */
  destructive?: boolean;
  /** Indents the row by this many 14 px steps (an outline of places). */
  indent?: number;
  /** A tick at the right (the current choice). */
  checked?: boolean;
  /** A caption row that is not a choice: ink 3 text, skipped by the arrow keys. */
  heading?: boolean;
  disabled?: boolean;
};

export type ContextMenuAnchor = {
  x: number;
  y: number;
  /** Element focused again when the menu closes (the message row or shelf row that opened it). */
  returnFocus?: HTMLElement | null;
};

/** True for the keys that open a context menu from the keyboard. */
export function isContextMenuKey(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
}

/** An anchor at the lower left of an element, for menus opened from the keyboard. */
export function anchorFor(el: HTMLElement): ContextMenuAnchor {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + 12), y: Math.round(r.top + Math.min(r.height, 28)), returnFocus: el };
}

export function ContextMenu({
  anchor,
  label,
  items,
  onClose,
  width = 220,
}: {
  anchor: ContextMenuAnchor;
  label: string;
  items: readonly ContextMenuItem[];
  onClose: () => void;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const close = (restore: boolean) => {
    closeRef.current();
    if (restore) anchor.returnFocus?.focus();
  };

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = () => closeRef.current();
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const entries = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = entries.indexOf(document.activeElement as HTMLElement);
    const move = (i: number) => entries[(i + entries.length) % entries.length]?.focus();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      move(at + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(at - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      move(0);
    } else if (e.key === "End") {
      e.preventDefault();
      move(entries.length - 1);
    }
  };

  const ordered = [...items.filter((it) => !it.destructive), ...items.filter((it) => it.destructive)];
  const rowCount = ordered.length;
  const firstDestructive = ordered.findIndex((it) => it.destructive);
  const vw = typeof window !== "undefined" ? window.innerWidth : anchor.x + width;
  const vh = typeof window !== "undefined" ? window.innerHeight : anchor.y + 120;
  return (
    <div
      ref={ref}
      className="menu-surface context-menu"
      role="menu"
      aria-label={label}
      style={{ width, left: Math.min(anchor.x, Math.max(12, vw - width - 12)), top: Math.min(anchor.y, Math.max(12, vh - 32 * Math.min(rowCount, 14) - 28)), maxHeight: Math.max(160, vh - 24), overflowY: "auto" }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      {ordered.map((it, i) => (
        <Fragment key={`${i}-${it.label}`}>
          {i === firstDestructive && i > 0 ? <div className="menu-sep" role="separator" /> : null}
          {it.heading ? (
            <div className="menu-heading" role="presentation">
              {it.label}
            </div>
          ) : (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={it.disabled ?? false}
              className={`menu-row${it.destructive ? " is-destructive" : ""}`}
              style={it.indent ? { paddingLeft: 10 + it.indent * 14 } : undefined}
              onClick={() => {
                close(false);
                it.onSelect();
              }}
            >
              {it.icon ? <Icon name={it.icon} size={16} /> : null}
              <span className="menu-row-label">{it.label}</span>
              {it.checked ? <Icon name="check" size={14} /> : null}
              {it.shortcut ? <span className="menu-row-hint">{it.shortcut}</span> : null}
            </button>
          )}
        </Fragment>
      ))}
    </div>
  );
}
