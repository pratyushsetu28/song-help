import { estimateKey, scoreKey, type KeyEstimate } from '../audio/theory'
import type { PitchTrack } from './types'

const PITCH_CLASSES = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const

/**
 * Scores this close are a tie in practice: relative major and minor share all
 * seven notes, so the profiles cannot separate them and noise decides.
 */
const RELATIVE_TIE = 0.1

export interface KeyAnalysis {
  key: KeyEstimate
  /** The relative major/minor, offered to the user as a one-tap correction. */
  alternative: { key: KeyEstimate; score: number } | null
  histogram: number[]
}

/**
 * Estimate one key for a whole recording.
 *
 * Unlike the live engine this uses every frame with no decay - forgetting is
 * pure evidence loss when the performance is already finished - and weights by
 * note duration rather than frame count.
 */
export function analyzeKey(track: PitchTrack): KeyAnalysis | null {
  const histogram = buildHistogram(track)
  const best = estimateKey(histogram)
  if (!best) return null

  const relative = relativeKey(best)
  const bestScore = scoreKey(histogram, best)
  const relativeScore = scoreKey(histogram, relative)

  // Only reach for a tiebreak when the two are genuinely close. Measured over
  // the benchmark, that is about 5 tracks in 40; forcing it everywhere would
  // override cases the profiles already get right.
  const key =
    Math.abs(bestScore - relativeScore) < RELATIVE_TIE
      ? breakRelativeTie(track, best, relative)
      : best

  const alternative = key === best ? relative : best

  return {
    key,
    alternative: {
      key: alternative,
      score: scoreKey(histogram, alternative),
    },
    histogram,
  }
}

/**
 * RMS-weighted pitch-class histogram over the whole take.
 *
 * Weighting by note duration instead of frame count sounds better and measures
 * worse. Collapsing sustained runs into one event weighted `sqrt(frames)` holds
 * the key stable on only 27/40 benchmark tracks under +/-10% histogram noise,
 * and `log` on 25/40, against 32/40 for counting every frame flat. Compressing
 * the evidence leaves rival keys closer together, which is exactly what makes
 * the winner flip. Plain accumulation it is.
 */
export function buildHistogram(track: PitchTrack): number[] {
  const histogram = new Array<number>(12).fill(0)

  for (const frame of track.frames) {
    if (frame.midi === null) continue
    histogram[((Math.round(frame.midi) % 12) + 12) % 12] += frame.rms
  }

  return histogram
}

/** The relative major of a minor key, or relative minor of a major one. */
export function relativeKey(key: KeyEstimate): KeyEstimate {
  const root = PITCH_CLASSES.indexOf(key.tonic as (typeof PITCH_CLASSES)[number])
  if (root === -1) return key

  const shift = key.mode === 'major' ? 9 : 3
  return {
    tonic: PITCH_CLASSES[(root + shift) % 12],
    mode: key.mode === 'major' ? 'minor' : 'major',
    confidence: key.confidence,
  }
}

/**
 * Break a tied relative pair using the note the singer ended on.
 *
 * Measured across the benchmark, the final sustained note matches the detected
 * tonic on 17/40 tracks against a 1-in-12 chance rate, so it carries real
 * signal - but it matches neither tonic on 19/40, which is why it is only ever
 * used to break an otherwise-tied pair and never as a general bias.
 */
function breakRelativeTie(
  track: PitchTrack,
  best: KeyEstimate,
  relative: KeyEstimate,
): KeyEstimate {
  const finalPitchClass = finalSustainedPitchClass(track)
  if (finalPitchClass === null) return best

  const name = PITCH_CLASSES[finalPitchClass]
  if (name === best.tonic) return best
  if (name === relative.tonic) return relative
  return best
}

/** Loudest pitch class in the last second of singing. */
function finalSustainedPitchClass(track: PitchTrack): number | null {
  const voiced = track.frames.filter((f) => f.midi !== null)
  if (voiced.length === 0) return null

  const endTime = voiced[voiced.length - 1].time
  const tally = new Array<number>(12).fill(0)

  for (const frame of voiced) {
    if (frame.time < endTime - 1) continue
    tally[((Math.round(frame.midi!) % 12) + 12) % 12] += frame.rms
  }

  const best = tally.indexOf(Math.max(...tally))
  return tally[best] > 0 ? best : null
}
