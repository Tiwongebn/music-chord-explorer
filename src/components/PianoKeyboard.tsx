import {
  useRef,
  useEffect,
  useId,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useRovingFocus } from "../hooks/useRovingFocus";
import {
  formatNoteForDisplay,
  getPitchClass,
  type AccidentalPreference,
} from "../utils/musicTheory";

interface PianoKeyboardProps {
  chordNotes: string[];
  accidentalPreference: AccidentalPreference;
  selectedNotes: string[];
  onNoteToggle: (note: string) => void;
  onClearSelection?: () => void;
  // Pitch classes (C = 0) of the chord's guide tones (3rd
  // and 7th), drawn in mint instead of amber. Empty = off.
  guideTones?: number[];
}

interface PianoKey {
  note: string;
  type: "white" | "black";
  whiteKeyIndex?: number;
}

const whiteKeys = [
  "C",
  "D",
  "E",
  "F",
  "G",
  "A",
  "B",
];

const blackKeys: PianoKey[] = [
  {
    note: "C#",
    type: "black",
    whiteKeyIndex: 1,
  },
  {
    note: "D#",
    type: "black",
    whiteKeyIndex: 2,
  },
  {
    note: "F#",
    type: "black",
    whiteKeyIndex: 4,
  },
  {
    note: "G#",
    type: "black",
    whiteKeyIndex: 5,
  },
  {
    note: "A#",
    type: "black",
    whiteKeyIndex: 6,
  },
];

const flatNoteNames: Record<string, string> = {
  "C#": "Db",
  "D#": "Eb",
  "F#": "Gb",
  "G#": "Ab",
  "A#": "Bb",
};

const CHROMATIC = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

// Maps keyboard keys → note with octave
const keyboardMap: Record<string, string> = {
  // White keys (home row)
  a: "C4",
  s: "D4",
  d: "E4",
  f: "F4",
  g: "G4",
  h: "A4",
  j: "B4",
  k: "C5",
  l: "D5",
  // Black keys (top row)
  w: "C#4",
  e: "D#4",
  t: "F#4",
  y: "G#4",
  u: "A#4",
  o: "C#5",
};

// Whether the computer keyboard plays the piano. WCAG 2.1.4
// asks for single-key shortcuts to be switchable off; the
// choice is remembered per browser.
const SHORTCUTS_STORAGE_KEY = "piano-shortcuts";

function loadShortcutsOn(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

function removeOctave(note: string): string {
  return note.replace(/\d+$/, "");
}

function normalizeNote(note: string): string {
  const noteMap: Record<string, string> = {
    Db: "C#",
    Eb: "D#",
    Gb: "F#",
    Ab: "G#",
    Bb: "A#",

    Cb: "B",
    Fb: "E",

    "C##": "D",
    "D##": "E",
    "E##": "F#",
    "F##": "G",
    "G##": "A",
    "A##": "B",
    "B##": "C#",

    "Cbb": "A#",
    "Dbb": "C",
    "Ebb": "D",
    "Fbb": "D#",
    "Gbb": "F",
    "Abb": "G",
    "Bbb": "A",
  };

  return noteMap[note] ?? note;
}

function getDisplayNote(
  note: string,
  preference: AccidentalPreference
): string {
  const preferredNote =
    preference === "flats" && flatNoteNames[note]
      ? flatNoteNames[note]
      : note;

  return formatNoteForDisplay(preferredNote);
}

function PianoKeyboard({
  chordNotes,
  accidentalPreference,
  selectedNotes,
  onNoteToggle,
  onClearSelection,
  guideTones = [],
}: PianoKeyboardProps) {
  const isPointerDown = useRef(false);
  // What the current press/drag does: "add" if it started on
  // an unselected key, "remove" otherwise. Dragging across
  // keys then only applies that one action, so sliding back
  // over a key never undoes it by accident.
  const dragAction = useRef<"add" | "remove">("add");
  const [keyboardActiveNotes, setKeyboardActiveNotes] =
    useState<Set<string>>(new Set());

  // Mobile-only disclosure for the keys themselves (not the
  // "Your notes" summary below, which stays visible either
  // way). Defaults open so first-time behavior is unchanged;
  // this just gives mobile users — who reported the keyboard
  // feels cramped — a way to tuck it away once they've made
  // their picks. Desktop/tablet always render the keys
  // regardless of this value (see .piano-toggle/.piano-keys-content
  // in App.css, which only react to it under the mobile
  // breakpoint).
  const [isPianoOpen, setIsPianoOpen] = useState(true);

  const [shortcutsOn, setShortcutsOn] = useState(loadShortcutsOn);
  const sectionRef = useRef<HTMLElement>(null);

  const toggleShortcuts = () => {
    const next = !shortcutsOn;
    setShortcutsOn(next);
    try {
      window.localStorage.setItem(
        SHORTCUTS_STORAGE_KEY,
        next ? "on" : "off"
      );
    } catch {
      // Storage blocked; the choice lasts for this visit.
    }
  };

  // Safety net: release the drag flag if the pointer is
  // released anywhere outside the piano keys.
  useEffect(() => {
    const handlePointerUp = () => {
      isPointerDown.current = false;
    };
    window.addEventListener("pointerup", handlePointerUp);
    // Fired when the browser takes over a touch to scroll.
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener(
        "pointercancel",
        handlePointerUp
      );
    };
  }, []);

  // Keyboard → piano key mapping
  useEffect(() => {
    const pressedKeys = new Set<string>();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!shortcutsOn) return;

      // A piano inside a hidden section (Progressions stays
      // mounted while you're on Explore) must not answer.
      if (sectionRef.current?.offsetParent == null) return;

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement &&
          e.target.isContentEditable)
      )
        return;

      // Leave browser shortcuts (Ctrl+L, Cmd+D, …) alone.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const note = keyboardMap[e.key.toLowerCase()];
      if (!note || pressedKeys.has(e.key)) return;

      pressedKeys.add(e.key);
      setKeyboardActiveNotes((prev) =>
        new Set([...prev, note])
      );
      onNoteToggle(note);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      pressedKeys.delete(e.key);
      const note = keyboardMap[e.key.toLowerCase()];
      if (!note) return;
      setKeyboardActiveNotes((prev) => {
        const next = new Set(prev);
        next.delete(note);
        return next;
      });
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [onNoteToggle, shortcutsOn]);

  const normalizedChordNotes = chordNotes.map(
    normalizeNote
  );

  const isGuide = (note: string) =>
    guideTones.includes(getPitchClass(note));

  // Spoken alongside the key name, since the chord and guide
  // tones are otherwise only shown by color and shape.
  const keyState = (isChordNote: boolean, note: string) =>
    isChordNote
      ? isGuide(note)
        ? ", chord tone, guide tone"
        : ", chord tone"
      : "";

  // Selection is per key (with octave), so tapping C4 only
  // lights C4 — not every C on the keyboard.
  const isKeySelected = (noteWithOctave: string) =>
    selectedNotes.includes(noteWithOctave);

  const octaves = [3, 4, 5];

  // Every key in pitch order, for arrow-key movement: the
  // keyboard is one Tab stop and ←/→ walk up and down it.
  const keyOrder = octaves.flatMap((octave) =>
    CHROMATIC.map((note) => `${note}${octave}`)
  );
  const roving = useRovingFocus(keyOrder, "C4");
  const hintId = useId();

  function makeKeyHandlers(noteWithOctave: string) {
    return {
      ...roving.itemProps(noteWithOctave),
      // Enter/Space on a focused key. Pointer presses are
      // handled on pointerdown (for drag-to-play), so only
      // keyboard clicks (detail 0) toggle here.
      onClick: (e: MouseEvent<HTMLButtonElement>) => {
        if (e.detail === 0) {
          onNoteToggle(noteWithOctave);
        }
      },
      onPointerDown: (
        e: PointerEvent<HTMLButtonElement>
      ) => {
        // Release capture so pointer-enter fires on
        // adjacent keys while dragging.
        e.currentTarget.releasePointerCapture(e.pointerId);
        isPointerDown.current = true;
        dragAction.current = isKeySelected(noteWithOctave)
          ? "remove"
          : "add";
        onNoteToggle(noteWithOctave);
      },
      onPointerEnter: () => {
        if (!isPointerDown.current) {
          return;
        }

        const selected = isKeySelected(noteWithOctave);

        if (
          (dragAction.current === "add" && !selected) ||
          (dragAction.current === "remove" && selected)
        ) {
          onNoteToggle(noteWithOctave);
        }
      },
      onPointerUp: () => {
        isPointerDown.current = false;
      },
    };
  }

  return (
    <section className="piano-section" ref={sectionRef}>
      <div className="piano-section-head">
        <h2>Tap the keys</h2>

        {/* The keyboard only collapses on phones, so
            .piano-toggle is hidden above the mobile
            breakpoint (see App.css). */}
        <button
          type="button"
          className="piano-toggle"
          aria-expanded={isPianoOpen}
          aria-controls="piano-keys-content"
          onClick={() => setIsPianoOpen((current) => !current)}
        >
          {isPianoOpen ? "Hide keyboard" : "Show keyboard"}
          <span className="control-group-chevron" aria-hidden="true">
            {isPianoOpen ? "▾" : "▸"}
          </span>
        </button>
      </div>

      <p className="piano-description">
        Keys with a dot are the chord (amber) ·{" "}
        {guideTones.length > 0 && (
          <>a diamond marks its guide tones, the 3rd &amp; 7th (mint) · </>
        )}
        a ring marks your picks (blue)
        {shortcutsOn && (
          <span className="shortcut-only">
            {" "}· <kbd>A</kbd>–<kbd>L</kbd> &amp;{" "}
            <kbd>W</kbd>/<kbd>E</kbd>/<kbd>T</kbd>/<kbd>Y</kbd>/<kbd>U</kbd> = keyboard
          </span>
        )}
      </p>

      <button
        type="button"
        className="clear-selection piano-shortcuts-toggle shortcut-only"
        aria-pressed={shortcutsOn}
        onClick={toggleShortcuts}
      >
        Computer keys play piano: {shortcutsOn ? "on" : "off"}
      </button>

      <div
        id="piano-keys-content"
        className={
          isPianoOpen
            ? "piano-keys-content"
            : "piano-keys-content is-collapsed"
        }
      >
      <div className="piano-wrapper">
        <p id={hintId} className="visually-hidden">
          Use the left and right arrow keys to move between keys,
          and Enter or Space to pick one.
        </p>
        {/* Arrow keys move focus between the keys (roving
            tabindex); the keys themselves are the buttons. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <div
          className="piano-keyboard"
          role="group"
          aria-label="Piano keys, C3 to B5"
          aria-describedby={hintId}
          onKeyDown={roving.onKeyDown}
        >

          {/* WHITE KEYS */}
          {octaves.map((octave) =>
            whiteKeys.map((note, index) => {
              const isChordNote =
                normalizedChordNotes.includes(note);

              const isSelected = isKeySelected(
                `${note}${octave}`
              );

              const isKeyboardActive =
                keyboardActiveNotes.has(`${note}${octave}`);

              return (
                <button
                  key={`${note}${octave}`}
                  className={`piano-key white ${
                    isChordNote ? "active" : ""
                  } ${isChordNote && isGuide(note) ? "guide" : ""} ${isSelected ? "selected" : ""} ${
                    isKeyboardActive ? "keyboard-active" : ""
                  }`}
                  type="button"
                  aria-label={`${getDisplayNote(
                    note,
                    accidentalPreference
                  )}${octave}${keyState(isChordNote, note)}`}
                  aria-pressed={isSelected}
                  {...makeKeyHandlers(`${note}${octave}`)}
                >
                  <span className="key-label">
                    {getDisplayNote(
                      note,
                      accidentalPreference
                    )}
                  </span>

                  {index === 0 && (
                    <span className="octave-label">
                      C{octave}
                    </span>
                  )}
                </button>
              );
            })
          )}

          {/* BLACK KEYS */}
          {octaves.flatMap((octave, octaveIndex) =>
            blackKeys.map((key) => {
              const isChordNote =
                normalizedChordNotes.includes(
                  key.note
                );

              const isSelected = isKeySelected(
                `${key.note}${octave}`
              );

              const isKeyboardActive =
                keyboardActiveNotes.has(
                  `${key.note}${octave}`
                );

              const whiteKeyWidth =
                100 /
                (whiteKeys.length * octaves.length);

              const leftPosition =
                (octaveIndex * 7 +
                  (key.whiteKeyIndex ?? 0) -
                  0.35) *
                whiteKeyWidth;

              return (
                <button
                  key={`${key.note}${octave}`}
                  className={`piano-key black ${
                    isChordNote ? "active" : ""
                  } ${isChordNote && isGuide(key.note) ? "guide" : ""} ${
                    isSelected ? "selected" : ""
                  } ${
                    isKeyboardActive ? "keyboard-active" : ""
                  }`}
                  style={{
                    left: `${leftPosition}%`,
                  }}
                  type="button"
                  aria-label={`${getDisplayNote(
                    key.note,
                    accidentalPreference
                  )}${octave}${keyState(isChordNote, key.note)}`}
                  aria-pressed={isSelected}
                  {...makeKeyHandlers(
                    `${key.note}${octave}`
                  )}
                >
                  <span className="key-label">
                    {getDisplayNote(
                      key.note,
                      accidentalPreference
                    )}
                  </span>
                </button>
              );
            })
          )}

        </div>
      </div>
      </div>

      {/* SELECTED NOTES */}
      <div className="selected-notes">

        <h3>Your notes</h3>

        {selectedNotes.length === 0 ? (
          <p className="hint">
            No notes yet — tap some keys!
          </p>
        ) : (
          <div className="selected-note-list">
            {selectedNotes.map((note) => (
              <span
                className="selected-note"
                key={note}
              >
                {getDisplayNote(
                  removeOctave(note),
                  accidentalPreference
                )}
                {note.slice(removeOctave(note).length)}
              </span>
            ))}
          </div>
        )}

        {selectedNotes.length > 0 && (
          <button
            className="clear-selection"
            type="button"
            onClick={onClearSelection}
          >
            Clear selection
          </button>
        )}

      </div>
    </section>
  );
}

export default PianoKeyboard;