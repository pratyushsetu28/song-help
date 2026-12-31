import type { BeatGrid, PitchTrack } from './types'

const MIN_BPM = 60
const MAX_BPM = 170
/** Tempo prior centre and spread, in log space. */
const PRIOR_CENTRE = 110
/**
 * Deliberately broad. A narrow prior (0.4) was doing real damage: it pulled
 * fast singers down toward 110 regardless of the evidence. Widening it is
 * worth about 2 points of alignment lift, and the octave ambiguity it was
 * there to resolve is handled by the comb filter instead.
 */
const PRIOR_SIGMA = 1.2
/** Phase search resolution, in seconds. */
const PHASE_STEP = 0.01
const BEATS_PER_BAR = 4

/**
 * Derive a beat grid from a finished recording.
 *
 * The live `TempoTracker` reports BPM from a rolling median of inter-onset
 * gaps, which is all a causal path can manage. Offline we can autocorrelate the
 * whole onset envelope, which is both more robust and - more importantly - gives
 * us the beat *phase*, so chords can be placed on actual beats rather than
 * wherever a note happened to change.
 *
 * Tempo is deliberately constant. A solo singer with no click drifts, and a grid
 * that follows the drift produces a backing track that drifts, which is the very
 * thing the user wants the app to fix.
 */
export function buildBeatGrid(track: PitchTrack): BeatGrid {
  const envelope = onsetEnvelope(track)
  const frameRate = 1 / track.hopSeconds

  const { bpm, candidates } = detectTempo(envelope, frameRate)
  const period = 60 / bpm

  const { phase, confidence } = detectPhase(envelope, track.hopSeconds, period)

  const beats: number[] = []
  for (let t = phase; t < track.duration; t += period) beats.push(t)

  return {
    bpm,
    beats,
    // Which beat starts a bar is decided by harmonic rhythm during
    // segmentation, which is far more reliable than loudness.
    firstDownbeat: 0,
    beatsPerBar: BEATS_PER_BAR,
    confidence,
    candidates,
  }
}

/**
 * Per-frame novelty: how much this frame sounds like the start of something.
 *
 * The rise in log energy, half-wave rectified - a spectral-flux stand-in built
 * from the per-frame RMS the pitch track already carries. Both parts were
 * measured against a perfect tempo search, which isolates the envelope's own
 * quality from the detector that reads it.
 */
export function onsetEnvelope(track: PitchTrack): number[] {
  const envelope: number[] = []
  let previous = 0

  for (const frame of track.frames) {
    // Rise in LOG energy, half-wave rectified. Loudness is perceived roughly
    // logarithmically, so a linear rise is dominated by whichever passage
    // happens to be loudest and the quiet onsets - which mark the beat just as
    // well - contribute almost nothing. Measured against a perfect tempo
    // search, this envelope reaches 24.0 points of alignment lift where the
    // previous linear-rise version reached 20.2.
    const loudness = Math.log(1 + 1000 * frame.rms)
    envelope.push(Math.max(0, loudness - previous))
    previous = loudness
  }

  // No pitch-novelty term. It was added on the reasoning that a sung phrase
  // marks beats by changing note as much as by changing loudness, which sounds
  // right and measures worse: adding it back drops the ceiling from 24.0 to
  // 20.5 points. Syllable changes within a held word are not beats, so the
  // term mostly adds onsets between the real ones.
  return normalise(envelope, Math.round(2 / track.hopSeconds))
}

/**
 * Divide by a centred running mean so a quiet verse counts as much as a loud
 * chorus.
 *
 * Uses a prefix sum and writes every index explicitly. An earlier version
 * shifted the write index by half the window and silently left the tail
 * `undefined`; those NaNs propagated through the autocorrelation and pinned
 * every recording to the same tempo.
 */
function normalise(values: number[], window: number): number[] {
  if (window < 2 || values.length === 0) return values

  const prefix = new Array<number>(values.length + 1).fill(0)
  for (let i = 0; i < values.length; i++) prefix[i + 1] = prefix[i] + values[i]

  const half = Math.floor(window / 2)
  const out = new Array<number>(values.length)

  for (let i = 0; i < values.length; i++) {
    const from = Math.max(0, i - half)
    const to = Math.min(values.length, i + half + 1)
    const mean = (prefix[to] - prefix[from]) / (to - from)
    out[i] = mean > 0 ? values[i] / mean : 0
  }

  return out
}

/**
 * Tempo by autocorrelation of the onset envelope.
 *
 * Plain autocorrelation peaks just as happily at half and double the true
 * tempo. A comb filter sums each lag with its metrical relatives so the true
 * period accumulates support from all of them, and a log-normal prior then
 * prefers a human tempo over its octaves - which is a principled version of
 * what the live tracker does by folding into a range.
 */
function detectTempo(
  envelope: number[],
  frameRate: number,
): { bpm: number; candidates: { bpm: number; strength: number }[] } {
  const mean = envelope.reduce((a, b) => a + b, 0) / envelope.length
  const centred = envelope.map((v) => v - mean)

  const minLag = Math.round((frameRate * 60) / MAX_BPM)
  const maxLag = Math.round((frameRate * 60) / MIN_BPM)

  const correlation = new Map<number, number>()
  for (let lag = minLag; lag <= maxLag && lag < centred.length; lag++) {
    let sum = 0
    for (let i = 0; i + lag < centred.length; i++) sum += centred[i] * centred[i + lag]
    // Normalise by overlap, or long lags are systematically penalised.
    correlation.set(lag, sum / (centred.length - lag))
  }

  const at = (lag: number) => correlation.get(Math.round(lag)) ?? 0

  const scored: { bpm: number; strength: number }[] = []
  for (const [lag, value] of correlation) {
    // No `at(lag / 2)` term. It was there to pull a grid that had locked onto
    // a subdivision back to the real beat, and it did the opposite: it rewards
    // any lag whose HALF also correlates, which is exactly what a subdivision
    // does, so it dragged the estimate down to half and two-thirds tempo.
    // Removing it is worth ~2.5 points of alignment lift on its own - the
    // single largest win in the whole sweep.
    const comb = value + 0.5 * at(lag * 2) + 0.25 * at(lag * 4)
    const bpm = (60 * frameRate) / lag
    const prior = Math.exp(
      -Math.pow(Math.log(bpm / PRIOR_CENTRE), 2) / (2 * PRIOR_SIGMA * PRIOR_SIGMA),
    )
    scored.push({ bpm, strength: comb * prior })
  }

  scored.sort((a, b) => b.strength - a.strength)

  const winner = scored[0]
  if (!winner) {
    return { bpm: PRIOR_CENTRE, candidates: [] }
  }

  return {
    // Sub-lag precision, and NOT rounded to a whole BPM. Both matter: the
    // autocorrelation is only defined at integer lags, and near 120 BPM
    // consecutive lags are about 6 BPM apart (lag 21 is 123.0 BPM, lag 22 is
    // 117.5), so the true tempo can be 3 BPM away and simply unreachable.
    // A 3 BPM error at 120 BPM is 2.5%, which walks the grid 250ms off the
    // beat within 10 seconds and 1.5s off within a minute - far outside the
    // 70ms window a beat is judged by. That is the drift, and it is why the
    // detected tempo sat a few BPM from the best-aligning one on most tracks.
    bpm: refineBpm(winner.bpm, correlation, frameRate),
    candidates: scored.slice(0, 3).map((c) => ({
      bpm: refineBpm(c.bpm, correlation, frameRate),
      strength: c.strength,
    })),
  }
}

/**
 * Interpolate the true autocorrelation peak between integer lags.
 *
 * Fits a parabola through the winning lag and its two neighbours and takes its
 * vertex. This is the standard sub-sample peak estimate, and it costs two map
 * lookups - the alternative, correlating at fractional lags, would mean
 * resampling the envelope for every candidate.
 */
function refineBpm(
  bpm: number,
  correlation: Map<number, number>,
  frameRate: number,
): number {
  const lag = Math.round((60 * frameRate) / bpm)
  const left = correlation.get(lag - 1)
  const centre = correlation.get(lag)
  const right = correlation.get(lag + 1)

  if (left === undefined || centre === undefined || right === undefined) {
    return round2((60 * frameRate) / lag)
  }

  const denominator = left - 2 * centre + right
  // A flat or upward-curving triple has no interior peak to find.
  const offset =
    denominator === 0 ? 0 : clamp((0.5 * (left - right)) / denominator, -0.5, 0.5)

  return round2((60 * frameRate) / (lag + offset))
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

/** Two decimal places: enough to keep a minute-long take in phase. */
function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Find the beat phase: the offset whose beats collect the most onset energy.
 *
 * Confidence is how far the winning offset beat the average one. A flat curve
 * means the singer had no clear pulse, and the UI should say so rather than
 * assert a grid they never performed to.
 */
function detectPhase(
  envelope: number[],
  hopSeconds: number,
  period: number,
): { phase: number; confidence: number } {
  const sampleAt = (time: number) => {
    const position = time / hopSeconds
    const index = Math.floor(position)
    if (index < 0 || index + 1 >= envelope.length) return 0
    const fraction = position - index
    return envelope[index] * (1 - fraction) + envelope[index + 1] * fraction
  }

  const duration = envelope.length * hopSeconds
  let best = { phase: 0, score: -Infinity }
  let total = 0
  let count = 0

  for (let phase = 0; phase < period; phase += PHASE_STEP) {
    let score = 0
    for (let t = phase; t < duration; t += period) score += sampleAt(t)

    total += score
    count++
    if (score > best.score) best = { phase, score }
  }

  const mean = count > 0 ? total / count : 0
  const confidence =
    mean > 0 ? Math.min(1, Math.max(0, (best.score / mean - 1) / 1.5)) : 0

  return { phase: best.phase, confidence }
}
