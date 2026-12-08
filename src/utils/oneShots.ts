// ============================================================
// One-shot samples: short recorded hits (ride, hi-hat, wood
// block...) played straight from a decoded buffer.
//
// Each file is fetched once, on first use, and shared. Callers
// ask playOneShot() to sound a hit; it answers false while the
// file is still loading or if it failed, so the caller can fall
// back to its synth and never go silent.
//
// The drum and click recordings come from Soundza (see the
// SOUNDZA-LICENSE.txt next to them under public/samples/).
// ============================================================

import * as Tone from "tone";

interface Entry {
  buffer: Tone.ToneAudioBuffer;
  ready: Promise<boolean>;
  failed: boolean;
}

const entries = new Map<string, Entry>();

// `path` is relative to public/, e.g. "samples/drums/ride.wav".
function entryFor(path: string): Entry {
  const existing = entries.get(path);

  if (existing) {
    return existing;
  }

  let settle: (ok: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => {
    settle = resolve;
  });

  const entry: Entry = {
    buffer: new Tone.ToneAudioBuffer(
      `${import.meta.env.BASE_URL}${path}`,
      () => settle(true),
      () => {
        entry.failed = true;
        settle(false);
      }
    ),
    ready,
    failed: false,
  };

  entries.set(path, entry);

  return entry;
}

// Start fetching now. Resolves true once the hit can be played.
export function loadOneShot(path: string): Promise<boolean> {
  return entryFor(path).ready;
}

// Wait for a set of files, but never longer than `maxMs`, so a
// slow network only delays the first press a little.
export async function loadOneShots(
  paths: string[],
  maxMs = 800
): Promise<void> {
  await Promise.race([
    Promise.all(paths.map(loadOneShot)),
    new Promise((resolve) => window.setTimeout(resolve, maxMs)),
  ]);
}

export function oneShotReady(path: string): boolean {
  const entry = entryFor(path);

  return !entry.failed && entry.buffer.loaded;
}

export interface OneShotOptions {
  gain?: number; // linear, 1 = as recorded
  rate?: number; // playback rate; >1 is higher and shorter
  destination?: Tone.InputNode;
}

// Play one hit at `time` (AudioContext seconds). Returns false,
// without sounding anything, if the sample isn't ready yet.
export function playOneShot(
  path: string,
  time: number,
  { gain = 1, rate = 1, destination }: OneShotOptions = {}
): boolean {
  if (!oneShotReady(path)) {
    return false;
  }

  const source = new Tone.ToneBufferSource({
    url: entryFor(path).buffer,
    playbackRate: rate,
    onended: () => source.dispose(),
  });

  source.connect(destination ?? Tone.getDestination());
  source.start(time, 0, undefined, gain);

  return true;
}
