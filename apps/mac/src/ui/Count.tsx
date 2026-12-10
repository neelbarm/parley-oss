// Ownership: plain-text counts ("5 of 24") and the step meter — Inter with tabular figures; no dot-matrix numerals.
export function Count({
  value,
  total,
  prefix,
  suffix,
  className,
  ariaLabel,
}: {
  value: number;
  total?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const v = Math.max(0, Math.round(value));
  return (
    <span className={["count", "tabular", className ?? ""].filter(Boolean).join(" ")} {...(ariaLabel ? { role: "img", "aria-label": ariaLabel } : {})}>
      {prefix ?? ""}
      {total !== undefined ? `${v} of ${Math.max(0, Math.round(total))}` : v}
      {suffix ?? ""}
    </span>
  );
}

/** Step meter: one 3 px segment per step. Done ink 1, to do line.strong. */
export function Meter({ done, total, segments = 4 }: { done: number; total: number; segments?: number }) {
  const n = Math.max(1, Math.floor(segments));
  const filled = total <= 0 ? 0 : Math.min(n, Math.round((done / total) * n));
  return (
    <span className="meter" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={`meter-seg ${i < filled ? "is-on" : ""}`} />
      ))}
    </span>
  );
}
