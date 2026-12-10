// Ownership: Agents → This Mac. Duet's runner row (dot, name, one state sentence, runs
// today against the cap, the on switch), the program it starts (picked and confirmed once, natively), "Mark this Mac as the
// runner", the daily cap, "Pause runners" and keep-awake. State comes from `runner.status`, Rust's program check and this Mac's
// own runs only. A phone or browser cannot run a runner: without a native runner the panel is read-only except Pause.
import { useState } from "react";
import { toast } from "sonner";
import type { RunnerSettingsView } from "../../data/runner/types";
import { Count } from "../../ui/Count";
import { Dot } from "../../ui/Dot";
import { Switch } from "../../ui/controls";
import { useNow } from "../presence/usePresence";
import { entryFor } from "./native";
import { runnerLocalActions, useRunnerLocal } from "./runnerLocal";
import { nameOfSeat, rowSentence, rowState, THIS_MAC_WORDS as W, type RowState } from "./runnerWords";
import { useNativeStatus, useRunnerNative, useRunnerPort, useRunnerStatus } from "./useRunner";

function useAct() {
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn()
      .catch((e: unknown) => toast.error((e instanceof Error && e.message) || "Couldn't change that. Try again."))
      .finally(() => setBusy(false));
  };
  return { busy, run };
}

const DOT: Record<RowState, "halo" | "solid" | "dim"> = {
  setup: "dim",
  moved: "dim",
  version: "dim",
  stopped: "dim",
  nodevice: "dim",
  othermac: "solid",
  off: "dim",
  paused: "dim",
  cap: "dim",
  running: "halo",
  unseen: "dim",
  on: "solid",
};

export function ThisMacSection() {
  const port = useRunnerPort();
  const status = useRunnerStatus();
  const native = useRunnerNative();
  const nat = useNativeStatus(native);
  const local = useRunnerLocal();
  const now = useNow();
  const act = useAct();
  const [pausing, setPausing] = useState<boolean | null>(null);
  const [confirmMove, setConfirmMove] = useState(false);
  if (!port) return null;

  const head = (
    <>
      <div className="sec">
        <h2>{W.title}</h2>
      </div>
      <p className="agents-sub">{W.sub}</p>
    </>
  );
  if (status === undefined || (native && nat.status === undefined)) {
    return (
      <section className="agents-section" aria-label={W.title} aria-busy="true">
        {head}
        <div className="agents-panel runner-panel">
          <div className="runner-row is-loading" />
        </div>
      </section>
    );
  }
  if (status === null) return null;

  const hasNative = native !== null && nat.status !== null;
  const settings = (s: Promise<RunnerSettingsView>) => s;

  return (
    <section className="agents-section" aria-label={W.title} data-testid="this-mac">
      {head}
      <div className="agents-panel runner-panel">
        {status.seats.map((seat) => {
          const entry = entryFor(nat.status, seat.cli);
          const facts = {
            participant: seat.participant,
            status,
            entry,
            native: hasNative,
            running: local.running.includes(seat.participant),
            lastRun: local.lastRun,
            now,
            stopped: nat.status?.stopped ?? null,
            heldStopped: local.held === "stopped",
          };
          const state = rowState(facts);
          const name = nameOfSeat(seat.participant);
          const canSwitch = hasNative && status.thisDevice && entry?.program === "ok";
          return (
            <div key={seat.participant} className="runner-block" data-state={state}>
              <div className="runner-row">
                <span className="runner-dot">
                  <Dot handle={seat.participant} shape={DOT[state]} size={8} />
                </span>
                <span className="runner-who">
                  <b>{name}</b>
                  <span data-testid="runner-sentence">{rowSentence(facts)}</span>
                </span>
                <span className="runner-runs">
                  <Count value={seat.runsToday} total={status.dailyCap} />
                  <small>runs today</small>
                </span>
                {hasNative ? (
                  <Switch
                    checked={status.enabled}
                    disabled={act.busy || (!status.enabled && !canSwitch)}
                    label={`${name}'s runner`}
                    onChange={(on) => act.run(() => settings(port.setEnabled(on)))}
                  />
                ) : null}
              </div>

              {hasNative && state === "stopped" ? (
                <div className="runner-setup">
                  <button
                    type="button"
                    className="btn-primary btn-compact"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(async () => {
                        // Rust asks the owner in a native confirm; only the owner's answer there clears the stop.
                        const r = await native!.resume();
                        nat.set(r.status);
                        if (r.picked || !r.status.stopped) runnerLocalActions.setHeld(null);
                      })
                    }
                  >
                    {W.resume}
                  </button>
                </div>
              ) : null}

              {hasNative && (state === "setup" || state === "moved" || state === "version") ? (
                <div className="runner-setup">
                  <p className="runner-setup-title">{W.setupTitle}</p>
                  <p className="runner-setup-body">{W.setupBody}</p>
                  <button
                    type="button"
                    className="btn-primary btn-compact"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(async () => {
                        const r = await native!.pickBinary(seat.cli);
                        nat.set(r.status);
                      })
                    }
                  >
                    {W.choose}
                  </button>
                </div>
              ) : null}

              {hasNative && entry?.path && entry.program === "ok" ? (
                <dl className="runner-facts">
                  <div>
                    <dt>Program</dt>
                    <dd>
                      <code className="runner-path" title={entry.path}>
                        <bdi dir="ltr">{entry.path}</bdi>
                      </code>
                      <button
                        type="button"
                        className="link-btn"
                        disabled={act.busy}
                        onClick={() =>
                          act.run(async () => {
                            const r = await native!.pickBinary(seat.cli);
                            nat.set(r.status);
                          })
                        }
                      >
                        {W.change}
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>Version</dt>
                    <dd>
                      {entry.version && entry.version !== nat.status?.testedVersion
                        ? W.otherVersion(entry.version, nat.status?.testedVersion ?? "")
                        : nat.status?.lastVersion && nat.status.lastVersion !== nat.status.testedVersion
                          ? W.otherVersion(nat.status.lastVersion, nat.status.testedVersion)
                          : W.testedVersion(nat.status?.testedVersion ?? "")}
                    </dd>
                  </div>
                </dl>
              ) : null}

              {hasNative && entry?.program === "ok" && !status.thisDevice ? (
                <div className="runner-mark">
                  <p>{confirmMove ? W.markOtherConfirm : W.markWhy}</p>
                  {confirmMove ? (
                    <span className="runner-mark-confirm">
                      <button
                        type="button"
                        className="btn-well btn-compact"
                        disabled={act.busy}
                        onClick={() => {
                          setConfirmMove(false);
                          act.run(() => settings(port.markThisDevice()));
                        }}
                      >
                        {W.markOtherYes}
                      </button>
                      <button type="button" className="link-btn" onClick={() => setConfirmMove(false)}>
                        {W.cancel}
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-well btn-compact"
                      disabled={act.busy}
                      // Taking the mark from another Mac loses a turn running there: ask first (TB6 N1, review N7).
                      onClick={() => (status.deviceMarked ? setConfirmMove(true) : act.run(() => settings(port.markThisDevice())))}
                    >
                      {status.deviceMarked ? W.markOther : W.mark}
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <ul className="set-rows runner-switches">
        {hasNative ? (
          <li className="set-row">
            <span className="set-row-text">
              <span className="set-row-label">{W.capLabel}</span>
              <span className="set-row-detail">{W.capDetail}</span>
            </span>
            <span className="runner-cap" role="group" aria-label={W.capLabel}>
              <button type="button" className="btn-well btn-compact" aria-label="Fewer runs a day" disabled={act.busy || status.dailyCap <= 1} onClick={() => act.run(() => settings(port.setDailyCap(status.dailyCap - 1)))}>
                −
              </button>
              <span className="set-value is-strong tabular" aria-live="polite">
                {status.dailyCap}
              </span>
              <button
                type="button"
                className="btn-well btn-compact"
                aria-label="More runs a day"
                disabled={act.busy || status.dailyCap >= status.dailyCapCeiling}
                onClick={() => act.run(() => settings(port.setDailyCap(Math.min(status.dailyCap + 1, status.dailyCapCeiling))))}
              >
                +
              </button>
            </span>
          </li>
        ) : null}
        <li className="set-row">
          <span className="set-row-text">
            <span className="set-row-label">{W.pauseLabel}</span>
            <span className="set-row-detail">{W.pauseDetail}</span>
          </span>
          <Switch
            checked={pausing ?? status.paused}
            label={W.pauseLabel}
            onChange={(p) => {
              setPausing(p);
              port
                .setPaused(p)
                .catch((e: Error) => toast.error(e.message || "Couldn't change that. Try again."))
                .finally(() => setPausing(null));
            }}
          />
        </li>
        {hasNative ? (
          <li className="set-row">
            <span className="set-row-text">
              <span className="set-row-label">{W.awakeLabel}</span>
              <span className="set-row-detail">{W.awakeDetail}</span>
            </span>
            <Switch checked={local.keepAwake} label={W.awakeLabel} onChange={(on) => runnerLocalActions.setKeepAwake(on)} />
          </li>
        ) : null}
      </ul>
      <p className="agents-fine">{hasNative ? W.fine : W.noNative}</p>
    </section>
  );
}
