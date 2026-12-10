// Ownership: Settings → Alerts (MAC11). Groups in order: This Mac, Quiet hours, On the lock screen, What alerts,
// Dock badge. Quiet hours and the previews switch are the server's (`push.setQuietHours`, `push.setPreviews`), so the phone follows;
// "What alerts" is read-only; the Dock count switch is this Mac's own. Words are D3's, except where B11's review changed the rule:
// quiet hours HOLD alerts and show them once when they end, so the fine print says that instead of "nothing held is sent later".
import { DEFAULT_QUIET_HOURS, nyDayKeyOf } from "@parley/core";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import type { AlertFeed } from "../../data/alerts/types";
import { useBackend } from "../../data/RoomContext";
import { notificationAccess, openNotificationSettings, type NotificationAccess } from "../../platform/native";
import { Switch } from "../../ui/controls";
import { Group, Row } from "./rows";

/** A minute of the New York day as a 12-hour clock: 1320 reads "10:00 PM". */
export function minutesLabel(min: number): string {
  const h = Math.floor(min / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(min % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

const STEP = 30;
const WHAT_ALERTS: ReadonlyArray<readonly [string, string]> = [
  ["An agent mentions you, answers you or asks you something", "Alert"],
  ["Something new in Needs you", "Alert"],
  ["A to-do with a time", "15 minutes before"],
  ["The rundown", "Once, no sound"],
  ["Other agent messages", "One per room"],
];

const ACCESS_DETAIL: Record<NotificationAccess, string> = {
  granted: "Allowed in macOS. Parley alerts while it is running.",
  denied: "Turned off in macOS. Parley cannot alert until you allow it there.",
  default: "Not allowed in macOS yet. Turn on banners for Parley in System Settings, Notifications.",
};

function TimeWell({ label, value, disabled, onPick }: { label: string; value: number; disabled: boolean; onPick: (min: number) => void }) {
  const grid: number[] = [];
  for (let m = 0; m < 24 * 60; m += STEP) grid.push(m);
  if (!grid.includes(value)) grid.push(value);
  grid.sort((a, b) => a - b);
  return (
    <select className="select time-well" aria-label={label} value={value} disabled={disabled} onChange={(e) => onPick(Number(e.target.value))}>
      {grid.map((m) => (
        <option key={m} value={m}>
          {minutesLabel(m)}
        </option>
      ))}
    </select>
  );
}

export function AlertsSection() {
  const backend = useBackend();
  const port = backend.alerts ?? null;
  const prefs = useUi((u) => u.alertPrefs);
  const [access, setAccess] = useState<NotificationAccess>("default");
  const [feed, setFeed] = useState<AlertFeed | null>(null);
  // The owner's hours from before the owner switched quiet hours off, so switching back on restores them.
  const [lastOn, setLastOn] = useState<{ startMin: number; endMin: number; isDefault: boolean } | null>(null);

  useEffect(() => {
    if (!port) return;
    let alive = true;
    void port.getSettings().then(
      (s) => alive && uiActions.setAlertPrefs({ previews: s.previews, quietHours: s.quietHours }),
      () => undefined,
    );
    // The same day key as `useAlerts`, so the client shares one `today.get` subscription.
    const stop = port.watchFeed(nyDayKeyOf(Date.now()), setFeed);
    return () => {
      alive = false;
      stop();
    };
  }, [port]);
  // Read again when the owner comes back to the window: the owner may just have turned banners on in System Settings.
  useEffect(() => {
    const read = () => void notificationAccess().then(setAccess, () => undefined);
    read();
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const ids = { quiet: useId(), previews: useId(), badge: useId() };

  if (!port) {
    return (
      <p className="fine" data-testid="alerts-unavailable">
        Alerts arrive with the next update of the server.
      </p>
    );
  }

  const quiet = prefs.quietHours ?? { ...DEFAULT_QUIET_HOURS, isDefault: true };
  const quietOn = quiet.startMin !== quiet.endMin;
  const writeQuiet = (next: { startMin: number; endMin: number } | null) =>
    port.setQuietHours(next).then(
      (q) => uiActions.setAlertPrefs({ quietHours: q }),
      (e: Error) => void toast.error(e.message || "Couldn't change that. Try again."),
    );
  const setPreviews = (on: boolean) =>
    port.setPreviews(on).then(
      (v) => uiActions.setAlertPrefs({ previews: v }),
      (e: Error) => void toast.error(e.message || "Couldn't change that. Try again."),
    );
  const needs = feed?.needs ?? 0;
  const due = feed?.dueToday ?? 0;

  return (
    <>
      <Group label="This Mac">
        <Row label="Banners and sounds" detail={ACCESS_DETAIL[access]}>
          <button
            type="button"
            className="btn-well btn-compact"
            onClick={() => void openNotificationSettings().then((ok) => ok || toast("Open System Settings, then Notifications, then Parley."))}
          >
            System Settings
          </button>
        </Row>
      </Group>
      <Group label="Quiet hours">
        <Row label="Quiet hours">
          <Switch
            checked={quietOn}
            label="Quiet hours"
            describedBy={ids.quiet}
            onChange={(on) => {
              if (on) void writeQuiet(lastOn && !lastOn.isDefault ? { startMin: lastOn.startMin, endMin: lastOn.endMin } : null);
              else {
                setLastOn(quiet);
                void writeQuiet({ startMin: quiet.startMin, endMin: quiet.startMin });
              }
            }}
          />
        </Row>
        <Row label="From">
          <span className="time-wells">
            <TimeWell label="Quiet hours start" value={quiet.startMin} disabled={!quietOn} onPick={(m) => void writeQuiet({ startMin: m, endMin: quiet.endMin })} />
            <span className="set-value">to</span>
            <TimeWell label="Quiet hours end" value={quiet.endMin} disabled={!quietOn} onPick={(m) => void writeQuiet({ startMin: quiet.startMin, endMin: m })} />
          </span>
        </Row>
      </Group>
      <p className="fine alerts-fine" id={ids.quiet}>
        New York time. Nothing alerts between these times. What comes in is held and shows once when they end, and it waits in the room and in Needs you. A to-do you timed yourself still alerts.
      </p>
      <Group label="On the lock screen">
        <Row label="Show message previews" detailId={ids.previews} detail="Off: an alert says only who wrote and where. On: it also shows the start of the message, which anyone near your lock screen can read.">
          <Switch checked={prefs.previews} label="Show message previews" describedBy={ids.previews} onChange={(on) => void setPreviews(on)} />
        </Row>
      </Group>
      <Group label="What alerts">
        {WHAT_ALERTS.map(([label, value]) => (
          <Row key={label} label={label}>
            <span className="set-value">{value}</span>
          </Row>
        ))}
      </Group>
      <p className="fine alerts-fine">Never: desk posts, anything from Jobs, changes on maps, boards and lists, suggested edits, and your own asides.</p>
      <Group label="Dock badge">
        <Row
          label="Count on the Dock icon"
          detailId={ids.badge}
          detail={`Needs you plus what is due today. Now ${needs + due}: ${needs} need${needs === 1 ? "s" : ""} you, ${due} ${due === 1 ? "is" : "are"} due today. Unread messages do not count.`}
        >
          <Switch checked={prefs.dockBadge} label="Count on the Dock icon" describedBy={ids.badge} onChange={uiActions.setDockBadgeOn} />
        </Row>
      </Group>
    </>
  );
}
