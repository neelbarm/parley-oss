// Ownership: the demo Alerts port — D3's numbers (2 need you, 1 is due today), quiet hours and previews held in memory, the same
// refusals as the server for a bad minute. Nothing here reaches a network.
import { DEFAULT_QUIET_HOURS, checkQuietHours } from "@parley/core";
import type { AlertFeed, AlertSettings, AlertsPort, QuietHoursView } from "../alerts/types";

export class DemoAlerts implements AlertsPort {
  private quiet: QuietHoursView = { ...DEFAULT_QUIET_HOURS, isDefault: true };
  private previews = false;
  private readonly feed: AlertFeed = { needs: 2, dueToday: 1, jobsRoomId: null, due: [] };

  watchFeed(_dayKey: string, cb: (feed: AlertFeed) => void): () => void {
    cb(this.feed);
    return () => undefined;
  }

  async getSettings(): Promise<AlertSettings> {
    return { quietHours: this.quiet, previews: this.previews };
  }

  async setQuietHours(q: { startMin: number; endMin: number } | null): Promise<QuietHoursView> {
    if (q !== null) {
      const problem = checkQuietHours(q);
      if (problem !== null) throw new Error(problem);
    }
    this.quiet = q === null ? { ...DEFAULT_QUIET_HOURS, isDefault: true } : { startMin: q.startMin, endMin: q.endMin, isDefault: false };
    return this.quiet;
  }

  async setPreviews(on: boolean): Promise<boolean> {
    this.previews = on;
    return on;
  }
}
