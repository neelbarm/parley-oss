// Ownership: the agent dot — a 7 px circle in the agent's colour; shape comes from core's `dotShape`.
import type { ParticipantHandle } from "@parley/core";
import type { CSSProperties } from "react";

export type DotShape = "solid" | "halo" | "pulse" | "dash" | "ring" | "dim";
export type MarkHandle = Exclude<ParticipantHandle, "owner">;

export function isMarkHandle(h: ParticipantHandle): h is MarkHandle {
  return h !== "owner";
}

/** `handle` picks the colour (unknown or Host: the neutral dot). `small` is the 6 px dot used inside a row of dots. */
export function Dot({
  handle,
  shape = "solid",
  small,
  size,
  className,
}: {
  handle?: ParticipantHandle | string;
  shape?: DotShape;
  small?: boolean;
  size?: number;
  className?: string;
}) {
  const style = size ? ({ "--dot-size": `${size}px` } as CSSProperties) : undefined;
  return (
    <i
      className={["dot", `hue-${handle ?? "host"}`, small ? "dot-small" : "", className ?? ""].filter(Boolean).join(" ")}
      data-shape={shape}
      style={style}
      aria-hidden="true"
    />
  );
}

/** A row of 6 px dots; its accessible label lists the names. */
export function DotStack({ handles, label }: { handles: readonly (ParticipantHandle | string)[]; label?: string }) {
  return (
    <span className="dot-stack" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      {handles.map((h, i) => (
        <Dot key={`${h}-${i}`} handle={h} small />
      ))}
    </span>
  );
}
