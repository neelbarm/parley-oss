/**
 * Ownership: FINISH's `--done "a|b|c"` for `pnpm task:live` (scripts/lib/done-flag.mjs): the owner's finish line from the command line,
 * split on "|", trimmed, blanks dropped. The server checks each line (1 to 140 characters, one line); this only shapes the list.
 */

const MAX_LINES = 5;

/** Takes `--done <value>` or `--done=<value>` out of `args`; `doneWhen` is undefined when there is no line. */
export function takeDoneFlag(args) {
  const out = [];
  let raw;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--done") {
      if (i + 1 >= args.length) throw new Error('--done needs a value, like --done "Under 1,000|Flights both ways"');
      raw = args[i + 1];
      i += 1;
    } else if (a.startsWith("--done=")) {
      raw = a.slice("--done=".length);
    } else {
      out.push(a);
    }
  }
  const lines = raw === undefined ? [] : raw.split("|").map((s) => s.trim()).filter(Boolean);
  if (lines.length > MAX_LINES) throw new Error(`--done takes at most 5 lines; it had ${lines.length}.`);
  return { args: out, doneWhen: lines.length > 0 ? lines : undefined };
}
