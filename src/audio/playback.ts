import type { BeatGrid, ChordChart } from '../analysis/types'
import { GuitarPlayer, type StrumDirection } from './guitar'

/**
 * Strum pattern over one bar of 4/4, in eighth notes.
 *
 * The same folk pattern the live strummer uses: rests carry as much of the feel
 * as the hits do.
 */
const PATTERN: (StrumDirection | null)[] = [
  'down', null, 'down', 'up', null, 'up', 'down', 'up',
]
const ACCENT = [1, 0, 0.82, 0.68, 0, 0.66, 0.88, 0.68]

/** How far ahead to schedule, and how often to wake and top it up. */
const LOOKAHEAD = 0.25
const TICK_MS = 50

/**
 * Plays a finished chord chart.
 *
 * Unlike the live `Strummer`, which decides what to play as it goes, this reads
 * from a chart that is already complete. Every strum is scheduled at an absolute
 * `AudioContext` time, so the backing track keeps perfect time regardless of
 * what the main thread is doing - and there is no microphone open, so nothing
 * can feed back into it.
 */
export class ChartPlayer {
  private readonly context: AudioContext
  private readonly guitar: GuitarPlayer
  private timer: ReturnType<typeof setInterval> | null = null

  private chart: ChordChart = { spans: [] }
  private grid: BeatGrid | null = null

  /** AudioContext time corresponding to song position zero. */
  private startedAt = 0
  /** Index of the next eighth-note step to schedule. */
  private step = 0
  private onEnd: (() => void) | null = null

  constructor(context: AudioContext, guitar: GuitarPlayer) {
    this.context = context
    this.guitar = guitar
  }

  get playing(): boolean {
    return this.timer !== null
  }

  /** Song position in seconds, for the playhead. */
  get position(): number {
    if (!this.timer) return 0
    return Math.max(0, this.context.currentTime - this.startedAt)
  }

  load(chart: ChordChart, grid: BeatGrid): void {
    this.chart = chart
    this.grid = grid
  }

  start(onEnd?: () => void): void {
    if (this.timer || !this.grid) return

    this.onEnd = onEnd ?? null
    this.step = 0
    // A beat of run-up, so playback does not begin mid-strum.
    this.startedAt = this.context.currentTime + 0.3
    this.timer = setInterval(() => this.schedule(), TICK_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.guitar.stop()
  }

  /** Seconds per eighth note. */
  private get eighth(): number {
    return this.grid ? 30 / this.grid.bpm : 0.3
  }

  private schedule(): void {
    const grid = this.grid
    if (!grid) return

    const horizon = this.context.currentTime + LOOKAHEAD
    const duration = grid.beats.length * (60 / grid.bpm)

    while (this.startedAt + this.step * this.eighth < horizon) {
      const at = this.startedAt + this.step * this.eighth

      if (this.position > duration + 1) {
        this.stop()
        this.onEnd?.()
        return
      }

      const direction = PATTERN[this.step % PATTERN.length]
      const accent = ACCENT[this.step % ACCENT.length]
      // Which beat of the song this step falls on.
      const beat = (this.step * this.eighth) / (60 / grid.bpm)
      const chord = chordAtBeat(this.chart, beat)

      if (direction && chord && accent > 0) {
        this.guitar.strum(chord, {
          at,
          direction,
          velocity: Math.round(92 * accent),
          duration: this.eighth * 2.4,
        })
      }

      this.step++
    }
  }
}

/** The chord sounding at a given beat position. */
export function chordAtBeat(chart: ChordChart, beat: number): string | null {
  for (const span of chart.spans) {
    if (beat >= span.startBeat && beat < span.startBeat + span.lengthBeats) {
      return span.symbol
    }
  }
  return null
}
