// Ownership: what surrounds a live object — the notice row under the bar (who changed what since the owner looked, and Mark seen), the version
// bar with its ticks (scrub, Back to now, Restore this), and the Changes pane (proposals waiting for the owner with per-item picks, requests,
// and one row per version). Sentences from the server and node text are agent text: plain, never markdown. V6: no glass, so the bar is a
// solid overlay surface and the notice is a plain row.
import type { LiveHistoryChange } from "../../data/objects/types";
import { useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Dot, DotStack } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { itemSentence, useLiveSession } from "./LiveSession";
import { datelineAt, nameOf, plain, sinceLabel } from "./liveModel";

/** "3 changes since 9:10 PM" with the authors' dots and Mark seen. Not shown in the past: rings and "since" are about now. */
export function NoticeRow() {
  const s = useLiveSession();
  const { ctl, doc } = s;
  if (ctl.readOnly) return null;
  const text = ctl.capsule;
  if (!text) return null;
  const named = ctl.data?.sinceSeen?.byAuthor.filter((a) => a.author !== "owner").map((a) => a.author) ?? [];
  const authors = [...new Set([...named, ...doc.nodes.filter((n) => doc.unseen.includes(n.id)).map((n) => n.author)])];
  return (
    <div className="lv-notice" role="status" data-testid="notice-row">
      <DotStack handles={authors} label={authors.map(nameOf).join(", ")} />
      <span className="lv-notice-text">{text}</span>
      <button type="button" className="link-btn" disabled={ctl.busy} onClick={() => void ctl.markSeen()}>
        Mark seen
      </button>
    </div>
  );
}

/** Words the owner typed that were not taken (or whose place went away): kept in the open, with the sentence that says why. Plain text only. */
export function KeptWordsRow() {
  const s = useLiveSession();
  if (s.kept.length === 0) return null;
  return (
    <div className="lv-kept-list">
      {s.kept.map((k) => (
        <div key={k.id} className="lv-kept" role="alert" data-testid="kept-words">
          <p className="lv-kept-why">{k.why}</p>
          <p className="lv-kept-text">{k.text}</p>
          <div className="lv-kept-acts">
            <button type="button" className="link-btn" onClick={() => s.keepCopy(k.id)}>
              Copy
            </button>
            <button type="button" className="link-btn" disabled={s.ctl.busy || s.readOnly} onClick={() => s.keepAddAsNew(k.id)}>
              Add as new
            </button>
            <button type="button" className="link-btn quiet" onClick={() => s.keepDismiss(k.id)}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The version bar: clock, "Version 12", a 4 x 12 tick per version in its author's hue (the owner's in owner ink), the current one 20 tall. */
export function VersionBar() {
  const s = useLiveSession();
  const { ctl } = s;
  const data = ctl.data;
  const ref = useRef<HTMLDivElement>(null);
  if (!data) return null;
  const head = data.doc.version;
  const oldest = ctl.versions.oldest;
  const rows = data.changes.filter((c) => c.version >= oldest);
  const inView = ctl.past ? ctl.past.version : head;
  const dense = rows.length > 24;
  const older = oldest > 1;

  const pickAt = (clientX: number) => {
    const el = ref.current;
    if (!el || rows.length === 0) return;
    const ticks = [...el.querySelectorAll<HTMLElement>("[data-version]")];
    let best = ticks[0];
    let bestD = Infinity;
    for (const t of ticks) {
      const r = t.getBoundingClientRect();
      const d = Math.abs(clientX - (r.left + r.width / 2));
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best) ctl.scrubTo(Number(best.dataset.version));
  };
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    pickAt(e.clientX);
    const move = (m: PointerEvent) => pickAt(m.clientX);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      ctl.stepScrub(-1);
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      ctl.stepScrub(1);
    } else if (e.key === "Home") {
      e.preventDefault();
      ctl.scrubTo(oldest);
    } else if (e.key === "End") {
      e.preventDefault();
      ctl.scrubTo(null);
    }
  };
  const who = ctl.past ? `${ctl.past.author === "owner" ? "you" : nameOf(ctl.past.author)}, ${sinceLabel(ctl.past.at)}` : "";

  return (
    <div className="lv-versions" data-past={ctl.readOnly || undefined}>
      <div className="lv-vbar">
        <Icon name="clock" size={14} />
        <span className="lv-vlabel tabular" aria-hidden="true">
          {ctl.readOnly ? (
            <>
              Version <b>{inView}</b> of {head}
            </>
          ) : (
            <>
              Version <b>{head}</b>
            </>
          )}
        </span>
        <div
          ref={ref}
          className={`lv-ticks ${dense ? "is-dense" : ""}`}
          role="slider"
          tabIndex={0}
          aria-label="Versions"
          aria-valuemin={oldest}
          aria-valuemax={head}
          aria-valuenow={inView}
          aria-valuetext={ctl.past ? `Version ${inView} of ${head}, by ${who}` : `Version ${head}, the newest`}
          onPointerDown={onDown}
          onKeyDown={onKey}
        >
          {older ? (
            <span className="lv-tick-edge tabular" aria-hidden="true">
              {oldest}
            </span>
          ) : null}
          {rows.map((r) => (
            <button
              key={r.version}
              type="button"
              tabIndex={-1}
              data-version={r.version}
              aria-hidden="true"
              className={`lv-tick hue-${r.author} ${r.version === inView ? "is-current" : ""} ${ctl.readOnly && r.version > inView ? "is-after" : ""}`}
            />
          ))}
          {older ? (
            <span className="lv-tick-edge is-end tabular" aria-hidden="true">
              {head}
            </span>
          ) : null}
        </div>
        {ctl.readOnly ? (
          <>
            <button type="button" className="btn-well btn-compact" onClick={() => ctl.scrubTo(null)}>
              Back to now
            </button>
            <button type="button" className="link-btn" disabled={ctl.busy || !ctl.past} onClick={() => void ctl.restoreThis()}>
              Restore this
            </button>
          </>
        ) : null}
      </div>
      {ctl.past ? (
        <p className="lv-vsentence" role="status">
          {datelineAt(ctl.past.author, ctl.past.at)}
          {ctl.past.summary ? `: ${ctl.past.summary}` : ""}
        </p>
      ) : ctl.readOnly ? (
        <p className="lv-vsentence" role="status">
          Opening that version…
        </p>
      ) : null}
    </div>
  );
}

function versionLine(r: LiveHistoryChange | { version: number; author: string; createdAt: number }): string {
  return `${formatClock(r.createdAt)}, version ${r.version}`;
}

/** The Changes pane (300 wide): proposals waiting, requests, then one row per version, newest first. */
export function ChangesPane() {
  const s = useLiveSession();
  const { ctl, doc } = s;
  const data = ctl.data;
  if (!data) return null;
  const head = data.doc.version;
  const inView = ctl.past ? ctl.past.version : head;
  const oldest = ctl.versions.oldest;
  const rows = [...data.changes].reverse();
  const open = ctl.requests.filter((r) => r.status === "open");

  return (
    <aside className="lv-changes" aria-label="Changes" data-testid="changes-pane">
      <h2 className="lv-changes-head">Changes</h2>
      {ctl.readOnly ? <p className="lv-changes-sub">You are reading version {inView}. Nothing here can be changed until you go back to now.</p> : null}

      {!ctl.readOnly && data.proposals.length > 0 ? (
        <section className="lv-waiting-you" aria-label="Waiting for you">
          <h3>
            Waiting for you <span className="tabular">{data.proposals.length}</span>
          </h3>
          {data.proposals.map((p) => {
            const picked = Object.entries(s.picks[p.id] ?? {}).filter(([, v]) => v === "accept").length;
            return (
              <div key={p.id} className="lv-pblock" data-testid="proposal-block">
                <p className="lv-pwho">
                  <Dot handle={p.author} small />
                  <span>
                    <b>{nameOf(p.author)}</b> suggests {p.items.length} {p.items.length === 1 ? "change" : "changes"}
                  </span>
                </p>
                {p.note ? <p className="lv-proposal-note">{plain(p.note)}</p> : null}
                <ol className="lv-pitems">
                  {p.items.map((it) => {
                    const pick = s.picks[p.id]?.[it.index];
                    return (
                      <li key={it.index} data-pick={pick}>
                        <span>{plain(itemSentence(doc, it))}</span>
                        <span className="lv-pitem-acts">
                          <button type="button" className="link-btn quiet" aria-pressed={pick === "reject"} onClick={() => s.setPick(p.id, it.index, pick === "reject" ? null : "reject")}>
                            {pick === "reject" ? "Rejected" : "Reject"}
                          </button>
                          <button type="button" className="link-btn" aria-pressed={pick === "accept"} onClick={() => s.setPick(p.id, it.index, pick === "accept" ? null : "accept")}>
                            {pick === "accept" ? "Accepted" : "Accept"}
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ol>
                {p.items.length === 0 ? <p className="lv-proposal-note">This suggestion can't be shown item by item. You can accept or reject all of it.</p> : null}
                <div className="lv-pfoot">
                  {picked > 0 ? (
                    <button type="button" className="btn-primary btn-compact" disabled={ctl.busy} onClick={() => void s.answer(p, "picked")}>
                      Write {picked} picked
                    </button>
                  ) : (
                    <button type="button" className="btn-well btn-compact" disabled={ctl.busy} onClick={() => void s.answer(p, "all")}>
                      Accept all {p.items.length || ""}
                    </button>
                  )}
                  <button type="button" className="link-btn quiet" disabled={ctl.busy} onClick={() => void s.answer(p, "reject")}>
                    Reject all
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      ) : null}

      <ol className="lv-vlist" aria-label="Versions">
        {open.map((r) => (
          <li key={r.requestId} className="lv-vrow is-request">
            <Dot handle="owner" small />
            <span className="lv-vtext">
              <b>You</b> asked {nameOf(r.target)} to {r.kind === "critique" ? "critique" : "expand"} {r.nodeId ? plain(doc.nodes.find((n) => n.id === r.nodeId)?.text ?? "this") : "this"}.
            </span>
            <span className="lv-vmeta">waiting for {nameOf(r.target)}</span>
          </li>
        ))}
        {rows.map((r) => {
          const reachable = r.version >= oldest && r.hasOps;
          const isHead = r.version === head;
          const current = r.version === inView;
          return (
            <li key={r.version}>
              <button
                type="button"
                className={`lv-vrow ${current ? "is-current" : ""} ${ctl.readOnly && r.version > inView ? "is-after" : ""}`}
                disabled={!reachable}
                aria-current={current ? "true" : undefined}
                onClick={() => ctl.scrubTo(isHead ? null : r.version)}
              >
                {r.author === "owner" ? <Dot handle="owner" small /> : <Dot handle={r.author} small />}
                <span className="lv-vtext">{plain(r.summary)}</span>
                <span className="lv-vmeta tabular">{ctl.readOnly && isHead ? "now" : versionLine(r)}</span>
              </button>
            </li>
          );
        })}
        {oldest > 1 ? <li className="lv-vold">Older versions keep only their sentence.</li> : null}
      </ol>
    </aside>
  );
}
