import type { GuitarPlayer, StrumDirection } from './guitar'
import { audioLog } from './log'

/**
 * A strum pattern over one bar of 4/4, in eighth notes.
 *
 * The classic folk pattern: D - D U - U D U. Rests matter as much as hits;
 * a strum on every eighth sounds mechanical.
 */
const PATTERN: (StrumDirection | null)[] = [
  'down', // 1
  null, //   &
  'down', //  2
  'up', //   &
  null, //   3
  'up', //   &
  'down', //  4
  'up', //   &
]

/** Accent the downbeats so the bar has a pulse. */
const ACCENT = [1.0, 0, 0.82, 0.68, 0, 0.66, 0.88, 0.68]

/**
 * Drives a repeating strum pattern against the audio clock.
 *
 * Scheduling is the standard Web Audio lookahead loop: a timer wakes
 * periodically and schedules every beat falling inside the next window, at
 * exact `AudioContext` times. The timer being imprecise does not matter, because
 * it only decides *when we schedule*, never when a note sounds.
 */
export class Strummer {
  private readonly guitar: GuitarPlayer
  private readonly context: AudioContext

  private timer: ReturnType<typeof setInterval> | null = null
  /** Audio time of the next eighth note to schedule. */
  private nextNoteTime = 0
  private step = 0
  private chord: string | null = null

  /** Beats per minute. */
  private tempo = 96

  /** How far ahead to schedule, and how often to check. */
  private static readonly LOOKAHEAD = 0.12
  private static readonly TICK_MS = 25

  constructor(guitar: GuitarPlayer, context: AudioContext) {
    this.guitar = guitar
    this.context = context
  }

  get playing(): boolean {
    return this.timer !== null
  }

  get tempoBpm(): number {
    return this.tempo
  }

  setTempo(bpm: number): void {
    // Move toward the detected tempo rather than snapping, so a single odd
    // onset cannot lurch the accompaniment.
    const target = Math.max(50, Math.min(180, bpm))
    this.tempo = Math.round(this.tempo * 0.8 + target * 0.2)
  }

  /**
   * Set the chord to strum. Takes effect on the next beat rather than
   * interrupting the current one, so changes stay in time.
   */
  setChord(symbol: string | null): void {
    this.chord = symbol
  }

  start(): void {
    if (this.timer) return
    // Start on the next beat boundary, not mid-pattern.
    this.step = 0
    this.nextNoteTime = this.context.currentTime + 0.08
    this.timer = setInterval(() => this.schedule(), Strummer.TICK_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Seconds per eighth note at the current tempo. */
  private get eighthDuration(): number {
    return 30 / this.tempo
  }

  private schedule(): void {
    const horizon = this.context.currentTime + Strummer.LOOKAHEAD

    while (this.nextNoteTime < horizon) {
      const direction = PATTERN[this.step]
      const accent = ACCENT[this.step]

      if (direction && this.chord && accent > 0) {
        const velocity = Math.round(92 * accent)
        this.guitar.strum(this.chord, {
          at: this.nextNoteTime,
          direction,
          velocity,
          // Ring into the next beat so the chord sustains rather than clips.
          duration: this.eighthDuration * 2.4,
        })
        audioLog.strum({
          t: Number(this.nextNoteTime.toFixed(3)),
          chord: this.chord,
          direction,
          velocity,
          tempo: this.tempo,
        })
      }

      this.nextNoteTime += this.eighthDuration
      this.step = (this.step + 1) % PATTERN.length
    }
  }
}
