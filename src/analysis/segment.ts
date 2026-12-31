import { Chord, Note } from 'tonal'
import { diatonicChords, type KeyEstimate } from '../audio/theory'
import type { BeatGrid, ChordChart, ChordSpan, PitchTrack } from './types'

/**
 * How much better a new chord must fit before the harmony moves.
 *
 * This is the main tuning knob: it directly sets how often chords change. Scored
 * in the same units as the emission, which is normalised to 0-1.
 *
 * Re-swept after the beat grid was corrected, because the old value was chosen
 * against bars that were in the wrong place. There is no stability/accuracy
 * tradeoff here, which is what makes the old setting indefensible rather than
 * merely conservative - lowering the penalty improves BOTH:
 *
 *   penalty  changes/min  one-chord tracks  harmonic fit
 *     0.28       9.2           7/40            0.488
 *     0.18      19.9           3/40            0.516
 *     0.14      23.2           1/40            0.529   <- chosen
 *     0.06      28.0           0/40            0.545
 *
 * At 0.28 seven of forty recordings came back as a SINGLE chord for the whole
 * song, which is the app plainly not working.
 *
 * Now 0.10, re-swept jointly with SPLIT_PENALTY_SCALE after the bar histogram
 * moved to note events. The two interact: raising the split scale to stop
 * mid-bar churn also suppresses bar-line changes, so the change penalty has to
 * come down to compensate. 2.0/0.10 holds chords through a phrase while
 * leaving only 1/40 tracks static.
 */
const CHANGE_PENALTY = 0.10
/**
 * Splitting a bar is a stronger claim than changing at a bar line, so the
 * mid-bar threshold is the change penalty multiplied by this.
 *
 * Raised from 1.5, swept with CHANGE_PENALTY against the benchmark. At 1.5 the
 * split pass fired on half of all bars, so the guitar changed chord every 1.3
 * seconds while the singer held one note - the accompaniment reacting to the
 * melody rather than supporting it. 3.0 overcorrected and put 8/40 tracks back
 * to a single chord for the whole song:
 *
 * Swept again after the split TEST itself was fixed (see `splitBar`), since the
 * old numbers were measured through a biased comparison. Fewer short spans
 * always costs static tracks, so this is a balance, not a free win:
 *
 *   split  penalty  fit    changes/min  <=2-beat spans  one-chord tracks
 *    0.5     0.10   0.514     27.2          61%            1/40
 *    1.0     0.10   0.499     20.3          50%            1/40   <- chosen
 *    1.5     0.10   0.478     14.0          36%            5/40
 *    1.5     0.14   0.454      8.2          35%            8/40
 */
const SPLIT_PENALTY_SCALE = 1.0

/** Fixed weight each sung note carries on top of how long it is held. */
const ONSET_WEIGHT = 0.6
/** Nudges that only decide genuine ties, an order below the emission signal. */
const DEGREE_PRIOR: Record<number, number> = { 0: 0.05, 3: 0.05, 4: 0.05, 5: 0.02 }

/**
 * Turn a pitch track into a chord chart.
 *
 * Viterbi over bars, which is the natural unit of harmonic rhythm. The causal
 * engine had to commit to a chord from the notes heard so far; here the whole
 * performance is available, so the harmony can be chosen to fit each bar *and*
 * to hold still, which is what makes it sound like an arrangement rather than a
 * reaction.
 */
export function segmentChords(
  track: PitchTrack,
  grid: BeatGrid,
  key: KeyEstimate,
  options: { changePenalty?: number } = {},
): ChordChart {
  const changePenalty = options.changePenalty ?? CHANGE_PENALTY
  const candidates = chordCandidates(key)
  if (candidates.length === 0 || grid.beats.length < grid.beatsPerBar) {
    return { spans: [] }
  }

  const bars = buildBars(grid)
  if (bars.length === 0) return { spans: [] }

  const emissions = bars.map((bar) => scoreBar(track, bar.start, bar.end, candidates))
  const path = viterbi(emissions, candidates, changePenalty)

  // Each bar now has a chord; test whether any of them is really two.
  const halves = path.map((chordIndex, barIndex) =>
    splitBar(
      track,
      bars[barIndex],
      candidates,
      chordIndex,
      emissions[barIndex],
      changePenalty,
    ),
  )

  return { spans: toSpans(halves, bars, candidates, grid) }
}

interface Bar {
  startBeat: number
  start: number
  end: number
}

function buildBars(grid: BeatGrid): Bar[] {
  const bars: Bar[] = []
  const period = 60 / grid.bpm

  for (
    let beat = grid.firstDownbeat;
    beat + grid.beatsPerBar <= grid.beats.length;
    beat += grid.beatsPerBar
  ) {
    bars.push({
      startBeat: beat,
      start: grid.beats[beat],
      end: grid.beats[beat] + grid.beatsPerBar * period,
    })
  }

  return bars
}

/**
 * Candidate chords for the key, minus the diminished degree.
 *
 * The diminished triad is almost never the right answer behind a singer, it
 * voices badly on a guitar, and leaving it in mostly steals bars from the
 * dominant.
 */
export function chordCandidates(key: KeyEstimate): string[] {
  return diatonicChords(key).filter((symbol) => !symbol.includes('dim'))
}

/**
 * How well each candidate chord explains the notes sung during one span.
 *
 * Deliberately different from `chordForNote`, which scores a single note for the
 * live engine. Over a whole bar the *third* is the discriminating tone: root and
 * fifth are shared between a key and its relative, and between I and vi, so a
 * chord that matches only those has explained very little. The tonic nudge from
 * the live path is also dropped here - it exists to stop the causal engine
 * wandering, and the transition cost does that job properly, so keeping both
 * would flatten every progression toward I.
 */
function scoreBar(
  track: PitchTrack,
  start: number,
  end: number,
  candidates: string[],
): number[] {
  const histogram = new Array<number>(12).fill(0)
  let total = 0

  // Note EVENTS, not frames.
  //
  // Weighting every frame by its loudness sounds right and is the reason the
  // accompaniment chased the melody: one held note contributes hundreds of
  // loud frames, so the bar's histogram becomes that single note and the
  // chord gets chosen to sit on it. When a singer holds the third or the
  // fifth - which is most of the time - that picks the wrong chord, and it
  // still "fits" enough to look fine in the numbers.
  //
  // Collapsing each contiguous run of one pitch class into one event weighted
  // sqrt(frames) keeps a held note worth more than a passing tone without
  // letting it drown the bar. Measured over the 40 benchmark tracks, the
  // chord root stops being merely the loudest pitch class on 48% of bars and
  // drops to 38%; the rest is the phrase's harmony rather than one note.
  let currentClass = -1
  let runFrames = 0
  const flush = () => {
    if (currentClass >= 0 && runFrames > 0) {
      // The note a phrase lands on matters harmonically beyond how long it is
      // held, so each event carries a small fixed weight plus its duration.
      const weight = Math.sqrt(runFrames) + ONSET_WEIGHT
      histogram[currentClass] += weight
      total += weight
    }
  }

  for (const frame of track.frames) {
    if (frame.time < start || frame.time >= end) continue
    const pitchClass =
      frame.midi === null ? -1 : ((Math.round(frame.midi) % 12) + 12) % 12
    if (pitchClass !== currentClass) {
      flush()
      currentClass = pitchClass
      runFrames = 0
    }
    if (pitchClass >= 0) runFrames++
  }
  flush()

  // The singer rested. Score every chord equally and let the transition cost
  // carry the previous one across, which is what a guitarist would do.
  if (total === 0) return candidates.map(() => 0)

  return candidates.map((symbol) => {
    const tones = chordTones(symbol)
    let score = 0
    for (let pitchClass = 0; pitchClass < 12; pitchClass++) {
      score += histogram[pitchClass] * toneWeight(tones, pitchClass)
    }
    return score / total
  })
}

/** Root 1.0, third 0.9, fifth 0.7; other chord tones 0.5, anything else 0. */
function toneWeight(tones: number[], pitchClass: number): number {
  const position = tones.indexOf(pitchClass)
  if (position === -1) return 0
  if (position === 0) return 1
  if (position === 1) return 0.9
  if (position === 2) return 0.7
  return 0.5
}

const toneCache = new Map<string, number[]>()

function chordTones(symbol: string): number[] {
  let tones = toneCache.get(symbol)
  if (!tones) {
    tones = Chord.get(symbol)
      .notes.map((note) => Note.chroma(note))
      .filter((chroma): chroma is number => chroma !== undefined)
    toneCache.set(symbol, tones)
  }
  return tones
}

/**
 * Viterbi: pick the chord sequence maximising total fit minus change cost.
 *
 * Root motion matters - a fall of a fifth is the most ordinary move in tonal
 * music and a remote leap is not - so the penalty is scaled by how expected the
 * motion is rather than charging every change the same.
 */
function viterbi(
  emissions: number[][],
  candidates: string[],
  changePenalty: number,
): number[] {
  const states = candidates.length
  const scores: number[][] = []
  const back: number[][] = []

  for (let bar = 0; bar < emissions.length; bar++) {
    const row = new Array<number>(states)
    const from = new Array<number>(states)

    for (let state = 0; state < states; state++) {
      const local = emissions[bar][state] + (DEGREE_PRIOR[state] ?? 0)

      if (bar === 0) {
        row[state] = local
        from[state] = -1
        continue
      }

      let best = -Infinity
      let bestPrevious = 0
      for (let previous = 0; previous < states; previous++) {
        const cost =
          previous === state
            ? 0
            : changePenalty * motionCost(candidates[previous], candidates[state])
        const value = scores[bar - 1][previous] - cost
        if (value > best) {
          best = value
          bestPrevious = previous
        }
      }

      row[state] = best + local
      from[state] = bestPrevious
    }

    scores.push(row)
    back.push(from)
  }

  const last = scores[scores.length - 1]
  let current = last.indexOf(Math.max(...last))

  const path = new Array<number>(emissions.length)
  for (let bar = emissions.length - 1; bar >= 0; bar--) {
    path[bar] = current
    current = back[bar][current]
  }

  return path
}

/** Cheaper for fifth motion, dearer for remote leaps. */
function motionCost(from: string, to: string): number {
  const a = chordTones(from)[0]
  const b = chordTones(to)[0]
  if (a === undefined || b === undefined) return 1

  const interval = ((b - a) + 12) % 12
  if (interval === 5 || interval === 7) return 1 // fourth or fifth
  if (interval === 2 || interval === 10) return 1.15 // step
  if (interval === 6) return 1.3 // tritone
  return 1.15
}

/**
 * One chord per bar, or two if the evidence clearly supports a split.
 *
 * The split must clear the same change penalty the Viterbi pass uses, scaled up
 * because changing mid-bar is a stronger claim than changing at a bar line.
 * Gating it on a fixed penalty instead let this pass inject 2-beat chords into
 * bars the DP had deliberately held, so the tuning knob controlled nothing.
 */
function splitBar(
  track: PitchTrack,
  bar: Bar,
  candidates: string[],
  chosen: number,
  barEmission: number[],
  changePenalty: number,
): [number, number] {
  const middle = (bar.start + bar.end) / 2
  const first = scoreBar(track, bar.start, middle, candidates)
  const second = scoreBar(track, middle, bar.end, candidates)

  const firstBest = first.indexOf(Math.max(...first))
  const secondBest = second.indexOf(Math.max(...second))

  if (firstBest === secondBest) return [chosen, chosen]

  // Compare MEANS, not sums, and require a real margin.
  //
  // The old test was `first + second - penalty > 2 * barEmission`. Each half
  // is scored over fewer notes than the whole bar, so a half-bar score is
  // systematically higher than a full-bar one - the sum beat twice the bar
  // score by construction, and the split fired on half of all bars whatever
  // the penalty was set to. Raising the penalty only pushed the whole chart
  // toward one chord instead.
  //
  // Averaging the halves removes that bias, and the margin is what a mid-bar
  // change now has to earn: the two halves must genuinely explain the bar
  // better than one chord does, not merely tie.
  const halfMean = (first[firstBest] + second[secondBest]) / 2
  const penalty = changePenalty * SPLIT_PENALTY_SCALE
  return halfMean - penalty > barEmission[chosen]
    ? [firstBest, secondBest]
    : [chosen, chosen]
}

/** Merge consecutive identical chords into spans. */
function toSpans(
  halves: [number, number][],
  bars: Bar[],
  candidates: string[],
  grid: BeatGrid,
): ChordSpan[] {
  const halfBeats = grid.beatsPerBar / 2
  const flat: { symbol: string; startBeat: number; lengthBeats: number }[] = []

  halves.forEach(([firstHalf, secondHalf], index) => {
    const startBeat = bars[index].startBeat
    flat.push({
      symbol: candidates[firstHalf],
      startBeat,
      lengthBeats: halfBeats,
    })
    flat.push({
      symbol: candidates[secondHalf],
      startBeat: startBeat + halfBeats,
      lengthBeats: halfBeats,
    })
  })

  const spans: ChordSpan[] = []
  for (const piece of flat) {
    const previous = spans[spans.length - 1]
    if (previous && previous.symbol === piece.symbol) {
      previous.lengthBeats += piece.lengthBeats
      continue
    }
    spans.push({
      id: `span-${piece.startBeat}`,
      symbol: piece.symbol,
      startBeat: piece.startBeat,
      lengthBeats: piece.lengthBeats,
      confidence: null,
      edited: false,
    })
  }

  return spans
}
