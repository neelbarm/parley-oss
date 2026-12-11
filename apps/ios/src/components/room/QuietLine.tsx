// Ownership: QUIET on iPhone and web — the one line a roll-call shows when an asked agent has not answered 15 minutes after the ask
// ("Instinct hasn't answered in 18 min."), with its actions in the same group: Ping where Ping reaches that agent, and the ask's one close
// ("Close without Instinct"). Every word is core's (`askQuietSentence`, `askQuietCloseLabel`), built from roster names; agent text never
// reaches it. v7: amber means "waiting on an agent gone quiet" (A status rules), so the line carries an amber clock; the words stay ink 2.
// An ask a week old says no line and offers no Ping; its close stays.
import { ASK_QUIET_AFTER_MS, ASK_QUIET_STALE_MS, askQuietCloseLabel, askQuietSentence, PARTICIPANT_DEFAULTS, type AgentHandle, type AskQuietSeat } from "@parley/core";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { haptics } from "../../lib/haptics";
import { openPing } from "../../lib/ping";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Button } from "../ui/Buttons";
import { Txt } from "../ui/Txt";

/** How often the roll-call re-reads the clock while a seat is quiet. Minutes are all the line shows. */
export const QUIET_TICK_MS = 30_000;

/**
 * The clock for the quiet line, for an open ask with a seat still out (`askedAt` is its creation; null otherwise). It waits, with one
 * timeout, until the ask can be quiet, then ticks every 30 s; a tick inside the same minute keeps the old value, so nothing renders
 * again. It stops a week after the ask (the line is gone by then) and on unmount.
 */
export function useQuietClock(askedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (askedAt === null) return;
    const minute = (t: number) => Math.floor((t - askedAt) / 60_000);
    const read = () => setNow((prev) => (minute(Date.now()) === minute(prev) ? prev : Date.now()));
    let interval: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      read();
      if (Date.now() - askedAt >= ASK_QUIET_STALE_MS) return;
      interval = setInterval(() => {
        read();
        if (Date.now() - askedAt >= ASK_QUIET_STALE_MS) clearInterval(interval);
      }, QUIET_TICK_MS);
    };
    const wait = askedAt + ASK_QUIET_AFTER_MS - Date.now();
    const timer = wait > 0 ? setTimeout(start, wait) : undefined;
    if (wait <= 0) start();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      if (interval !== undefined) clearInterval(interval);
    };
  }, [askedAt]);
  return now;
}

export function QuietLine({
  quiet,
  pings,
  onClose,
  closeTestID,
  closing = false,
  offline,
}: {
  quiet: readonly AskQuietSeat[];
  /** Quiet agents Ping reaches that have no Ping line on the card already (a connected Instinct). */
  pings: readonly AgentHandle[];
  /** The ask's one close action, when it is offered: it sits beside Ping in this group, never apart from the line. */
  onClose?: () => void;
  closeTestID?: string;
  closing?: boolean;
  offline: boolean;
}) {
  const t = useTheme();
  const sentence = askQuietSentence(quiet);
  const closeLabel = askQuietCloseLabel(quiet);
  // A week-old ask: no line and no Ping, but the close stays (it still names who will be absent).
  const shownPings = sentence ? pings : [];
  const close = onClose && closeLabel ? onClose : null;
  if (!sentence && !close) return null;
  return (
    <View testID="quiet-line" style={{ gap: 10, marginHorizontal: -12, marginVertical: -2, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: t.c.warningTint }}>
      {sentence ? (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View style={{ paddingTop: 3 }}>
            <Icon name="clock" size={14} color={t.c.warning} />
          </View>
          <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
            {sentence}
          </Txt>
        </View>
      ) : null}
      {shownPings.length > 0 || close ? (
        // One button style per row (V7 fix 6): small secondaries, 8 apart, wrapping with room for each 44 pt hit area.
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 16, paddingLeft: 22 }}>
          {shownPings.map((h) => (
            <Button
              small
              key={h}
              label={`Ping ${PARTICIPANT_DEFAULTS[h].displayName}`}
              disabled={offline}
              onPress={() => {
                haptics.light();
                // The app's one Ping: Messages, pre-filled with core's fixed line. The owner presses send.
                void openPing(h);
              }}
            />
          ))}
          {close && closeLabel ? (
            <Button small {...(closeTestID ? { testID: closeTestID } : {})} label={closeLabel} disabled={offline || closing} onPress={close} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
