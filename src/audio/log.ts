/**
 * Diagnostic log for tuning the audio pipeline.
 *
 * We are picking thresholds and timings by ear, so the useful thing is a record
 * of what the engine actually saw and played. Everything is kept in a ring
 * buffer in memory and can be dumped to JSON from the console:
 *
 *   copy(__guitarbuddy.dump())     // in Chrome devtools
 *   __guitarbuddy.summary()        // quick readout
 *
 * Enable with `?debug` in the URL, or `__guitarbuddy.enable()`.
 */

export interface PitchSample {
  t: number
  hz: number
  midi: number
  cents: number
  clarity: number
  rms: number
}

export interface ChordEvent {
  t: number
  chord: string
  key: string
  /** MIDI note that triggered the choice. */
  midi: number
}

export interface StrumEvent {
  t: number
  chord: string
  direction: string
  velocity: number
  tempo: number
}

const LIMIT = 4000

class AudioLog {
  enabled = false

  pitches: PitchSample[] = []
  chords: ChordEvent[] = []
  strums: StrumEvent[] = []
  /** Frames seen vs frames that yielded a confident pitch. */
  frames = 0
  voiced = 0

  enable() {
    this.enabled = true
    return 'logging on'
  }

  disable() {
    this.enabled = false
    return 'logging off'
  }

  clear() {
    this.pitches = []
    this.chords = []
    this.strums = []
    this.frames = 0
    this.voiced = 0
    return 'cleared'
  }

  pitch(sample: PitchSample) {
    if (!this.enabled) return
    push(this.pitches, sample)
  }

  chord(event: ChordEvent) {
    if (!this.enabled) return
    push(this.chords, event)
  }

  strum(event: StrumEvent) {
    if (!this.enabled) return
    push(this.strums, event)
  }

  /**
   * Ship what we have to the dev server, which appends it to
   * `logs/session.jsonl`. Called periodically while running so the log is
   * useful without the user having to copy anything out of the console.
   */
  flush(reason: string): void {
    if (!this.enabled) return
    if (!this.pitches.length && !this.chords.length && !this.strums.length) {
      return
    }

    const payload = JSON.stringify({
      at: new Date().toISOString(),
      reason,
      frames: this.frames,
      voiced: this.voiced,
      summary: this.summary(),
      pitches: this.pitches,
      chords: this.chords,
      strums: this.strums,
    })

    // keepalive so a flush on page-hide still goes out.
    void fetch('/__audio-log', {
      method: 'POST',
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Logging must never break playback.
    })

    this.pitches = []
    this.chords = []
    this.strums = []
  }

  /** Everything captured, as JSON, for pasting back into a conversation. */
  dump(): string {
    return JSON.stringify(
      {
        frames: this.frames,
        voiced: this.voiced,
        pitches: this.pitches,
        chords: this.chords,
        strums: this.strums,
      },
      null,
      2,
    )
  }

  /** Human-readable readout of the things we are currently tuning. */
  summary(): string {
    const lines: string[] = []
    const voicedPct = this.frames
      ? ((this.voiced / this.frames) * 100).toFixed(1)
      : '0'
    lines.push(`frames: ${this.frames}  voiced: ${this.voiced} (${voicedPct}%)`)

    if (this.pitches.length) {
      const clarity = this.pitches.map((p) => p.clarity)
      const rms = this.pitches.map((p) => p.rms)
      const offPitch = this.pitches.filter((p) => Math.abs(p.cents) > 25).length
      lines.push(
        `clarity: min ${min(clarity).toFixed(2)} median ${median(clarity).toFixed(2)}`,
      )
      lines.push(
        `rms:     min ${min(rms).toFixed(4)} median ${median(rms).toFixed(4)} max ${max(rms).toFixed(4)}`,
      )
      lines.push(
        `off-pitch (>25c): ${offPitch}/${this.pitches.length}`,
      )
    }

    if (this.chords.length) {
      const gaps = this.chords
        .slice(1)
        .map((c, i) => c.t - this.chords[i].t)
      lines.push(
        `chord changes: ${this.chords.length}` +
          (gaps.length
            ? `  median gap ${median(gaps).toFixed(2)}s  min ${min(gaps).toFixed(2)}s`
            : ''),
      )
      lines.push(`  sequence: ${this.chords.map((c) => c.chord).join(' ')}`)
    }

    if (this.strums.length) {
      const tempos = this.strums.map((s) => s.tempo)
      lines.push(
        `strums: ${this.strums.length}  tempo ${min(tempos)}-${max(tempos)} BPM`,
      )
    }

    return lines.join('\n')
  }
}

function push<T>(list: T[], item: T) {
  list.push(item)
  if (list.length > LIMIT) list.shift()
}

const min = (xs: number[]) => xs.reduce((a, b) => Math.min(a, b), Infinity)
const max = (xs: number[]) => xs.reduce((a, b) => Math.max(a, b), -Infinity)

function median(xs: number[]): number {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

export const audioLog = new AudioLog()

if (typeof window !== 'undefined') {
  if (new URLSearchParams(window.location.search).has('debug')) {
    audioLog.enabled = true

    // Send batches to the dev server as they accumulate, and once more on the
    // way out, so a session is captured without the user copying anything.
    setInterval(() => audioLog.flush('interval'), 5000)
    window.addEventListener('pagehide', () => audioLog.flush('pagehide'))
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') audioLog.flush('hidden')
    })
  }
  ;(window as unknown as Record<string, unknown>).__guitarbuddy = audioLog
}
