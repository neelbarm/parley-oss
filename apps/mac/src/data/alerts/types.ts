// Ownership: the Alerts port — what the Mac needs from the server for alerts (MAC11): the counts behind the Dock badge, the timed
// to-dos, the owner's quiet hours and the previews switch. Optional on `RoomBackend`, like `tasks`: a backend without it has no Alerts pane.

/** Minutes of the New York day, 0 to 1439. Equal start and end means no quiet hours. */
export type QuietHoursView = { startMin: number; endMin: number; isDefault: boolean };

/** An open to-do with a time, from `today.get`. */
export type DueAlertItem = { id: string; dueAt: number; filedBy: string; text: string };

/** An approval waiting on the owner in some room (`today.get` `needs.approvals`, MAC13). The title is Parley's sentence, still untrusted. */
export type ApprovalAlert = { id: string; roomId: string; agent: string; title: string };

/** What alerts read from the server, from one `today.get` subscription. */
export type AlertFeed = {
  /** `needs.count` */
  needs: number;
  /** Open items due today (`dueOpenCount`). */
  dueToday: number;
  /** The room the Jobs desk posts into, or null (then nothing is "from Jobs"). */
  jobsRoomId: string | null;
  /** Open, timed, not all-day items for today. */
  due: DueAlertItem[];
  /** Approvals waiting in any room, newest first (capped by the server). Absent from an older server: then only the open room's alert. */
  approvals?: ApprovalAlert[];
};

export type AlertSettings = { quietHours: QuietHoursView; previews: boolean };

export interface AlertsPort {
  /** `today.get` for that New York day (`YYYY-MM-DD`). Asking by name makes a new day a new subscription, so the counts never go stale. */
  watchFeed(dayKey: string, cb: (feed: AlertFeed) => void): () => void;
  /** `push.quietHours` and `push.status`. */
  getSettings(): Promise<AlertSettings>;
  /** `push.setQuietHours`; null restores the default. */
  setQuietHours(q: { startMin: number; endMin: number } | null): Promise<QuietHoursView>;
  /** `push.setPreviews`: global, not per device. */
  setPreviews(on: boolean): Promise<boolean>;
}
