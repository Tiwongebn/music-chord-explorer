// ============================================================
// Backing band sounds: a synth upright bass plus a recorded
// ride cymbal, hi-hat foot "chick" and cross-stick count-in
// (Soundza one-shots under public/samples/drums/, about 650 KB,
// fetched when the band first appears). Until they load, or if
// they fail, Tone synths stand in for the drums. Comping chords
// use the app's piano and guitar via scheduleVoicing.
//
// Everything goes through one bus so Stop can cut notes that
// were already scheduled a moment ahead, and through Tone's
// destination so the header's mute applies.
// ============================================================

import * as Tone from "tone";

import { loadOneShot, playOneShot } from "./oneShots";

const RIDE = "samples/drums/ride.wav";
const HAT = "samples/drums/hat-pedal.wav";
const STICK = "samples/drums/cross-stick.wav";

interface Kit {
  bus: Tone.Gain;
  bass: Tone.MonoSynth;
  ride: Tone.MetalSynth;
  hat: Tone.NoiseSynth;
  stick: Tone.MembraneSynth;
}

let kit: Kit | null = null;

// Levels for the recordings, set by ear against the piano and
// the synth bass (the files themselves peak near full scale).
const RIDE_GAIN = 0.32;
const HAT_GAIN = 0.3;
const STICK_GAIN = 0.55;

function getKit(): Kit {
  if (kit) {
    return kit;
  }

  const bus = new Tone.Gain(1).toDestination();

  // Round, woody pluck: a triangle through a low-pass filter
  // that closes quickly after each note.
  const bass = new Tone.MonoSynth({
    oscillator: { type: "triangle" },
    filter: { type: "lowpass", rolloff: -24, Q: 1.2 },
    envelope: { attack: 0.006, decay: 0.4, sustain: 0.35, release: 0.12 },
    filterEnvelope: {
      attack: 0.002,
      decay: 0.22,
      sustain: 0.25,
      release: 0.2,
      baseFrequency: 110,
      octaves: 3.4,
    },
  }).connect(bus);
  bass.volume.value = -9;

  // Ride: a bright metallic ping with a long, quiet wash.
  const rideFilter = new Tone.Filter(5200, "highpass").connect(bus);
  const ride = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 1.1, release: 0.4 },
    harmonicity: 5.1,
    modulationIndex: 24,
    resonance: 6000,
    octaves: 1.2,
  }).connect(rideFilter);
  ride.frequency.value = 340;
  ride.volume.value = -21;

  // Hi-hat foot "chick" on 2 and 4.
  const hatFilter = new Tone.Filter(7000, "highpass").connect(bus);
  const hat = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 },
  }).connect(hatFilter);
  hat.volume.value = -20;

  // Count-in: a dry stick click.
  const stick = new Tone.MembraneSynth({
    pitchDecay: 0.008,
    octaves: 2,
    envelope: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.02 },
  }).connect(bus);
  stick.volume.value = -10;

  kit = { bus, bass, ride, hat, stick };

  return kit;
}

// Build the instruments and fetch the drum recordings ahead of
// the first note.
export function preloadBand(): void {
  getKit();
  void loadOneShot(RIDE);
  void loadOneShot(HAT);
  void loadOneShot(STICK);
}

// A drummer never hits twice exactly alike: tiny pitch changes
// keep repeated hits from sounding like a loop.
function humanRate(spread: number): number {
  return 1 + (Math.random() - 0.5) * spread;
}

// Open the bus from `time` (after a Stop closed it).
export function openBand(time: number): void {
  const { bus } = getKit();

  bus.gain.cancelScheduledValues(time);
  bus.gain.setValueAtTime(1, time);
}

// Fade out fast, cutting anything already scheduled.
export function closeBand(): void {
  if (!kit) {
    return;
  }

  const now = Tone.now();

  kit.bus.gain.cancelScheduledValues(now);
  kit.bus.gain.setTargetAtTime(0, now, 0.015);
  kit.bass.triggerRelease(now);
}

export function playBass(
  midi: number,
  time: number,
  duration: number,
  velocity: number
): void {
  getKit().bass.triggerAttackRelease(
    Tone.Frequency(midi, "midi").toFrequency(),
    duration,
    time,
    velocity
  );
}

export function playRide(time: number, velocity: number): void {
  const { bus, ride } = getKit();

  if (
    playOneShot(RIDE, time, {
      gain: RIDE_GAIN * velocity,
      rate: humanRate(0.03),
      destination: bus,
    })
  ) {
    return;
  }

  ride.triggerAttackRelease(340, 0.3, time, velocity);
}

export function playHat(time: number, velocity: number): void {
  const { bus, hat } = getKit();

  if (
    playOneShot(HAT, time, {
      gain: HAT_GAIN * velocity,
      rate: humanRate(0.04),
      destination: bus,
    })
  ) {
    return;
  }

  hat.triggerAttackRelease(0.05, time, velocity);
}

export function playStick(time: number, accent: boolean): void {
  if (
    playOneShot(STICK, time, {
      gain: accent ? STICK_GAIN : STICK_GAIN * 0.7,
      // The "1" of the count-in sits a little higher.
      rate: accent ? 1.08 : 1,
      destination: getKit().bus,
    })
  ) {
    return;
  }

  getKit().stick.triggerAttackRelease(
    accent ? "G5" : "D5",
    0.05,
    time,
    accent ? 0.9 : 0.6
  );
}
