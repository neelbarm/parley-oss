// Ownership: The iPhone audio engine — one expo-audio player for the app's life (status updates drive the card). Plays
// with the ring switch respected and stops in the background (v1 needs no background audio).
import { createAudioPlayer, type AudioPlayer, type AudioStatus } from "expo-audio";
import type { AudioEngine, EngineEvents } from "./playback";

export function createAudioEngine(): AudioEngine {
  let player: AudioPlayer | null = null;
  let h: EngineEvents | null = null;
  let pendingSeekMs: number | null = null;
  let wasPlaying = false;

  const onStatus = (s: AudioStatus) => {
    if (!h) return;
    if (s.isLoaded && pendingSeekMs !== null) {
      const at = pendingSeekMs;
      pendingSeekMs = null;
      void player?.seekTo(at / 1000);
    }
    h.onTime(s.currentTime * 1000, s.duration > 0 ? s.duration * 1000 : null);
    if (s.didJustFinish) {
      wasPlaying = false;
      h.onEnded();
      return;
    }
    if (s.playing !== wasPlaying) {
      wasPlaying = s.playing;
      if (s.playing) h.onPlaying();
      else h.onPaused();
    }
    if (s.playbackState === "failed" || s.playbackState === "error") h.onError();
  };

  const ensure = (): AudioPlayer => {
    if (player) return player;
    player = createAudioPlayer(null, { updateInterval: 250 });
    player.addListener("playbackStatusUpdate", onStatus);
    return player;
  };

  return {
    setHandlers: (next) => {
      h = next;
    },
    prime: () => void ensure(),
    load: (url, startMs, autoplay) => {
      const p = ensure();
      pendingSeekMs = startMs > 0 ? startMs : null;
      p.replace({ uri: url });
      if (autoplay) p.play();
    },
    play: () => ensure().play(),
    pause: () => player?.pause(),
    seek: (ms) => {
      if (!player) return;
      if (player.isLoaded) void player.seekTo(ms / 1000);
      else pendingSeekMs = ms;
    },
    unload: () => player?.pause(),
  };
}
