import { useTempo } from "../utils/tempo";
import {
  SWING_FEELS,
  swingRatio,
  type SwingFeel,
} from "../utils/metronome";

// "Off" only makes sense for the metronome's eighth-note clicks.
const PLAYBACK_FEELS = SWING_FEELS.filter((item) => item.id !== "off");
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  functionDescriptions,
  generateRandomProgression,
  progressionMap,
  progressionsGlossary,
  scaleIntervals,
  type ScaleType,
} from "../data/scales";
import { chordTypes } from "../data/chords";
import {
  beatOptions,
  defaultTimeSignatureId,
  getTimeSignature,
  maxBeats,
  minBeats,
  timeSignatures,
} from "../data/rhythm";
import {
  getPatterns,
  getPattern,
  getDefaultPatternId,
} from "../data/patterns";
import { getStyle, getDefaultStyleId } from "../data/playStyles";
import {
  buildScaleChords,
  classifyChordInKey,
  getDisplayKeyRoot,
  resolveChordSnapshot,
  type ChordKeyRelation,
  type ScaleChord,
} from "../utils/scaleHarmony";
import {
  convertRootNote,
  formatNoteForDisplay,
  getNotesByPreference,
  getPitchClass,
  type AccidentalPreference,
} from "../utils/musicTheory";
import { keyRootName } from "../utils/progressionSearch";
import ChordBuilder from "./ChordBuilder";
import ProgressionScaleHints from "./ProgressionScaleHints";
import BackingBand, { type BandChordInfo } from "./BackingBand";
import HelpTip from "./HelpTip";
import { usePanel } from "../hooks/usePanel";
import { useMediaQuery } from "../hooks/useMediaQuery";
import FindProgression from "./progressions/FindProgression";
import {
  decodeProgression,
  encodeProgression,
  routeParams,
  setRouteParams,
} from "../utils/route";
import { useBackingBand } from "../hooks/useBackingBand";
import SubstitutionPanel from "./SubstitutionPanel";
import { WhyChordPanel } from "./WhyThisChord";
import {
  applySubstitution,
  suggestSubstitutions,
  type Substitution,
} from "../utils/substitutions";
import {
  buildChord,
  catalogIndexFor,
  DEFAULT_CHORD_SPEC,
  specForIntervals,
  type ChordSpec,
} from "../utils/chordBuild";
import {
  INSTRUMENTS,
  isInstrumentId,
  playChordOn,
  preloadInstrument,
  playTimedProgression,
  playTimedProgressionLoop,
  type InstrumentId,
  type ProgressionLoopHandle,
  type TimedChord,
} from "../utils/audio";

const SOUND_STORAGE_KEY = "chord-explorer:progression-sound";

function loadSound(): InstrumentId {
  try {
    const saved = window.localStorage.getItem(SOUND_STORAGE_KEY);
    return isInstrumentId(saved) ? saved : "piano";
  } catch {
    return "piano";
  }
}
import {
  DEFAULT_CHORD_BEATS,
  deleteProgression,
  loadSavedProgressions,
  saveProgression,
  type ProgressionChord,
  type SavedProgression,
} from "../utils/savedProgressions";

interface ChordProgressionsProps {
  // False while another section is showing. The component
  // stays mounted (so the progression survives) but stops
  // anything it's playing.
  active?: boolean;
  rootNote: string;
  accidentalPreference: AccidentalPreference;
  onRootChange: (note: string) => void;
  onAccidentalPreferenceChange: (
    preference: AccidentalPreference
  ) => void;
}

const functionClass: Record<string, string> = {
  Tonic: "fn-tonic",
  Subdominant: "fn-subdominant",
  Dominant: "fn-dominant",
};

// Shown by default — the categories a newcomer is likely to
// recognize. The rest (Suspended, Extended, Altered, Added
// Tone) are hidden behind "Show advanced chord types" so the
// dropdown doesn't overwhelm a first-time visitor with things
// like "Dominant 7th Sharp 9" before they've met a plain 7th
// chord.
const basicChordCategories = [
  "Triads",
  "Sixth Chords",
  "Seventh Chords",
];

const advancedChordCategories = [
  "Suspended",
  "Extended Chords",
  "Altered Chords",
  "Added Tone Chords",
];

// Labels/classes for the borrowed/chromatic chord badge.
// "diatonic" chords get no badge at all (see render below).
const relationLabel: Record<ChordKeyRelation, string> = {
  diatonic: "",
  borrowed: "Borrowed",
  chromatic: "Chromatic",
};

// What the inline chord builder is working on: a new chord
// (index null) or the progression slot at `index`. `id`
// changes every time it opens, to remount the builder fresh.
interface BuilderTarget {
  id: number;
  index: number | null;
  rootNote: string;
  spec: ChordSpec;
}

// The builder settings for a chord already in a progression.
function specForChord(chord: ProgressionChord): ChordSpec {
  if (chord.build) {
    return chord.build;
  }

  const catalogChord =
    chord.chordTypeIndex === undefined
      ? undefined
      : chordTypes[chord.chordTypeIndex];

  return catalogChord
    ? specForIntervals(catalogChord.intervals)
    : DEFAULT_CHORD_SPEC;
}

const relationClass: Record<ChordKeyRelation, string> = {
  diatonic: "",
  borrowed: "relation-borrowed",
  chromatic: "relation-chromatic",
};

function ChordProgressions({
  active = true,
  rootNote,
  accidentalPreference,
  onRootChange,
  onAccidentalPreferenceChange,
}: ChordProgressionsProps) {
  // Scale, time signature and the progression itself come
  // from the URL when the page was opened with them, and are
  // written back as they change (see utils/route.ts).
  const [scaleType, setScaleType] = useState<ScaleType>(() =>
    routeParams("progressions").scale === "minor" ? "minor" : "major"
  );

  // -1 means "use each degree's natural triad" (the default,
  // simplest view). Any other value is an index into
  // chordTypes — the whole key gets voiced with that one
  // chord type, exactly like Explore's chord-type dropdown.
  // This only affects how the diatonic row above is VOICED
  // for browsing — it has no bearing on chords already
  // sitting in the builder below (see ProgressionChord).
  const [chordTypeIndex, setChordTypeIndex] =
    useState<number>(-1);

  // Keeps the "advanced" chord categories (Suspended,
  // Extended, Altered, Added Tone) collapsed by default so
  // newcomers see a short, familiar list first.
  const [showAdvancedChordTypes, setShowAdvancedChordTypes] =
    useState(false);

  const [showGlossary, setShowGlossary] = useState(false);

  // Mobile-only accordion state for the two Progressions
  // control fieldsets below. Desktop/tablet always render
  // both groups fully expanded regardless of these values —
  // the collapse behavior only takes visual effect under the
  // existing 700px breakpoint (see .control-group-content in
  // App.css) — because testers only reported excessive
  // scrolling through "quite tall" stacked fieldsets on
  // phones, not on larger screens. Harmony Selection starts
  // open since picking a key/scale is the primary action on
  // this tab; Playback & Groove starts collapsed since it's
  // the secondary, less-frequently-touched section.
  const [isHarmonyGroupOpen, setIsHarmonyGroupOpen] =
    useState(true);
  const [isPlaybackGroupOpen, setIsPlaybackGroupOpen] =
    useState(false);

  // Tempo for every chord-sequence playback in this tab
  // (templates, the builder, saved progressions) — one shared
  // control rather than a separate dial per list. Stored as
  // seconds-per-chord internally since that's what the audio
  // helpers expect; the UI shows it as a BPM-style value.
  // The app-wide tempo (shared with the header metronome and
  // the trainer), kept here as seconds per beat for the audio
  // helpers.
  const [bpm, setBpm] = useTempo();
  const chordSeconds = 60 / bpm;

  // Time signature only affects how the builder visually
  // groups its chord slots into bars (vertical divider
  // lines) — it does not change playback timing, which comes
  // purely from each chord's own beat count + chordSeconds
  // below. See data/rhythm.ts for why 6/8 isn't special-cased.
  const [timeSignatureId, setTimeSignatureId] = useState(() => {
    const id = routeParams("progressions").ts;
    return timeSignatures.some((option) => option.id === id)
      ? (id as string)
      : defaultTimeSignatureId;
  });

  const timeSignature = getTimeSignature(timeSignatureId);

  // chordSeconds above is actually "seconds per beat" now
  // that chords can span more than one beat — kept the same
  // variable/slider so the tempo control's range and feel are
  // unchanged from before per-chord timing existed (where
  // every chord was implicitly exactly 1 beat long).
  const secondsPerBeat = chordSeconds;

  // One feel for everything on this page: the builder's own
  // playback and the Play along band both read it, so there is
  // a single place to choose straight or swung eighths.
  const [feel, setFeel] = useState<SwingFeel>("straight");
  const feelRatio = swingRatio(feel);
  const swingEnabled = feelRatio > 1;

  // Accents/dynamics: controls whether and how beats are
  // emphasized with slightly louder volume.
  const [accentType, setAccentType] = useState<
    'none' | 'first-beat' | 'first-measure'
  >('none');

  // Rhythmic pattern: controls the articulation (arpeggios,
  // strums, syncopation, etc.) that determines when notes
  // fire within each chord's duration. Applied globally to
  // the whole progression.
  const [patternId, setPatternId] = useState(
    getDefaultPatternId()
  );

  // Which instrument plays chords and progressions on this tab.
  // Remembered per browser so a guitarist doesn't have to pick
  // it again every visit.
  const [sound, setSound] = useState<InstrumentId>(loadSound);

  useEffect(() => {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, sound);
    } catch {
      // Storage blocked (private mode); the choice just won't stick.
    }

    // Fetch samples / build the reverb shortly after the choice,
    // so the first press already sounds right.
    const id = window.setTimeout(() => preloadInstrument(sound), 300);

    return () => window.clearTimeout(id);
  }, [sound]);

  const handleSoundChange = (value: string) => {
    if (isInstrumentId(value)) {
      stopLoop();
      setSound(value);
    }
  };

  // Handle for the builder's currently-looping playback, if
  // any. Non-null exactly while the loop button shows "Stop".
  const [loopHandle, setLoopHandle] =
    useState<ProgressionLoopHandle | null>(null);

  // Mirrors loopHandle for the unmount-cleanup effect below,
  // which needs the latest handle but must only register its
  // cleanup once (an empty-deps effect only closes over the
  // state from its first render otherwise).
  const loopHandleRef = useRef<ProgressionLoopHandle | null>(
    null
  );
  loopHandleRef.current = loopHandle;

  const [highlightedDegree, setHighlightedDegree] =
    useState<number | null>(null);

  const builderPanelRef = useRef<HTMLElement>(null);

  // The inline chord builder inside the Progression Builder:
  // null while closed.
  const [builderTarget, setBuilderTarget] =
    useState<BuilderTarget | null>(null);
  const chordBuilderRef = useRef<HTMLDivElement>(null);

  // The "Try a substitution" sheet: the slot it is open on,
  // or null while closed. Only one of it and the chord
  // builder is open at a time.
  const [subIndex, setSubIndex] = useState<number | null>(null);
  const [subOpenCount, setSubOpenCount] = useState(0);
  const subPanelRef = useRef<HTMLDivElement>(null);

  // The "Why this chord?" sheet: the slot it explains, or
  // null while closed. Like the substitution sheet, only one
  // slot sheet is open at a time.
  const [whyIndex, setWhyIndex] = useState<number | null>(null);
  const [whyOpenCount, setWhyOpenCount] = useState(0);
  const whyPanelRef = useRef<HTMLDivElement>(null);

  // Every slot panel behaves the same way: it scrolls in and
  // takes focus when it opens, Escape closes it, and closing
  // hands focus back to the button that opened it.
  usePanel(whyPanelRef, whyIndex === null ? null : whyOpenCount, () =>
    setWhyIndex(null)
  );

  // The progression just before and just after the last
  // substitution was used, so it can be undone while nothing
  // else has changed the progression since.
  const [subUndo, setSubUndo] = useState<{
    before: ProgressionChord[];
    after: ProgressionChord[];
    label: string;
  } | null>(null);

  usePanel(subPanelRef, subIndex === null ? null : subOpenCount, () =>
    setSubIndex(null)
  );

  // On phones each slot is just its chord name; tapping it
  // opens a sheet of labelled actions instead of a row of
  // small icon buttons. actionsIndex is the slot it is open on.
  const compactSlots = useMediaQuery("(max-width: 700px)");
  const [actionsIndex, setActionsIndex] = useState<number | null>(null);
  const actionsPanelRef = useRef<HTMLDivElement>(null);
  usePanel(actionsPanelRef, actionsIndex, () => setActionsIndex(null), {
    scroll: false,
  });

  // The sheet is modal: it renders outside the app root, and
  // the app behind it is inert while it is open, so Tab and
  // screen readers stay inside the sheet.
  const sheetOpen = compactSlots && actionsIndex !== null;
  useEffect(() => {
    const root = document.getElementById("root");
    if (!sheetOpen || !root) {
      return;
    }
    root.inert = true;

    // Tab from the sheet's last control wraps to its first,
    // and Shift+Tab from the first (or its heading) to the last.
    const trapFocus = (event: KeyboardEvent) => {
      const sheet = actionsPanelRef.current;
      if (event.key !== "Tab" || !sheet) return;
      const controls = Array.from(
        sheet.querySelectorAll<HTMLElement>("button:not(:disabled)")
      );
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inControls = active !== null && controls.includes(active);
      if (event.shiftKey && (active === first || !inControls)) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !sheet.contains(active))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trapFocus);

    return () => {
      root.inert = false;
      document.removeEventListener("keydown", trapFocus);
    };
  }, [sheetOpen]);

  // Bring the builder into view whenever it opens on a new
  // chord (it sits below the slots, which can be long).
  usePanel(chordBuilderRef, builderTarget?.id ?? null, () =>
    setBuilderTarget(null)
  );

  // The progression the user is composing: a plain list of
  // frozen chord snapshots (root note + chord-type index).
  // Each entry is fully independent of the key/scale/chord
  // type controls above — adding a chord here "locks it in"
  // so later changing the key, scale, or chord-type dropdown
  // never rewrites a chord the user already placed here.
  const [builderChords, setBuilderChords] = useState<
    ProgressionChord[]
  >(() =>
    decodeProgression(routeParams("progressions").p).filter(
      (chord) =>
        chord.type === "rest" ||
        chord.build !== undefined ||
        (chord.chordTypeIndex !== undefined &&
          chord.chordTypeIndex < chordTypes.length)
    )
  );

  useEffect(() => {
    setRouteParams("progressions", {
      scale: scaleType === "minor" ? "minor" : undefined,
      ts:
        timeSignatureId === defaultTimeSignatureId
          ? undefined
          : timeSignatureId,
      p: encodeProgression(builderChords) || undefined,
    });
  }, [scaleType, timeSignatureId, builderChords]);

  const [progressionName, setProgressionName] =
    useState("");

  const [savedProgressions, setSavedProgressions] =
    useState<SavedProgression[]>([]);

  useEffect(() => {
    setSavedProgressions(loadSavedProgressions());
  }, []);

  // Stop any looping playback if this tab is unmounted (e.g.
  // the user switches to Explore or Chord Lab) — otherwise the
  // loop would keep firing silently in the background forever.
  // Reads loopHandleRef (always current) rather than
  // loopHandle directly, since this effect's cleanup is only
  // registered once and would otherwise close over whatever
  // loopHandle was at mount time (null).
  useEffect(() => {
    return () => {
      loopHandleRef.current?.stop();
    };
  }, []);

  const notes = getNotesByPreference(
    accidentalPreference
  );

  const selectedChordType =
    chordTypeIndex === -1
      ? undefined
      : chordTypes[chordTypeIndex];

  const scaleChords = useMemo(
    () =>
      buildScaleChords(
        rootNote,
        scaleType,
        accidentalPreference,
        selectedChordType
      ),
    [
      rootNote,
      scaleType,
      accidentalPreference,
      selectedChordType,
    ]
  );

  const displayKeyRoot = getDisplayKeyRoot(
    rootNote,
    accidentalPreference
  );

  const chordByDegree = (degree: number): ScaleChord =>
    scaleChords[degree - 1];

  // Classifies a frozen builder/saved-progression chord
  // against the currently-displayed key/scale, for the
  // "borrowed"/"chromatic" badge. Rests always classify as
  // diatonic (they have no harmonic content).
  const relationFor = (
    chord: ProgressionChord
  ): ChordKeyRelation => {
    if (chord.type === 'rest') {
      return 'diatonic';
    }

    return classifyChordInKey(
      chord.rootNote!,
      chord.build ? buildChord(chord.build) : chord.chordTypeIndex!,
      rootNote,
      scaleType
    );
  };

  // Resolves a frozen builder/saved-progression chord
  // snapshot to its current display label + notes under the
  // live sharps/flats preference. Only valid for chords, not
  // rests (which have no harmonic content).
  const resolveSnapshot = (chord: ProgressionChord) => {
    if (chord.type === 'rest') {
      return {
        chordLabel: '(rest)',
        rawNotes: [],
      };
    }

    return resolveChordSnapshot(
      chord.rootNote!,
      chord.build ? buildChord(chord.build) : chord.chordTypeIndex!,
      accidentalPreference
    );
  };

  const followUps = highlightedDegree
    ? progressionMap[scaleType][highlightedDegree] ?? []
    : [];

  // Always stop any active builder loop before anything else
  // plays — otherwise a looping builder sequence would keep
  // firing underneath (and eventually clashing with) a
  // one-shot template/chord preview.
  const stopLoop = () => {
    setLoopHandle((current) => {
      current?.stop();
      return null;
    });
  };

  // Play-along band: loops the builder's chords with a
  // walking bass, comping and drums for soloing practice.
  const band = useBackingBand();

  // Hidden behind another section: stop the loop and the band
  // so nothing keeps playing out of sight.
  const stopBand = band.stop;
  useEffect(() => {
    if (!active) {
      loopHandleRef.current?.stop();
      // Clearing the handle is the point: the section is
      // hidden and its Loop button must read as stopped.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoopHandle(null);
      stopBand();
    }
  }, [active, stopBand]);

  const bandChords: BandChordInfo[] = builderChords.map((chord) => {
    const shape =
      chord.type === "chord" && chord.rootNote
        ? chord.build
          ? buildChord(chord.build)
          : chordTypes[chord.chordTypeIndex ?? -1]
        : undefined;

    if (!shape || !chord.rootNote) {
      return {
        label: "(rest)",
        root: null,
        rootPc: null,
        pcs: [],
        intervals: [],
        beats: chord.beats,
      };
    }

    const rootPc = getPitchClass(chord.rootNote);

    return {
      label: resolveSnapshot(chord).chordLabel,
      root: convertRootNote(chord.rootNote, accidentalPreference),
      rootPc,
      pcs: shape.intervals.map((interval) => (rootPc + interval) % 12),
      intervals: shape.intervals,
      beats: chord.beats,
    };
  });

  const handlePlayChord = (chord: ScaleChord) => {
    stopLoop();
    playChordOn(chord.rawNotes, sound);
  };

  // Resolves a list of frozen chord snapshots to the
  // TimedChord[] shape playTimedProgression()/
  // playTimedProgressionLoop() expect, preserving each
  // chord's own beat count and including accent markers.
  const toTimedChords = (
    chords: ProgressionChord[]
  ): TimedChord[] => {
    let beatInMeasure = 0;
    const beatsPerMeasure = timeSignature.beatsPerBar;

    return chords.map((chord) => {
      const isFirstBeat =
        beatInMeasure === 0 && chord.type === 'chord';
      const shouldAccent =
        (accentType === 'first-beat' && isFirstBeat) ||
        (accentType === 'first-measure' && beatInMeasure === 0);

      beatInMeasure = (beatInMeasure + chord.beats) % beatsPerMeasure;

      return {
        notes:
          chord.type === 'chord'
            ? resolveSnapshot(chord).rawNotes
            : [],
        beats: chord.beats,
        isRest: chord.type === 'rest',
        isAccented: shouldAccent,
      };
    });
  };

  const handlePlaySnapshotList = (
    chords: ProgressionChord[]
  ) => {
    stopLoop();
    band.stop();
    const pattern = getPattern(patternId);
    const style = getStyle(getDefaultStyleId());
    playTimedProgression(toTimedChords(chords), secondsPerBeat, {
      swingEnabled,
      swingRatio: feelRatio,
      accentBoost: accentType === 'none' ? 0 : 5,
      pattern,
      instrument: sound,
      bassLayer: style?.bassLayer,
    });
  };

  // Toggles looped playback of the builder's current chord
  // sequence. Starting a new loop (or any other playback)
  // always stops a previous one first via stopLoop() above.
  const handleToggleBuilderLoop = () => {
    if (loopHandle) {
      stopLoop();
      return;
    }

    band.stop();
    const pattern = getPattern(patternId);
    const style = getStyle(getDefaultStyleId());

    setLoopHandle(
      playTimedProgressionLoop(
        toTimedChords(builderChords),
        secondsPerBeat,
        {
          swingEnabled,
          swingRatio: feelRatio,
          accentBoost: accentType === 'none' ? 0 : 5,
          pattern,
          instrument: sound,
          bassLayer: style?.bassLayer,
        }
      )
    );
  };

  // Replaces the builder with a freshly randomized
  // progression, walking the harmony graph for the scale
  // currently shown — a quick source of inspiration, or just
  // something fun to mash the button on.
  const handleSurpriseMe = () => {
    stopLoop();
    closeSlotEditor();

    const degrees = generateRandomProgression(scaleType, 4);

    setBuilderChords(
      degrees.map((degree) => {
        const chord = chordByDegree(degree);
        return {
          type: 'chord' as const,
          rootNote: chord.rawRootNote,
          chordTypeIndex: chord.chordTypeIndex,
          beats: DEFAULT_CHORD_BEATS,
        };
      })
    );
  };

  const handleDegreeClick = (chord: ScaleChord) => {
    setHighlightedDegree((current) =>
      current === chord.degree ? null : chord.degree
    );
    handlePlayChord(chord);
  };

  // Adds a frozen snapshot of the clicked diatonic chord to
  // the builder — its own root note + the chord-type index it
  // is currently voiced with. From this point on it no longer
  // cares what the key/scale/chord-type controls do.
  const handleAddToBuilder = (chord: ScaleChord) => {
    stopLoop();

    setBuilderChords((current) => [
      ...current,
      {
        type: 'chord' as const,
        rootNote: chord.rawRootNote,
        chordTypeIndex: chord.chordTypeIndex,
        beats: DEFAULT_CHORD_BEATS,
      },
    ]);
  };

  // Changes how many beats a single builder chord holds for,
  // clamped to the selectable beatOptions range.
  const handleSetChordBeats = (
    index: number,
    beats: number
  ) => {
    stopLoop();

    const clamped = Math.min(
      Math.max(beats, minBeats),
      maxBeats
    );

    setBuilderChords((current) =>
      current.map((chord, i) =>
        i === index ? { ...chord, beats: clamped } : chord
      )
    );
  };

  // Steps a chord's length to the next shorter (-1) or
  // longer (+1) beat option.
  const stepChordBeats = (index: number, direction: -1 | 1) => {
    const current = beatOptions.indexOf(builderChords[index].beats);
    const next = Math.min(
      Math.max(current + direction, 0),
      beatOptions.length - 1
    );
    handleSetChordBeats(index, beatOptions[next]);
  };

  // Toggles between chord and rest at a given index.
  const handleToggleRest = (index: number) => {
    stopLoop();
    closeSlotEditor();

    setBuilderChords((current) =>
      current.map((chord, i) => {
        if (i !== index) return chord;

        if (chord.type === 'rest') {
          // Convert rest back to a default chord
          return {
            type: 'chord' as const,
            rootNote: 'C',
            chordTypeIndex: 0,
            beats: chord.beats,
          };
        } else {
          // Convert chord to rest (drop root/chordType)
          return {
            type: 'rest' as const,
            beats: chord.beats,
          };
        }
      })
    );
  };

  const handleRemoveFromBuilder = (index: number) => {
    stopLoop();
    closeSlotEditor();

    setBuilderChords((current) =>
      current.filter((_, i) => i !== index)
    );
  };

  const handleMoveBuilderChord = (
    index: number,
    direction: -1 | 1
  ) => {
    stopLoop();
    closeSlotEditor();

    setBuilderChords((current) => {
      const target = index + direction;

      if (target < 0 || target >= current.length) {
        return current;
      }

      const next = [...current];
      [next[index], next[target]] = [
        next[target],
        next[index],
      ];
      return next;
    });
  };

  const handleClearBuilder = () => {
    stopLoop();
    closeSlotEditor();
    setBuilderChords([]);
  };

  // Opens the chord builder for a new chord. Starts from the
  // chord tapped in the row above, if any, so "tap a chord,
  // then tweak it" works; otherwise from the key's root.
  const handleOpenNewChord = () => {
    setSubIndex(null);
    setWhyIndex(null);
    const highlighted = highlightedDegree
      ? chordByDegree(highlightedDegree)
      : null;

    setBuilderTarget((current) => ({
      id: (current?.id ?? 0) + 1,
      index: null,
      rootNote: highlighted?.rawRootNote ?? rootNote,
      spec: highlighted
        ? specForIntervals(
            chordTypes[highlighted.chordTypeIndex].intervals
          )
        : DEFAULT_CHORD_SPEC,
    }));
  };

  // Opens the chord builder on a slot already in the
  // progression (a rest opens as a plain major chord).
  const handleEditSlot = (index: number) => {
    setSubIndex(null);
    setWhyIndex(null);
    const chord = builderChords[index];

    setBuilderTarget((current) => ({
      id: (current?.id ?? 0) + 1,
      index,
      rootNote:
        chord.type === "chord" && chord.rootNote
          ? chord.rootNote
          : rootNote,
      spec:
        chord.type === "chord"
          ? specForChord(chord)
          : DEFAULT_CHORD_SPEC,
    }));
  };

  // Adds the built chord, or replaces the slot being edited
  // (keeping its beat count).
  const handleSubmitBuiltChord = (
    chordRoot: string,
    spec: ChordSpec
  ) => {
    stopLoop();

    const index = builderTarget?.index ?? null;
    const entry: ProgressionChord = {
      type: "chord",
      rootNote: chordRoot,
      chordTypeIndex: catalogIndexFor(buildChord(spec).intervals),
      build: spec,
      beats: DEFAULT_CHORD_BEATS,
    };

    setBuilderChords((current) =>
      index === null
        ? [...current, entry]
        : current.map((chord, i) =>
            i === index ? { ...entry, beats: chord.beats } : chord
          )
    );
    setBuilderTarget(null);
  };

  // Slot indexes go stale when slots move, vanish or get
  // replaced, so an open slot editor closes then. A builder
  // making a new chord stays open.
  function closeSlotEditor() {
    setBuilderTarget((current) =>
      current?.index === null ? current : null
    );
    setSubIndex(null);
    setWhyIndex(null);
    setActionsIndex(null);
  }

  // Runs one of the sheet's actions that opens a panel. Focus
  // goes back to the slot first, so closing that panel later
  // returns to the slot rather than to the vanished sheet.
  const runFromSheet = (index: number, action: () => void) => {
    // Lift the inert page now so the slot can take focus.
    const root = document.getElementById("root");
    if (root) root.inert = false;
    document
      .querySelector<HTMLElement>(`[data-slot-trigger="${index}"]`)
      ?.focus({ preventScroll: true });
    setActionsIndex(null);
    action();
  };

  // Opens (or closes, when tapped again) the substitution
  // ideas for one slot.
  const handleToggleSubstitutions = (index: number) => {
    if (subIndex === index) {
      setSubIndex(null);
      return;
    }

    setBuilderTarget(null);
    setWhyIndex(null);
    setSubIndex(index);
    setSubOpenCount((count) => count + 1);
  };

  // Opens (or closes) "Why this chord?" for one slot.
  const handleToggleWhy = (index: number) => {
    if (whyIndex === index) {
      setWhyIndex(null);
      return;
    }

    setBuilderTarget(null);
    setSubIndex(null);
    setWhyIndex(index);
    setWhyOpenCount((count) => count + 1);
  };

  // A progression chord as the explainer reads it.
  const functionChordOf = (chord: ProgressionChord) => ({
    root: getPitchClass(chord.rootNote ?? "C"),
    intervals: chord.build
      ? buildChord(chord.build).intervals
      : chordTypes[chord.chordTypeIndex ?? 0]?.intervals ?? [0, 4, 7],
    label: resolveSnapshot(chord).chordLabel,
  });

  // The next chord after a slot, skipping rests; past the
  // end it wraps to the first chord, as the loop does.
  const nextChordAfter = (index: number) => {
    for (let step = 1; step < builderChords.length; step++) {
      const position = index + step;
      const candidate = builderChords[position % builderChords.length];

      if (candidate.type === "chord") {
        return { chord: candidate, wraps: position >= builderChords.length };
      }
    }

    return null;
  };

  const substitutionContext = {
    label: (chord: ProgressionChord) => resolveSnapshot(chord).chordLabel,
    noteName: (pitchClass: number) =>
      formatNoteForDisplay(notes[((pitchClass % 12) + 12) % 12]),
  };

  const substitutionCards =
    subIndex === null
      ? []
      : suggestSubstitutions(
          builderChords,
          subIndex,
          substitutionContext
        ).map((substitution) => {
          const resolved = resolveSnapshot(substitution.featured);
          return {
            substitution,
            label: resolved.chordLabel,
            notes: resolved.rawNotes.map(formatNoteForDisplay),
          };
        });

  // The chord before and after a slot, so a substitution is
  // heard in context. The last slot is followed by the first
  // one, since that is what it leads into when looping.
  const neighboursOf = (index: number) => {
    const before = builderChords[index - 1];
    const after =
      builderChords.length > 1
        ? builderChords[(index + 1) % builderChords.length]
        : undefined;
    return {
      before: before?.type === "chord" ? [before] : [],
      after: after?.type === "chord" ? [after] : [],
    };
  };

  const handleHearOriginal = () => {
    if (subIndex === null) return;
    const { before, after } = neighboursOf(subIndex);
    handlePlaySnapshotList([
      ...before,
      builderChords[subIndex],
      ...after,
    ]);
  };

  const handleHearSubstitution = (substitution: Substitution) => {
    if (subIndex === null) return;
    const { before, after } = neighboursOf(subIndex);
    handlePlaySnapshotList([
      ...before,
      ...substitution.replacement,
      ...after,
    ]);
  };

  const handleApplySubstitution = (substitution: Substitution) => {
    if (subIndex === null) return;
    stopLoop();
    const next = applySubstitution(builderChords, subIndex, substitution);
    setSubUndo({
      before: builderChords,
      after: next,
      label: resolveSnapshot(substitution.featured).chordLabel,
    });
    setBuilderChords(next);
  };

  const handleUndoSubstitution = () => {
    if (!subUndo) return;
    stopLoop();
    setBuilderChords(subUndo.before);
    setSubUndo(null);
  };

  const handleSaveBuilder = () => {
    const name = progressionName.trim();

    if (!name || builderChords.length === 0) {
      return;
    }

    const next = saveProgression({
      name,
      chords: builderChords,
      timeSignatureId,
      swingEnabled,
      swingFeel: feel,
      accentType,
      patternId,
      styleId: getDefaultStyleId(),
    });

    setSavedProgressions(next);
    setProgressionName("");
  };

  const handleDeleteSaved = (id: string) => {
    setSavedProgressions(deleteProgression(id));
  };

  // Loads a search result into the builder and switches the
  // key/scale controls to match, so the diatonic row and the
  // Borrowed/Chromatic badges line up with what was found.
  const loadIntoBuilder = (
    chords: ProgressionChord[],
    keyPitchClass: number,
    nextScaleType: ScaleType
  ) => {
    stopLoop();
    closeSlotEditor();
    setBuilderChords(chords);
    onRootChange(
      convertRootNote(
        keyRootName(keyPitchClass),
        accidentalPreference
      )
    );
    setScaleType(nextScaleType);
    setHighlightedDegree(null);
    builderPanelRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const handleLoadSaved = (saved: SavedProgression) => {
    stopLoop();
    closeSlotEditor();
    setBuilderChords(saved.chords);
    setTimeSignatureId(saved.timeSignatureId);
    setFeel(
      saved.swingFeel ?? (saved.swingEnabled ? "medium" : "straight")
    );
    setAccentType(saved.accentType);
    setPatternId(saved.patternId);
  };

  return (
    <section className="panel progressions-panel">
      <div className="progressions-header">
        <p className="eyebrow">HARMONY MAP · SKETCHPAD</p>
        <h1>Chord Progressions</h1>
        <p className="subtitle-left">
          Start from a song, a mood or a jazz standard, or
          pick a key below and tap <strong>+ Add</strong> on
          its chords. Your progression grows underneath, and
          you can play, loop and save it from the same place.
        </p>
      </div>

      {/* START FROM: a song, a mood or a jazz standard.
          Loading one fills the builder below and scrolls to
          it. See progressions/FindProgression. */}
      <FindProgression
        rootNote={rootNote}
        scaleType={scaleType}
        accidentalPreference={accidentalPreference}
        beatsPerBar={timeSignature.beatsPerBar}
        resolveSnapshot={resolveSnapshot}
        onPlay={handlePlaySnapshotList}
        onLoad={loadIntoBuilder}
      />

      {/* KEY + SCALE + CHORD TYPE + SPELLING PICKER */}
      <div className="prog-controls">
        
        <fieldset className="control-group harmony-group">
          <legend>
            {/* On mobile this becomes a real tap target that
                collapses/expands the fieldset content below,
                to cut down on scrolling through both groups
                stacked vertically. On desktop/tablet
                .control-group-toggle is styled to look like
                a plain static legend (no pointer cursor,
                chevron hidden) and clicking it is a harmless
                no-op since .is-collapsed only has a visual
                effect under the mobile breakpoint — see
                App.css. */}
            <button
              type="button"
              className="control-group-toggle"
              aria-expanded={isHarmonyGroupOpen}
              aria-controls="harmony-group-content"
              onClick={() =>
                setIsHarmonyGroupOpen((current) => !current)
              }
            >
              Harmony Selection
              <span className="control-group-chevron" aria-hidden="true">
                {isHarmonyGroupOpen ? "▾" : "▸"}
              </span>
            </button>
          </legend>

          <div
            id="harmony-group-content"
            className={
              isHarmonyGroupOpen
                ? "control-group-content"
                : "control-group-content is-collapsed"
            }
          >
          <div className="selector-group root-group">
            <span
              className="selector-label"
              id="prog-root-label"
            >
              Key
            </span>

            <div
              className="root-pills"
              role="group"
              aria-labelledby="prog-root-label"
            >
              {notes.map((note) => (
                <button
                  key={note}
                  type="button"
                  className={
                    rootNote === note
                      ? "root-pill active"
                      : "root-pill"
                  }
                  onClick={() => onRootChange(note)}
                >
                  {formatNoteForDisplay(note)}
                </button>
              ))}
            </div>
          </div>

          <div className="selector-group">
            <span
              className="selector-label"
              id="prog-scale-label"
            >
              Scale
            </span>

            <div
              className="segmented"
              role="group"
              aria-labelledby="prog-scale-label"
            >
              <button
                type="button"
                className={
                  scaleType === "major"
                    ? "seg active"
                    : "seg"
                }
                onClick={() => {
                  setScaleType("major");
                  setHighlightedDegree(null);
                }}
              >
                Major
              </button>

              <button
                type="button"
                className={
                  scaleType === "minor"
                    ? "seg active"
                    : "seg"
                }
                onClick={() => {
                  setScaleType("minor");
                  setHighlightedDegree(null);
                }}
              >
                Minor
              </button>
            </div>
          </div>

          <div className="selector-group">
            <label
              className="selector-label"
              htmlFor="prog-chord-type"
            >
              Chords shown
            </label>

            <select
              id="prog-chord-type"
              value={chordTypeIndex}
              onChange={(event) =>
                setChordTypeIndex(
                  Number(event.target.value)
                )
              }
            >
              <option value={-1}>
                Natural triad (default)
              </option>

              {basicChordCategories.map((category) => {
                const categoryChords = chordTypes
                  .map((chord, index) => ({
                    chord,
                    index,
                  }))
                  .filter(
                    ({ chord }) =>
                      chord.category === category
                  );

                return (
                  <optgroup
                    key={category}
                    label={category}
                  >
                    {categoryChords.map(
                      ({ chord, index }) => (
                        <option
                          key={chord.name}
                          value={index}
                        >
                          {chord.name}
                        </option>
                      )
                    )}
                  </optgroup>
                );
              })}

              {showAdvancedChordTypes &&
                advancedChordCategories.map((category) => {
                  const categoryChords = chordTypes
                    .map((chord, index) => ({
                      chord,
                      index,
                    }))
                    .filter(
                      ({ chord }) =>
                        chord.category === category
                    );

                  return (
                    <optgroup
                      key={category}
                      label={category}
                    >
                      {categoryChords.map(
                        ({ chord, index }) => (
                          <option
                            key={chord.name}
                            value={index}
                          >
                            {chord.name}
                          </option>
                        )
                      )}
                    </optgroup>
                  );
                })}
            </select>

            <button
              type="button"
              className="advanced-toggle"
              onClick={() =>
                setShowAdvancedChordTypes((current) => {
                  const next = !current;

                  if (
                    !next &&
                    chordTypeIndex !== -1 &&
                    advancedChordCategories.includes(
                      chordTypes[chordTypeIndex].category
                    )
                  ) {
                    setChordTypeIndex(-1);
                  }

                  return next;
                })
              }
            >
              {showAdvancedChordTypes
                ? "− Hide advanced chord types"
                : "+ Show advanced chord types"}
            </button>
          </div>

          <div className="selector-group">
            <span
              className="selector-label"
              id="prog-notation-label"
            >
              Spelling
            </span>

            <div
              className="segmented"
              role="group"
              aria-labelledby="prog-notation-label"
            >
              <button
                type="button"
                className={
                  accidentalPreference === "sharps"
                    ? "seg active"
                    : "seg"
                }
                onClick={() =>
                  onAccidentalPreferenceChange("sharps")
                }
              >
                ♯ Sharps
              </button>

              <button
                type="button"
                className={
                  accidentalPreference === "flats"
                    ? "seg active"
                    : "seg"
                }
                onClick={() =>
                  onAccidentalPreferenceChange("flats")
                }
              >
                ♭ Flats
              </button>
            </div>
          </div>
          </div>
        </fieldset>


      </div>

      <h2 className="step-label">
        <span className="step-number" aria-hidden="true">1</span>
        Chords in this key
      </h2>

      <p className="prog-key-label">
        Key of <strong>{displayKeyRoot} {scaleType}</strong>
        {selectedChordType && (
          <>
            {" "}· voiced as <strong>{selectedChordType.name}</strong>
          </>
        )}
      </p>

      {/* GLOSSARY DISCLOSURE */}
      <button
        type="button"
        className="glossary-toggle"
        onClick={() => setShowGlossary((current) => !current)}
        aria-expanded={showGlossary}
      >
        {showGlossary
          ? "− Hide term explanations"
          : "What do these terms mean?"}
      </button>

      {showGlossary && (
        <dl className="glossary-list">
          {progressionsGlossary.map((entry) => (
            <div className="glossary-entry" key={entry.term}>
              <dt>{entry.term}</dt>
              <dd>{entry.explanation}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* DIATONIC CHORD ROW */}
      <div className="degree-row">
        {scaleChords.map((chord) => {
          const isHighlighted =
            highlightedDegree === chord.degree;

          const isSuggested = followUps.includes(
            chord.degree
          );

          const classes = [
            "degree-card",
            functionClass[chord.function],
          ];

          if (isHighlighted) classes.push("active");
          if (isSuggested) classes.push("suggested");

          return (
            <div className="degree-card-wrap" key={chord.degree}>
              <button
                type="button"
                className={classes.join(" ")}
                onClick={() => handleDegreeClick(chord)}
              >
                <span className="degree-roman">
                  {chord.roman}
                </span>

                <span className="degree-chord-name">
                  {chord.chordLabel}
                </span>

                <span className="degree-notes">
                  {chord.notes.join(" · ")}
                </span>

                <span className="degree-function">
                  {/* A soft hyphen lets "Subdominant" break on
                      narrow cards instead of running into the
                      next card's label. */}
                  {chord.function === "Subdominant"
                    ? "Sub\u00addominant"
                    : chord.function}
                </span>
              </button>

              <button
                type="button"
                className="degree-add-btn"
                title={`Add ${chord.chordLabel} to your progression`}
                aria-label={`Add ${chord.chordLabel} to your progression`}
                onClick={() => handleAddToBuilder(chord)}
              >
                + Add
              </button>
            </div>
          );
        })}
      </div>

      {/* "GOES WELL WITH" EXPLANATION */}
      <div className="harmony-hint">
        {highlightedDegree ? (
          <p>
            <strong>
              {chordByDegree(highlightedDegree).chordLabel}{" "}
              ({chordByDegree(highlightedDegree).roman})
            </strong>{" "}
            flows naturally into{" "}
            {followUps.map((degree, index) => (
              <span key={degree}>
                <strong>
                  {chordByDegree(degree).chordLabel} (
                  {chordByDegree(degree).roman})
                </strong>
                {index < followUps.length - 1
                  ? index === followUps.length - 2
                    ? " and "
                    : ", "
                  : ""}
              </span>
            ))}
            . {functionDescriptions[
              chordByDegree(highlightedDegree).function
            ]}
          </p>
        ) : (
          <p>
            Tap a chord to see what it flows into, or
            hit <strong>+ Add</strong> to put it in your
            progression.
          </p>
        )}
      </div>

      {/* FUNCTION LEGEND — colour key only; each function's
          description shows in the hint above once a chord
          is tapped, and in the glossary. */}
      <div className="function-legend">
        {(
          ["Tonic", "Subdominant", "Dominant"] as const
        ).map((fn) => (
          <div
            className={`legend-item ${functionClass[fn]}`}
            key={fn}
          >
            <span className="legend-dot" />
            <span title={functionDescriptions[fn]}>{fn}</span>
          </div>
        ))}
      </div>

      {/* CUSTOM PROGRESSION BUILDER */}
      <section
        className="panel builder-panel"
        ref={builderPanelRef}
      >
        <div className="builder-panel-header">
          <div className="builder-panel-header-top">
            <h2 className="step-label">
              <span className="step-number" aria-hidden="true">2</span>
              Your progression
            </h2>

            {builderChords.length > 0 && (
              <button
                type="button"
                className="surprise-me-btn"
                title="Replace the builder with a random progression"
                onClick={handleSurpriseMe}
              >
                Surprise me
              </button>
            )}
          </div>

          <details className="builder-help">
            <summary>How it works</summary>

            <ul>
              <li>
                Add any chord as many times as you like.
                Each one is locked in, so changing the
                key or chord type later won't alter it.
              </li>
              <li>
                Add <strong>rests</strong> for silence,
                and use Playback settings for the swing feel,
                accents and rhythm patterns.
              </li>
              <li>
                <strong>Build a chord</strong> lets you pick
                any root, quality, extensions and
                alterations. Tap a chord in the progression
                (or its ✎ button) to edit it the same way.
              </li>
              <li>
                Tap <strong>?</strong> on a chord to see
                its job in the key (home, moving away or
                tension) and where it usually goes next.
              </li>
              <li>
                Tap <strong>✦</strong> on a chord for
                substitution ideas (tritone subs, relative
                minor/major swaps and passing diminished
                chords). Hear each one in context, then use
                it if you like it.
              </li>
              <li>
                Reorder, resize or remove chords with the
                buttons on each one.
              </li>
              <li>
                Chords outside the current key are flagged
                as{" "}
                <span className="relation-chip relation-borrowed">
                  Borrowed
                </span>{" "}
                or{" "}
                <span className="relation-chip relation-chromatic">
                  Chromatic
                </span>
                .
              </li>
            </ul>
          </details>
        </div>

        {builderChords.length === 0 ? (
          <div className="builder-empty">
            <p className="hint">
              Empty for now. Tap <strong>+ Add</strong> on a
              chord above, <strong>Build a chord</strong>{" "}
              below, or let us pick one for you.
            </p>
            <button
              type="button"
              className="surprise-me-btn"
              title="Fill the builder with a random progression"
              onClick={handleSurpriseMe}
            >
              Surprise me
            </button>
          </div>
        ) : (
          <>
            <ol
              className={
                compactSlots
                  ? "builder-slot-row is-compact"
                  : "builder-slot-row"
              }
            >
              {(() => {
                // Tracks beats-so-far to know when a bar
                // boundary falls right after a slot, so a
                // divider line can be rendered there.
                let beatsSoFar = 0;

                return builderChords.map((chord, index) => {
                  const resolved = chord.type === 'chord' ? resolveSnapshot(chord) : null;
                  const relation = chord.type === 'chord' ? relationFor(chord) : 'diatonic';

                  beatsSoFar += chord.beats;

                  const isLast =
                    index === builderChords.length - 1;
                  const endsBar =
                    !isLast &&
                    beatsSoFar %
                      timeSignature.beatsPerBar ===
                      0;

                  const isRest = chord.type === 'rest';
                  const isEditing = builderTarget?.index === index;
                  const isSubbing = subIndex === index;
                  const isExplaining = whyIndex === index;

                  const slotClasses = ["builder-slot"];
                  if (isRest) slotClasses.push("rest-slot");
                  if (endsBar) slotClasses.push("bar-end");
                  if (isEditing || isSubbing || isExplaining || actionsIndex === index) slotClasses.push("editing");
                  if (compactSlots) slotClasses.push("is-compact");
                  if (band.isPlaying && band.activeIndex === index) {
                    slotClasses.push("is-playing");
                  }

                  return (
                    <li
                      className={slotClasses.join(" ")}
                      key={`${chord.type}-${index}`}
                    >
                      <span className="builder-slot-index">
                        {index + 1}
                      </span>

                      {compactSlots ? (
                        <>
                          <button
                            type="button"
                            className={
                              isRest
                                ? "builder-slot-chord rest"
                                : "builder-slot-chord"
                            }
                            data-slot-trigger={index}
                            aria-haspopup="dialog"
                            aria-expanded={actionsIndex === index}
                            aria-label={`Chord ${index + 1}, ${
                              isRest ? "rest" : resolved!.chordLabel
                            }, ${chord.beats} ${
                              chord.beats === 1 ? "beat" : "beats"
                            }: options`}
                            onClick={() =>
                              setActionsIndex(
                                actionsIndex === index ? null : index
                              )
                            }
                          >
                            {isRest ? "(rest)" : resolved!.chordLabel}
                          </button>
                          <span className="slot-compact-meta" aria-hidden="true">
                            {chord.beats} {chord.beats === 1 ? "beat" : "beats"}
                            {!isRest && relation !== "diatonic" && (
                              <> · {relationLabel[relation]}</>
                            )}
                          </span>
                        </>
                      ) : (
                      <>
                      {isRest ? (
                        <span className="builder-slot-chord rest">
                          (rest)
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="builder-slot-chord"
                            title="Edit this chord"
                            aria-label={`Edit chord ${index + 1}, ${resolved!.chordLabel}`}
                            onClick={() => handleEditSlot(index)}
                          >
                            {resolved!.chordLabel}
                          </button>

                          {relation !== "diatonic" && (
                            <span
                              className={`relation-chip ${relationClass[relation]}`}
                              title={`This chord doesn't match the ${displayKeyRoot} ${scaleType} key currently shown.`}
                            >
                              {relationLabel[relation]}
                            </span>
                          )}
                        </>
                      )}

                      <div className="beats-stepper">
                        <button
                          type="button"
                          className="slot-btn"
                          aria-label={`Fewer beats for chord ${index + 1}`}
                          disabled={chord.beats <= minBeats}
                          onClick={() =>
                            handleSetChordBeats(
                              index,
                              beatOptions[
                                Math.max(
                                  beatOptions.indexOf(
                                    chord.beats
                                  ) - 1,
                                  0
                                )
                              ]
                            )
                          }
                        >
                          −
                        </button>

                        <span className="beats-value">
                          {chord.beats}{" "}
                          {chord.beats === 1
                            ? "beat"
                            : "beats"}
                        </span>

                        <button
                          type="button"
                          className="slot-btn"
                          aria-label={`More beats for chord ${index + 1}`}
                          disabled={chord.beats >= maxBeats}
                          onClick={() =>
                            handleSetChordBeats(
                              index,
                              beatOptions[
                                Math.min(
                                  beatOptions.indexOf(
                                    chord.beats
                                  ) + 1,
                                  beatOptions.length - 1
                                )
                              ]
                            )
                          }
                        >
                          +
                        </button>
                      </div>

                      <div className="builder-slot-actions">
                        {!isRest && (
                          <button
                            type="button"
                            className={isExplaining ? "slot-btn why-btn active" : "slot-btn why-btn"}
                            title="Why this chord?"
                            aria-label={`Why chord ${index + 1}?`}
                            aria-pressed={isExplaining}
                            onClick={() => handleToggleWhy(index)}
                          >
                            ?
                          </button>
                        )}

                        {!isRest && (
                          <button
                            type="button"
                            className={isSubbing ? "slot-btn sub-btn active" : "slot-btn sub-btn"}
                            title="Try a substitution"
                            aria-label={`Substitution ideas for chord ${index + 1}`}
                            aria-pressed={isSubbing}
                            onClick={() => handleToggleSubstitutions(index)}
                          >
                            ✦
                          </button>
                        )}

                        <button
                          type="button"
                          className={isEditing ? "slot-btn active" : "slot-btn"}
                          title="Edit in the chord builder"
                          aria-label={`Edit chord ${index + 1}`}
                          aria-pressed={isEditing}
                          onClick={() => handleEditSlot(index)}
                        >
                          ✎
                        </button>

                        <button
                          type="button"
                          className="slot-btn"
                          title={
                            isRest
                              ? "Convert to chord"
                              : "Convert to rest"
                          }
                          aria-label={
                            isRest
                              ? `Turn rest ${index + 1} back into a chord`
                              : `Turn chord ${index + 1} into a rest`
                          }
                          onClick={() =>
                            handleToggleRest(index)
                          }
                        >
                          {isRest ? "𝄽" : "𝄽"}
                        </button>

                        <button
                          type="button"
                          className="slot-btn"
                          aria-label={`Move chord ${index + 1} left`}
                          disabled={index === 0}
                          onClick={() =>
                            handleMoveBuilderChord(
                              index,
                              -1
                            )
                          }
                        >
                          ←
                        </button>

                        <button
                          type="button"
                          className="slot-btn"
                          aria-label={`Move chord ${index + 1} right`}
                          disabled={isLast}
                          onClick={() =>
                            handleMoveBuilderChord(
                              index,
                              1
                            )
                          }
                        >
                          →
                        </button>

                        <button
                          type="button"
                          className="slot-btn slot-remove"
                          aria-label={`Remove chord ${index + 1}`}
                          onClick={() =>
                            handleRemoveFromBuilder(index)
                          }
                        >
                          ×
                        </button>
                      </div>
                      </>
                      )}
                    </li>
                  );
                });
              })()}
            </ol>

            {compactSlots &&
              actionsIndex !== null &&
              actionsIndex < builderChords.length &&
              (() => {
                const index = actionsIndex;
                const chord = builderChords[index];
                const isRest = chord.type === "rest";
                const label = isRest
                  ? "Rest"
                  : resolveSnapshot(chord).chordLabel;
                const isLast = index === builderChords.length - 1;

                return createPortal(
                  <>
                    <div
                      className="slot-sheet-backdrop"
                      aria-hidden="true"
                      onClick={() => setActionsIndex(null)}
                    />
                    <div
                      ref={actionsPanelRef}
                      className="slot-sheet"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="slot-sheet-title"
                    >
                      <h3 id="slot-sheet-title" className="slot-sheet-title">
                        <span className="slot-sheet-number">
                          Chord {index + 1}
                        </span>{" "}
                        {label}
                      </h3>

                      <div
                        className="slot-sheet-beats"
                        role="group"
                        aria-label="Length"
                      >
                        <button
                          type="button"
                          className="slot-sheet-step"
                          aria-label="Fewer beats"
                          disabled={chord.beats <= minBeats}
                          onClick={() => stepChordBeats(index, -1)}
                        >
                          −
                        </button>
                        <span className="slot-sheet-beats-value" aria-live="polite">
                          {chord.beats} {chord.beats === 1 ? "beat" : "beats"}
                        </span>
                        <button
                          type="button"
                          className="slot-sheet-step"
                          aria-label="More beats"
                          disabled={chord.beats >= maxBeats}
                          onClick={() => stepChordBeats(index, 1)}
                        >
                          +
                        </button>
                      </div>

                      <div className="slot-sheet-actions">
                        {!isRest && (
                          <button
                            type="button"
                            className="slot-sheet-action"
                            onClick={() =>
                              runFromSheet(index, () => handleToggleWhy(index))
                            }
                          >
                            Why this chord?
                          </button>
                        )}
                        {!isRest && (
                          <button
                            type="button"
                            className="slot-sheet-action"
                            onClick={() =>
                              runFromSheet(index, () =>
                                handleToggleSubstitutions(index)
                              )
                            }
                          >
                            Try a substitution
                          </button>
                        )}
                        <button
                          type="button"
                          className="slot-sheet-action"
                          onClick={() =>
                            runFromSheet(index, () => handleEditSlot(index))
                          }
                        >
                          {isRest ? "Pick a chord" : "Edit chord"}
                        </button>
                        <button
                          type="button"
                          className="slot-sheet-action"
                          onClick={() => {
                            handleToggleRest(index);
                            setActionsIndex(index);
                          }}
                        >
                          {isRest ? "Turn back into a chord" : "Make it a rest"}
                        </button>
                        <button
                          type="button"
                          className="slot-sheet-action"
                          disabled={index === 0}
                          onClick={() => {
                            handleMoveBuilderChord(index, -1);
                            setActionsIndex(index - 1);
                          }}
                        >
                          Move earlier
                        </button>
                        <button
                          type="button"
                          className="slot-sheet-action"
                          disabled={isLast}
                          onClick={() => {
                            handleMoveBuilderChord(index, 1);
                            setActionsIndex(index + 1);
                          }}
                        >
                          Move later
                        </button>
                        <button
                          type="button"
                          className="slot-sheet-action slot-sheet-remove"
                          onClick={() => {
                            runFromSheet(index, () =>
                              handleRemoveFromBuilder(index)
                            );
                          }}
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          className="slot-sheet-action slot-sheet-done"
                          onClick={() => setActionsIndex(null)}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  </>,
                  document.body
                );
              })()}

            <p className="builder-bar-hint">
              {timeSignature.label} ·{" "}
              {builderChords.reduce(
                (sum, chord) => sum + chord.beats,
                0
              )}{" "}
              beats total · bar lines shown every{" "}
              {timeSignature.beatsPerBar} beats
            </p>

            <ProgressionScaleHints
              accidentalPreference={accidentalPreference}
              songKey={{
                name: `${displayKeyRoot} ${scaleType}`,
                pitchClasses: scaleIntervals[scaleType].map(
                  (step) => (getPitchClass(rootNote) + step) % 12
                ),
              }}
              chords={builderChords.flatMap((chord) => {
                if (chord.type === "rest" || !chord.rootNote) {
                  return [];
                }

                const shape = chord.build
                  ? buildChord(chord.build)
                  : chordTypes[chord.chordTypeIndex ?? -1];

                return shape
                  ? [
                      {
                        label: resolveSnapshot(chord).chordLabel,
                        root: convertRootNote(
                          chord.rootNote,
                          accidentalPreference
                        ),
                        intervals: shape.intervals,
                      },
                    ]
                  : [];
              })}
            />
          </>
        )}

        {whyIndex !== null && builderChords[whyIndex]?.type === "chord" && (() => {
          const chord = builderChords[whyIndex];
          const next = nextChordAfter(whyIndex);

          return (
            <div ref={whyPanelRef}>
              <WhyChordPanel
                key={whyIndex}
                chordNumber={whyIndex + 1}
                chordLabel={resolveSnapshot(chord).chordLabel}
                chord={functionChordOf(chord)}
                keyName={`${displayKeyRoot} ${scaleType}`}
                songKey={{ root: getPitchClass(rootNote), scale: scaleType }}
                name={(pitchClass) =>
                  formatNoteForDisplay(notes[((pitchClass % 12) + 12) % 12])
                }
                next={next ? functionChordOf(next.chord) : undefined}
                nextWraps={next?.wraps}
                onHearMove={
                  next
                    ? () => handlePlaySnapshotList([chord, next.chord])
                    : undefined
                }
                onClose={() => setWhyIndex(null)}
              />
            </div>
          );
        })()}

        {subIndex !== null && builderChords[subIndex]?.type === "chord" && (
          <div ref={subPanelRef}>
            <SubstitutionPanel
              chordNumber={subIndex + 1}
              chordLabel={resolveSnapshot(builderChords[subIndex]).chordLabel}
              cards={substitutionCards}
              appliedLabel={
                subUndo && subUndo.after === builderChords
                  ? subUndo.label
                  : null
              }
              onHearOriginal={handleHearOriginal}
              onHear={handleHearSubstitution}
              onApply={handleApplySubstitution}
              onUndo={handleUndoSubstitution}
              onClose={() => setSubIndex(null)}
            />
          </div>
        )}

        {builderTarget && (
          <div ref={chordBuilderRef}>
            <ChordBuilder
              key={builderTarget.id}
              editingNumber={
                builderTarget.index === null
                  ? null
                  : builderTarget.index + 1
              }
              initialRoot={builderTarget.rootNote}
              initialSpec={builderTarget.spec}
              accidentalPreference={accidentalPreference}
              sound={sound}
              onBeforePlay={stopLoop}
              onSubmit={handleSubmitBuiltChord}
              onCancel={() => setBuilderTarget(null)}
            />
          </div>
        )}

        <div className="builder-actions">
          <button
            type="button"
            className="play-chord"
            disabled={builderChords.length === 0}
            onClick={() =>
              handlePlaySnapshotList(builderChords)
            }
          >
            ▶ Play progression
          </button>

          <button
            type="button"
            className={
              loopHandle
                ? "play-chord loop-btn looping"
                : "play-chord loop-btn"
            }
            disabled={builderChords.length === 0}
            onClick={handleToggleBuilderLoop}
          >
            {loopHandle ? "■ Stop loop" : "Loop"}
          </button>

          <button
            type="button"
            className="clear-selection"
            aria-expanded={builderTarget?.index === null}
            title="Make any chord and add it to the progression"
            onClick={() =>
              builderTarget?.index === null
                ? setBuilderTarget(null)
                : handleOpenNewChord()
            }
          >
            ✎ Build a chord
          </button>

          <button
            type="button"
            className="clear-selection"
            title="Add a rest (silence) to the progression"
            onClick={() => {
              stopLoop();
              setBuilderChords((current) => [
                ...current,
                {
                  type: 'rest' as const,
                  beats: DEFAULT_CHORD_BEATS,
                },
              ]);
            }}
          >
            𝄽 Add rest
          </button>

          <button
            type="button"
            className="clear-selection"
            disabled={builderChords.length === 0}
            onClick={handleClearBuilder}
          >
            Clear
          </button>

          <label className="builder-sound">
            <span className="builder-sound-label">Sound</span>
            <select
              value={sound}
              aria-label="Sound for playback"
              onChange={(event) =>
                handleSoundChange(event.target.value)
              }
            >
              {INSTRUMENTS.map((instrument) => (
                <option key={instrument.id} value={instrument.id}>
                  {instrument.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {builderChords.length > 0 && (
        <div className="builder-save-row">
          <label
            className="visually-hidden"
            htmlFor="builder-save-name"
          >
            Progression name
          </label>
          <input
            id="builder-save-name"
            type="text"
            className="builder-save-input"
            placeholder="Name this progression…"
            value={progressionName}
            onChange={(event) =>
              setProgressionName(event.target.value)
            }
          />

          <button
            type="button"
            className="use-detected-chord"
            disabled={
              builderChords.length === 0 ||
              !progressionName.trim()
            }
            onClick={handleSaveBuilder}
          >
            Save
          </button>
        </div>
        )}

        {/* Tempo, time signature, groove and strum pattern:
            next to the Play button they change. */}
        <div className="prog-controls playback-controls">
        <fieldset className="control-group playback-group">
          <legend>
            <button
              type="button"
              className="control-group-toggle"
              aria-expanded={isPlaybackGroupOpen}
              aria-controls="playback-group-content"
              onClick={() =>
                setIsPlaybackGroupOpen((current) => !current)
              }
            >
              Playback settings
              <span className="control-group-chevron" aria-hidden="true">
                {isPlaybackGroupOpen ? "▾" : "▸"}
              </span>
            </button>
          </legend>

          <div
            id="playback-group-content"
            className={
              isPlaybackGroupOpen
                ? "control-group-content"
                : "control-group-content is-collapsed"
            }
          >

          <div className="selector-group tempo-group">
            <div className="label-row">
              <label className="selector-label" htmlFor="prog-tempo">
                Tempo
              </label>
              <HelpTip label="Tempo">
                {"Controls how fast the progression plays, in beats per minute (BPM). Drag right for faster, left for slower."}
              </HelpTip>
            </div>

            <div className="tempo-control">
              <input
                id="prog-tempo"
                type="range"
                min={40}
                max={200}
                step={1}
                title="Drag to change playback speed (BPM)"
                value={bpm}
                onChange={(event) =>
                  setBpm(Number(event.target.value))
                }
              />

              <span className="tempo-value">
                {bpm} BPM
              </span>
            </div>
          </div>

          <div className="selector-group">
            <label
              className="selector-label"
              htmlFor="prog-time-signature"
            >
              Time signature
            </label>

            <select
              id="prog-time-signature"
              value={timeSignatureId}
              onChange={(event) =>
                setTimeSignatureId(event.target.value)
              }
            >
              {timeSignatures.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="selector-group">
            <div className="label-row">
              <label className="selector-label" htmlFor="prog-feel">
                Feel
              </label>
              <HelpTip label="Feel">
                {"Straight plays even eighth notes. The swing options give a loose, shuffled triplet feel, like jazz or blues. Play along uses the same feel."}
              </HelpTip>
            </div>

            <select
              id="prog-feel"
              value={feel}
              title={SWING_FEELS.find((item) => item.id === feel)?.hint}
              onChange={(event) =>
                setFeel(event.target.value as SwingFeel)
              }
            >
              {PLAYBACK_FEELS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div className="selector-group">
            <div className="label-row">
              <label className="selector-label" htmlFor="prog-accents">
                Accents
              </label>
              <HelpTip label="Accents">
                {"Emphasizes (plays louder) certain beats to create rhythmic variation — e.g. the first beat of every chord, or just the first beat of every bar."}
              </HelpTip>
            </div>

            <select
              id="prog-accents"
              value={accentType}
              title="Choose which beats play louder for rhythmic emphasis"
              onChange={(event) =>
                setAccentType(
                  event.target.value as
                    | 'none'
                    | 'first-beat'
                    | 'first-measure'
                )
              }
            >
              <option value="none">None</option>
              <option value="first-beat">
                First beat of each chord
              </option>
              <option value="first-measure">
                First beat of each bar
              </option>
            </select>
          </div>

          <div className="selector-group">
            <div className="label-row">
              <label className="selector-label" htmlFor="prog-pattern">
                Pattern
              </label>
              <HelpTip label="Pattern">
                {"Choose how notes within each chord are played — e.g. all at once, strummed, arpeggiated (one at a time), or syncopated — to change the rhythmic feel."}
              </HelpTip>
            </div>

            <select
              id="prog-pattern"
              value={patternId}
              title="Choose the strumming or playing pattern for this progression"
              onChange={(event) => setPatternId(event.target.value)}
            >
              {getPatterns().map((pattern) => (
                <option key={pattern.id} value={pattern.id}>
                  {pattern.label}
                </option>
              ))}
            </select>
          </div>
          </div>
        </fieldset>
        </div>

        <BackingBand
          band={band}
          chords={bandChords}
          beatsPerBar={timeSignature.beatsPerBar}
          instrument={sound}
          bpm={bpm}
          minBpm={40}
          maxBpm={200}
          onBpmChange={setBpm}
          feel={feel}
          onBeforeStart={stopLoop}
          accidentalPreference={accidentalPreference}
          songKey={{
            pitchClasses: scaleIntervals[scaleType].map(
              (step) => (getPitchClass(rootNote) + step) % 12
            ),
          }}
        />


        {savedProgressions.length > 0 && (
          <div className="saved-progressions">
            <h3>Your saved progressions</h3>

            <div className="saved-list">
              {savedProgressions.map((saved) => (
                <div
                  className="saved-card"
                  key={saved.id}
                >
                  <div className="saved-card-head">
                    <strong>{saved.name}</strong>

                    <span className="saved-card-key">
                      {saved.chords.length} chord
                      {saved.chords.length === 1
                        ? ""
                        : "s"}
                    </span>
                  </div>

                  <div className="template-chip-row">
                    {saved.chords.map((chord, index) => {
                      const relation = relationFor(chord);

                      return (
                        <span
                          className="template-chip"
                          key={`${chord.rootNote}-${chord.chordTypeIndex}-${index}`}
                        >
                          {
                            resolveSnapshot(chord)
                              .chordLabel
                          }
                          {chord.beats !==
                            DEFAULT_CHORD_BEATS && (
                            <span className="beats-chip">
                              {chord.beats}♩
                            </span>
                          )}
                          {relation !== "diatonic" && (
                            <span
                              className={`relation-chip ${relationClass[relation]}`}
                              title={`This chord doesn't match the ${displayKeyRoot} ${scaleType} key currently shown.`}
                            >
                              {relationLabel[relation]}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>

                  <p className="saved-card-time-signature">
                    {
                      getTimeSignature(
                        saved.timeSignatureId
                      ).label
                    }
                  </p>

                  <div className="saved-card-actions">
                    <button
                      type="button"
                      className="play-chord template-play"
                      onClick={() =>
                        handlePlaySnapshotList(
                          saved.chords
                        )
                      }
                    >
                      ▶ Play
                    </button>

                    <button
                      type="button"
                      className="template-use"
                      onClick={() =>
                        handleLoadSaved(saved)
                      }
                    >
                      Load
                    </button>

                    <button
                      type="button"
                      className="saved-delete"
                      onClick={() =>
                        handleDeleteSaved(saved.id)
                      }
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </section>
  );
}

export default ChordProgressions;
