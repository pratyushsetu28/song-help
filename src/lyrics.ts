/**
 * Timing for lyrics the user supplies themselves.
 *
 * The app never sources words: it only spaces text the singer pasted across the
 * beat grid it already detected. Lines are distributed evenly over the bars,
 * which is crude but honest - without a forced-alignment model there is no way
 * to know which syllable landed on which beat, and pretending otherwise would
 * put the highlight confidently in the wrong place.
 */
import type { BeatGrid } from './analysis/types'

export interface LyricLine {
  id: string
  text: string
  /** Beat this line starts on. */
  startBeat: number
  lengthBeats: number
}

/** Split pasted text into lines, dropping blanks and trimming stray space. */
export function parseLyrics(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/**
 * Spread lines evenly across the song's bars.
 *
 * Aligning to bars rather than raw beats means a line change lands where the
 * harmony changes, which is where a singer expects it.
 */
export function timeLyrics(lines: string[], grid: BeatGrid): LyricLine[] {
  if (lines.length === 0) return []

  const totalBeats = grid.beats.length
  const barBeats = grid.beatsPerBar
  const bars = Math.max(1, Math.floor(totalBeats / barBeats))

  // At least one bar per line; more when the song is long enough to afford it.
  const barsPerLine = Math.max(1, Math.round(bars / lines.length))

  return lines.map((text, index) => ({
    id: `lyric-${index}`,
    text,
    startBeat: index * barsPerLine * barBeats,
    lengthBeats: barsPerLine * barBeats,
  }))
}

/** The line that should be lit at a given beat, and the ones around it. */
export function lineAtBeat(
  lines: LyricLine[],
  beat: number,
): { current: LyricLine | null; index: number } {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (beat >= line.startBeat && beat < line.startBeat + line.lengthBeats) {
      return { current: line, index: i }
    }
  }
  return { current: null, index: -1 }
}
