/**
 * Infers a tempo from the rhythm of the singer's phrasing.
 *
 * We can't run a real beat tracker on a solo voice - there are no drums to lock
 * to - but the onsets of sung syllables carry the pulse well enough. We collect
 * the gaps between onsets and take the median, which is robust against the odd
 * held note or missed syllable in a way a mean is not.
 */

/** Ignore onsets closer than this; they are the same syllable. */
const MIN_ONSET_GAP = 0.12
/** Gaps longer than this are phrase breaks, not beats. */
const MAX_ONSET_GAP = 1.6
/** How many gaps to keep. Enough to be stable, short enough to adapt. */
const WINDOW = 10
/**
 * Need this many before we trust the estimate at all.
 *
 * Kept low because real sessions produce onsets in short bursts rather than a
 * steady stream: the logs showed singing arriving in ~17 fragmented runs, so a
 * high bar here means the tempo never gets established and the accompaniment
 * sits at its default forever.
 */
const MIN_GAPS = 3

const MIN_BPM = 60
const MAX_BPM = 170

export class TempoTracker {
  private lastOnset = 0
  private gaps: number[] = []
  /** Rising-edge detector state for onset detection. */
  private previousLevel = 0

  /**
   * Feed one analysis frame. Returns true when this frame began a new note,
   * which the caller can use to align the strum pattern to the singer.
   */
  observe(level: number, time: number): boolean {
    // Compare against the decaying envelope of what came before, so a syllable
    // attack stands out against the tail of the previous one.
    const envelope = this.previousLevel
    this.previousLevel = Math.max(level, this.previousLevel * 0.82)

    // 1.25x rather than 1.5x: the singer's level rises into a syllable over a
    // few frames rather than jumping, and a strict ratio misses most real
    // onsets - the logs showed the tempo never being established at all.
    const isAttack = level > envelope * 1.25 && level > 0.02
    // A refractory gap stops one syllable registering as several onsets.
    const settled = time - this.lastOnset >= MIN_ONSET_GAP
    if (!isAttack || !settled) return false

    const gap = time - this.lastOnset
    this.lastOnset = time

    // Phrase breaks are not beats; note the onset but don't let it set tempo.
    if (gap > MAX_ONSET_GAP) return true

    this.gaps.push(gap)
    if (this.gaps.length > WINDOW) this.gaps.shift()

    return true
  }

  /**
   * Best current tempo guess in BPM, or null while there is too little
   * rhythmic evidence to say.
   */
  get bpm(): number | null {
    if (this.gaps.length < MIN_GAPS) return null

    const sorted = [...this.gaps].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    if (median <= 0) return null

    // The median gap is one syllable to the next. Treat that as a beat and let
    // the octave folding below settle it into a plausible range - guessing
    // eighths outright doubles the error when the singer holds notes.
    let bpm = 60 / median

    // Fold into a musically sensible octave.
    while (bpm > MAX_BPM) bpm /= 2
    while (bpm < MIN_BPM) bpm *= 2

    return Math.round(bpm)
  }

  reset(): void {
    this.gaps = []
    this.lastOnset = 0
    this.previousLevel = 0
  }
}
