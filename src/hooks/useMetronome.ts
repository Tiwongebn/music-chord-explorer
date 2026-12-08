import { useCallback, useEffect, useRef, useState } from "react";

import {
  TAP_RESET_MS,
  bpmFromTaps,
  clampBpm,
  createMetronome,
  DEFAULT_CLICK_SOUND,
  preloadClickSound,
  type ClickSound,
  type MetronomeEngine,
  type SwingFeel,
} from "../utils/metronome";
import { getTempo, setTempo, useTempo } from "../utils/tempo";

export interface UseMetronomeReturn {
  bpm: number;
  setBpm: (bpm: number) => void;
  beatsPerBar: number;
  setBeatsPerBar: (beats: number) => void;
  accentOn: boolean;
  setAccentOn: (on: boolean) => void;
  swing: SwingFeel;
  setSwing: (feel: SwingFeel) => void;
  backbeat: boolean;
  setBackbeat: (on: boolean) => void;
  sound: ClickSound;
  setSound: (sound: ClickSound) => void;
  isRunning: boolean;
  toggle: () => void;
  stop: () => void;
  tap: () => void;
  // Index of the beat currently sounding, or -1 when stopped.
  currentBeat: number;
}

export function useMetronome(): UseMetronomeReturn {
  // Shared with Progressions and the trainer.
  const [bpm] = useTempo();
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  const [accentOn, setAccentOn] = useState(true);
  const [swing, setSwing] = useState<SwingFeel>("off");
  const [backbeat, setBackbeat] = useState(false);
  const [sound, setSoundState] = useState<ClickSound>(DEFAULT_CLICK_SOUND);
  const [isRunning, setIsRunning] = useState(false);
  const [currentBeat, setCurrentBeat] = useState(-1);

  const engineRef = useRef<MetronomeEngine | null>(null);
  const tapsRef = useRef<number[]>([]);

  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = createMetronome(
        { bpm: getTempo(), beatsPerBar: 4, accentOn: true },
        setCurrentBeat
      );
    }

    return engineRef.current;
  }, []);

  // Keep the running engine in step with the controls.
  useEffect(() => {
    getEngine().update({ bpm, beatsPerBar, accentOn, swing, backbeat, sound });
  }, [bpm, beatsPerBar, accentOn, swing, backbeat, sound, getEngine]);

  // Fetch a newly picked sound right away, so a running click
  // switches over within a beat or two.
  const setSound = useCallback((next: ClickSound) => {
    void preloadClickSound(next);
    setSoundState(next);
  }, []);

  // Never leave a click track running after unmount.
  useEffect(() => {
    return () => {
      engineRef.current?.stop();
    };
  }, []);

  const setBpm = useCallback((next: number) => {
    setTempo(clampBpm(next));
  }, []);

  const stop = useCallback(() => {
    getEngine().stop();
    setIsRunning(false);
    setCurrentBeat(-1);
  }, [getEngine]);

  const toggle = useCallback(() => {
    // Go by the UI state, not engine.isRunning(): during the
    // brief audio-unlock wait the engine isn't running yet,
    // but a second tap must still mean "stop".
    if (isRunning) {
      stop();
      return;
    }

    setIsRunning(true);
    getEngine()
      .start()
      .catch(() => {
        setIsRunning(false);
      });
  }, [getEngine, isRunning, stop]);

  const tap = useCallback(() => {
    const now = performance.now();
    const taps = tapsRef.current;

    if (
      taps.length > 0 &&
      now - taps[taps.length - 1] > TAP_RESET_MS
    ) {
      taps.length = 0;
    }

    taps.push(now);

    const tapped = bpmFromTaps(taps);
    if (tapped !== null) {
      setTempo(tapped);
    }
  }, []);

  return {
    bpm,
    setBpm,
    beatsPerBar,
    setBeatsPerBar,
    accentOn,
    setAccentOn,
    swing,
    setSwing,
    backbeat,
    setBackbeat,
    sound,
    setSound,
    isRunning,
    toggle,
    stop,
    tap,
    currentBeat,
  };
}
