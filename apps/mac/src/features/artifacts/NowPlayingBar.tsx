// Ownership: the "Now playing" strip for audio whose card is off screen: in the composer slot in a room, and in the
// shell's own dock in every other place, so playback never runs without a control. Pause, the file name (opens it), elapsed and
// total in tabular caption. Video plays in its card only.
import { uiActions } from "../../app/uiStore";
import { Icon } from "../../ui/icons";
import { formatMediaTime, mediaPlayback, useMediaPlayback } from "./mediaPlayback";

/** True while the strip has something to show (audio playing with its card off screen). */
export function useNowPlayingShown(): boolean {
  const active = useMediaPlayback((s) => s.active);
  const visible = useMediaPlayback((s) => (s.active ? s.visibleCardIds.includes(s.active.artifactId) : true));
  return Boolean(active && active.kind === "audio" && active.playing && !visible);
}

export function NowPlayingBar() {
  const active = useMediaPlayback((s) => s.active);
  const shown = useNowPlayingShown();
  if (!active || !shown) return null;

  return (
    <div className="now-playing slot-strip" role="region" aria-label="Now playing">
      <button type="button" className="now-playing-pause" aria-label={`Pause ${active.title}`} onClick={() => mediaPlayback.pause()}>
        <Icon name="pause" size={16} />
      </button>
      <button type="button" className="now-playing-title" onClick={() => uiActions.openArtifact(active.artifactId)} title={active.title}>
        {active.title}
      </button>
      {active.duration > 0 ? (
        <span className="now-playing-time tabular">
          {formatMediaTime(active.currentTime)} / {formatMediaTime(active.duration)}
        </span>
      ) : null}
    </div>
  );
}
