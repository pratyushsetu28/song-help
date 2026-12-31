import { Chord, Key, Note } from 'tonal'

/** Pitch classes, indexed 0 = C. */
const PITCH_CLASSES = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const

/**
 * Krumhansl-Schmuckler key profiles: perceived stability of each scale degree.
 * Correlating an observed pitch-class histogram against these (rotated to all
 * 12 roots) is the standard way to guess a key from note counts alone.
 */
const MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
]
const MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
]

export interface KeyEstimate {
  tonic: string
  mode: 'major' | 'minor'
  /** Correlation score of the winning key, roughly 0–1. */
  confidence: number
}

function correlate(histogram: number[], profile: number[], rotation: number) {
  const meanH = histogram.reduce((a, b) => a + b, 0) / 12
  const meanP = profile.reduce((a, b) => a + b, 0) / 12

  let num = 0
  let devH = 0
  let devP = 0

  for (let i = 0; i < 12; i++) {
    const h = histogram[(i + rotation) % 12] - meanH
    const p = profile[i] - meanP
    num += h * p
    devH += h * h
    devP += p * p
  }

  const denom = Math.sqrt(devH * devP)
  return denom === 0 ? 0 : num / denom
}

/**
 * Estimate the key from a weighted pitch-class histogram (12 bins, index 0 = C).
 * Returns null when there isn't enough signal to call it.
 */
export function estimateKey(histogram: number[]): KeyEstimate | null {
  const total = histogram.reduce((a, b) => a + b, 0)
  if (total <= 0) return null

  let best: KeyEstimate | null = null

  for (let root = 0; root < 12; root++) {
    const major = correlate(histogram, MAJOR_PROFILE, root)
    const minor = correlate(histogram, MINOR_PROFILE, root)

    if (!best || major > best.confidence) {
      best = { tonic: PITCH_CLASSES[root], mode: 'major', confidence: major }
    }
    if (!best || minor > best.confidence) {
      best = { tonic: PITCH_CLASSES[root], mode: 'minor', confidence: minor }
    }
  }

  return best
}

/**
 * Score one specific key against a histogram.
 *
 * Needed for hysteresis: comparing a new estimate's confidence against the
 * stored confidence of the key we settled on earlier compares numbers computed
 * from different histograms, which is meaningless. Both candidates have to be
 * scored against the evidence we have now.
 */
export function scoreKey(histogram: number[], key: KeyEstimate): number {
  const root = PITCH_CLASSES.indexOf(key.tonic as (typeof PITCH_CLASSES)[number])
  if (root === -1) return 0

  const profile = key.mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE
  return correlate(histogram, profile, root)
}

/**
 * The seven diatonic triads of a key, in scale-degree order.
 *
 * tonal returns sevenths here (Cmaj7, Dm7, Bm7b5). Those are correct jazz
 * harmony but wrong for strummed accompaniment behind a singer, so we take the
 * scale degrees and the chord qualities and build plain triads instead.
 */
export function diatonicChords(estimate: KeyEstimate): string[] {
  const key =
    estimate.mode === 'major'
      ? Key.majorKey(estimate.tonic)
      : Key.minorKey(estimate.tonic).natural

  return key.grades.map((_, degree) => {
    const root = key.scale[degree]
    return `${root}${TRIAD_QUALITIES[estimate.mode][degree]}`
  })
}

/** Triad quality per scale degree, as a chord-symbol suffix. */
const TRIAD_QUALITIES = {
  major: ['', 'm', 'm', '', '', 'm', 'dim'],
  minor: ['m', 'dim', '', 'm', 'm', '', ''],
} as const

/**
 * Pick the diatonic chord that best supports a sung note.
 *
 * A singer landing on a note is usually outlining a chord that contains it, so
 * we score each diatonic triad by whether the note is its root, third or fifth,
 * preferring the root. Ties break toward the tonic chord, which keeps the
 * accompaniment from wandering on ambiguous notes.
 */
export function chordForNote(
  estimate: KeyEstimate,
  midi: number,
): string | null {
  const chords = diatonicChords(estimate)
  if (chords.length === 0) return null

  const pc = midi % 12
  let bestChord: string | null = null
  let bestScore = -1

  chords.forEach((chord, degree) => {
    const position = chordTones(chord).indexOf(pc)
    if (position === -1) return

    // Root 3 points, third 2, fifth 1; tonic chord gets a small nudge.
    let score = 3 - position
    if (degree === 0) score += 0.5

    if (score > bestScore) {
      bestScore = score
      bestChord = chord
    }
  })

  // Sung note sits outside the key — hold the tonic rather than jumping.
  return bestChord ?? chords[0]
}

/**
 * Pitch classes of a chord symbol, as numbers 0–11.
 *
 * tonal's Chord.get re-parses the symbol on every call, and chord symbols
 * repeat constantly at frame rate, so memoise the result.
 */
const chordToneCache = new Map<string, number[]>()

function chordTones(symbol: string): number[] {
  let tones = chordToneCache.get(symbol)
  if (!tones) {
    tones = Chord.get(symbol)
      .notes.map((n) => Note.chroma(n))
      .filter((c): c is number => c !== undefined)
    chordToneCache.set(symbol, tones)
  }
  return tones
}

/** Convert a frequency in Hz to a (fractional) MIDI note number. */
export function frequencyToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440)
}

/** Human-readable note name for a MIDI number, e.g. 57 → "A3". */
export function midiToName(midi: number): string {
  const rounded = Math.round(midi)
  return `${PITCH_CLASSES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`
}

/** How far the pitch sits from the nearest semitone, in cents (-50..50). */
export function centsOffset(midi: number): number {
  return Math.round((midi - Math.round(midi)) * 100)
}
