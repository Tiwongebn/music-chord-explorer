import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_BPM, clampBpm } from "./metronome";

// ============================================================
// One tempo for the whole app.
//
// The header metronome, Progressions (playback and the band)
// and the ii–V–I trainer all read and write this value, so
// they never show different BPMs and a click started from the
// header matches whatever you're playing along with.
// ============================================================

let bpm = DEFAULT_BPM;
const listeners = new Set<() => void>();

export function getTempo(): number {
  return bpm;
}

export function setTempo(next: number) {
  const value = clampBpm(Math.round(next));
  if (value === bpm) return;
  bpm = value;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTempo(): [number, (next: number) => void] {
  const value = useSyncExternalStore(subscribe, getTempo, getTempo);
  const set = useCallback((next: number) => setTempo(next), []);
  return [value, set];
}
