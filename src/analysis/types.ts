import type { KeyEstimate } from '../audio/theory'

/**
 * One analysis frame. Times are seconds from the start of the recording.
 *
 * Failed frames are kept with `midi: null` rather than dropped: the onset
 * envelope needs continuous RMS, and syllable onsets often land on exactly the
 * unvoiced consonants that fail pitch detection.
 */
export interface PitchFrame {
  time: number
  /** Fractional MIDI, or null when the frame failed the detection gates. */
  midi: number | null
  clarity: number
  rms: number
}

export interface PitchTrack {
  frames: PitchFrame[]
  /** Seconds between frames: HOP_SIZE / sampleRate. */
  hopSeconds: number
  sampleRate: number
  duration: number
}

export interface BeatGrid {
  bpm: number
  /** Beat times in seconds, ascending, spanning the whole recording. */
  beats: number[]
  /** Index into `beats` of the first downbeat. */
  firstDownbeat: number
  beatsPerBar: number
  /**
   * 0-1, how sharply the chosen phase beat the alternatives. A flat score means
   * the singer had no clear pulse, and the UI should say so rather than assert
   * a grid they never played to.
   */
  confidence: number
  /**
   * Runner-up tempos, strongest first. Half and double time are the usual
   * alternatives, so the UI can offer them as one-tap corrections.
   */
  candidates: { bpm: number; strength: number }[]
}

/**
 * One chord in the chart.
 *
 * Positions are in beats, not seconds, so changing the tempo rescales the whole
 * chart for free; playback maps a beat index through `BeatGrid.beats`.
 */
export interface ChordSpan {
  id: string
  symbol: string
  startBeat: number
  lengthBeats: number
  /** Emission score from segmentation, or null once the user has edited it. */
  confidence: number | null
  /** User-corrected. Re-analysis must pin these rather than overwrite them. */
  edited: boolean
}

export interface ChordChart {
  spans: ChordSpan[]
}

export interface AnalysisDiagnostics {
  voicedFrames: number
  totalFrames: number
  /**
   * The runner-up key. Relative major and minor are genuinely inseparable from
   * note content, so the UI offers this as a one-tap correction instead of
   * pretending the winner is certain.
   */
  keyAlternative: { key: KeyEstimate; score: number } | null
  tempoCandidates: { bpm: number; strength: number }[]
}

export interface AnalysisResult {
  version: 1
  duration: number
  key: KeyEstimate
  grid: BeatGrid
  chart: ChordChart
  pitchTrack: PitchTrack
  diagnostics: AnalysisDiagnostics
}
