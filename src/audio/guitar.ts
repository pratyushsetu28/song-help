import { Chord, Note } from 'tonal'
import { Soundfont } from 'smplr'

/**
 * Delay between adjacent strings within one strum, in seconds.
 *
 * A real pick crosses six strings in roughly 40-60ms. Much slower than that
 * and it stops reading as a strum and starts sounding like an arpeggio.
 */
const STRUM_SPREAD = 0.009
/** How far ahead of `currentTime` we schedule, to stay glitch-free. */
const SCHEDULE_AHEAD = 0.04

export type StrumDirection = 'down' | 'up'

/**
 * Plays chord voicings through a sampled guitar.
 *
 * All note starts are absolute `AudioContext` times — nothing here is driven by
 * timers or React renders, so strums stay rhythmically exact even when the main
 * thread is busy rendering the 3D scene.
 */
export class GuitarPlayer {
  private instrument: Soundfont | null = null
  private loading: Promise<void> | null = null
  private readonly context: AudioContext
  /** Everything the guitar plays passes through here, so we can duck it. */
  private readonly output: GainNode

  constructor(context: AudioContext) {
    this.context = context
    this.output = context.createGain()
    this.output.gain.value = 1
    this.output.connect(context.destination)
  }

  /** Fetch the soundfont. Safe to call repeatedly; only loads once. */
  async load(): Promise<void> {
    if (this.loading) return this.loading

    this.loading = (async () => {
      const instrument = new Soundfont(this.context, {
        instrument: 'acoustic_guitar_steel',
        destination: this.output,
      })
      await instrument.load
      this.instrument = instrument
    })()

    return this.loading
  }

  /**
   * Set the accompaniment volume, ramped rather than stepped so it does not
   * click. Used to duck the guitar while the singer is being analysed, so the
   * microphone hears them rather than us.
   */
  setVolume(value: number, rampSeconds = 0.08): void {
    const now = this.context.currentTime
    this.output.gain.cancelScheduledValues(now)
    this.output.gain.setValueAtTime(this.output.gain.value, now)
    this.output.gain.linearRampToValueAtTime(
      Math.max(0, Math.min(1, value)),
      now + rampSeconds,
    )
  }

  get ready(): boolean {
    return this.instrument !== null
  }

  /**
   * Strum a chord symbol (e.g. "Am", "Fmaj7").
   *
   * @param at   AudioContext time to start; defaults to just ahead of now.
   * @param velocity 0–127, passed through to the sampler.
   */
  strum(
    symbol: string,
    {
      at,
      direction = 'down',
      velocity = 90,
      duration = 1.6,
    }: {
      at?: number
      direction?: StrumDirection
      velocity?: number
      duration?: number
    } = {},
  ): void {
    if (!this.instrument) return

    const voicing = voiceChord(symbol)
    if (voicing.length === 0) return

    const start = Math.max(at ?? 0, this.context.currentTime + SCHEDULE_AHEAD)

    // A downstroke rakes the low strings first and catches the whole chord.
    // An upstroke runs the other way and, on a real guitar, only clips the
    // top three or four strings - which is what keeps it lighter than the beat.
    const ordered =
      direction === 'down' ? voicing : [...voicing].reverse().slice(0, 4)

    ordered.forEach((midi, index) => {
      this.instrument!.start({
        note: midi,
        time: start + index * STRUM_SPREAD,
        duration,
        // Slight humanising so repeated strums are not machine-identical.
        velocity: Math.max(
          25,
          velocity - index * 2 + (Math.random() * 6 - 3),
        ),
      })
    })
  }

  /** Silence everything currently ringing. */
  stop(): void {
    this.instrument?.stop()
  }
}

/** Open-string pitches, low to high: E2 A2 D3 G3 B3 E4. */
const OPEN_STRINGS = [40, 45, 50, 55, 59, 64]

/**
 * Fret positions for the open chord shapes a guitarist actually plays, low
 * string to high. `null` means the string is not sounded.
 *
 * These matter more than they look. Stacking chord tones from the root upward
 * produces the same shape transposed for every chord, which is why synthesized
 * accompaniment sounds mechanical: the bass lurches around and no two chords
 * share any ringing pitch. Real shapes keep open strings ringing across changes
 * and let neighbouring chords overlap in register, which is most of what makes
 * a strummed guitar sound like one.
 */
const SHAPES: Record<string, (number | null)[]> = {
  // Major
  C: [null, 3, 2, 0, 1, 0],
  D: [null, null, 0, 2, 3, 2],
  E: [0, 2, 2, 1, 0, 0],
  F: [1, 3, 3, 2, 1, 1],
  G: [3, 2, 0, 0, 0, 3],
  A: [null, 0, 2, 2, 2, 0],
  B: [null, 2, 4, 4, 4, 2],
  // Minor
  Cm: [null, 3, 5, 5, 4, 3],
  Dm: [null, null, 0, 2, 3, 1],
  Em: [0, 2, 2, 0, 0, 0],
  Fm: [1, 3, 3, 1, 1, 1],
  Gm: [3, 5, 5, 3, 3, 3],
  Am: [null, 0, 2, 2, 1, 0],
  Bm: [null, 2, 4, 4, 3, 2],
}

/**
 * Fret positions for a chord, low string to high; `null` means unplayed.
 *
 * Exposed so the UI can show where a hand sits on the neck. Falls back to a
 * barre of the nearest shape for symbols with no open voicing, matching what
 * `voiceChord` sounds.
 */
export function chordShape(symbol: string): (number | null)[] | null {
  const shape = SHAPES[symbol]
  if (shape) return shape

  const parsed = Chord.get(symbol)
  const rootChroma = Note.chroma(parsed.tonic ?? '')
  if (parsed.empty || rootChroma === undefined) return null

  const base = SHAPES[parsed.quality === 'Minor' ? 'Em' : 'E']
  const offset = ((rootChroma - 4) + 12) % 12
  return base.map((fret) => (fret === null ? null : fret + offset))
}

/**
 * Map a chord symbol to the MIDI notes a guitarist would sound.
 *
 * Known shapes are used directly. Anything else (sharps, flats, diminished,
 * sevenths) is derived by taking the nearest shape and barring it up the neck,
 * which is exactly what a player does.
 */
export function voiceChord(symbol: string): number[] {
  const shape = SHAPES[symbol]
  if (shape) return fretsToNotes(shape)

  const parsed = Chord.get(symbol)
  if (parsed.empty || parsed.notes.length === 0) return []

  const rootChroma = Note.chroma(parsed.tonic ?? '')
  if (rootChroma === undefined) return []

  // Chords with no barre equivalent (diminished, augmented, altered) are built
  // from their actual intervals instead, so we never substitute a shape whose
  // quality is wrong - a barred minor in place of a diminished changes the
  // harmony rather than just the voicing.
  const intervals = parsed.notes
    .map((note) => Note.chroma(note))
    .filter((c): c is number => c !== undefined)
  const isTriad =
    parsed.quality === 'Major' ||
    parsed.quality === 'Minor' ||
    parsed.quality === 'Augmented' ||
    parsed.quality === 'Diminished'

  if (!isTriad || parsed.quality === 'Augmented' || parsed.quality === 'Diminished') {
    return stackIntervals(intervals)
  }

  // Barre the matching shape up to the required root.
  const baseName = parsed.quality === 'Minor' ? 'Em' : 'E'
  const offset = ((rootChroma - 4) + 12) % 12 // 4 = E

  return fretsToNotes(SHAPES[baseName], offset)
}

/**
 * Fallback voicing for chords with no playable open or barre shape. Keeps the
 * notes in guitar register and in order, low to high.
 */
function stackIntervals(chromas: number[]): number[] {
  if (chromas.length === 0) return []

  const root = 40 + ((chromas[0] - 4 + 12) % 12)
  const notes = [root]
  let previous = root

  for (let i = 1; i < 5; i++) {
    const chroma = chromas[i % chromas.length]
    let next = previous + (((chroma - (previous % 12)) + 12) % 12)
    if (next === previous) next += 12
    notes.push(next)
    previous = next
  }

  return notes
}

/** Convert fret positions to MIDI notes, optionally barred up the neck. */
function fretsToNotes(frets: (number | null)[], capo = 0): number[] {
  const notes: number[] = []
  frets.forEach((fret, string) => {
    if (fret === null) return
    notes.push(OPEN_STRINGS[string] + fret + capo)
  })
  return notes
}
