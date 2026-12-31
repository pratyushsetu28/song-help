import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { analyzeRecording, reanalyzeChart } from './analysis/analyze'
import { logAnalysis } from './analysis/log'
import type { AnalysisResult, ChordSpan } from './analysis/types'
import { GuitarPlayer } from './audio/guitar'
import { ChartPlayer } from './audio/playback'
import { Recorder, type Recording } from './audio/recorder'
import { parseLyrics, timeLyrics, type LyricLine } from './lyrics'

export type Screen = 'idle' | 'recording' | 'analysing' | 'review' | 'singing'

export interface SessionHandle {
  screen: Screen
  error: string | null
  /** Input level while the microphone is open, 0-1ish. */
  level: number
  /** Live sung pitch as a MIDI note, or null in silence. */
  midi: number | null
  /** True while the microphone is open for live visuals, before recording. */
  listening: boolean
  /** The singer's own lyrics, as pasted. The app never supplies words. */
  lyrics: string
  setLyrics: (text: string) => void
  /** Those lines spaced across the beat grid, for the sing-along view. */
  lyricLines: LyricLine[]
  /** Open the microphone for live visuals. Needs a user gesture. */
  listen: () => Promise<void>
  elapsed: number
  progress: { stage: string; fraction: number }
  result: AnalysisResult | null
  /** Song position in seconds during sing-along. */
  position: number
  startRecording: () => Promise<void>
  stopRecording: () => Promise<void>
  editChord: (spanId: string, symbol: string) => void
  setKey: (key: AnalysisResult['key']) => void
  setTempo: (bpm: number) => void
  sing: () => Promise<void>
  stopSinging: () => void
  reset: () => void
}

export function useSession(): SessionHandle {
  const recorder = useMemo(() => new Recorder(), [])
  const [screen, setScreen] = useState<Screen>('idle')
  const [error, setError] = useState<string | null>(null)
  const [level, setLevel] = useState(0)
  /** Live sung pitch, for the visuals. Null in silence. */
  const [midi, setMidi] = useState<number | null>(null)
  /** True once the microphone is open for live visuals, before recording. */
  const [listening, setListening] = useState(false)
  /** Lyrics the singer pasted in. The app supplies the timing, never the words. */
  const [lyrics, setLyrics] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [progress, setProgress] = useState({ stage: '', fraction: 0 })
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [position, setPosition] = useState(0)

  const recordingRef = useRef<Recording | null>(null)
  const playerRef = useRef<ChartPlayer | null>(null)
  const contextRef = useRef<AudioContext | null>(null)

  useEffect(() => {
    recorder.onLevel((rms, note) => {
      setLevel(rms)
      setMidi(note)
    })
    return () => recorder.onLevel(null)
  }, [recorder])

  /**
   * Open the microphone while idle, without keeping the audio.
   *
   * The water should answer the moment you make a sound, not only once you
   * have committed to a take. Browsers will not open a microphone without a
   * user gesture, so this cannot run on load - it starts after the first
   * interaction and is torn down the instant a real recording begins.
   */
  const listen = useCallback(async () => {
    if (recorder.recording) return
    try {
      await recorder.start()
      setListening(true)
    } catch {
      // Permission refused: the app still works, the water just stays still.
      setListening(false)
    }
  }, [recorder])

  // Elapsed timer while recording.
  useEffect(() => {
    if (screen !== 'recording') return
    const started = Date.now()
    const id = setInterval(() => setElapsed((Date.now() - started) / 1000), 100)
    return () => clearInterval(id)
  }, [screen])

  // Playhead while singing along.
  useEffect(() => {
    if (screen !== 'singing') return
    let frame = 0
    const tick = () => {
      setPosition(playerRef.current?.position ?? 0)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [screen])

  useEffect(() => {
    return () => {
      playerRef.current?.stop()
      void contextRef.current?.close()
      if (recorder.recording) void recorder.cancel()
    }
  }, [recorder])

  const startRecording = useCallback(async () => {
    setError(null)
    setElapsed(0)
    try {
      await recorder.start()
      setScreen('recording')
    } catch (cause) {
      setError(describeError(cause))
    }
  }, [recorder])

  const stopRecording = useCallback(async () => {
    const recording = await recorder.stop()
    setLevel(0)
    recordingRef.current = recording

    if (recording.duration < 3) {
      setError('That was very short. Try singing for a few seconds.')
      setScreen('idle')
      return
    }

    setScreen('analysing')
    setProgress({ stage: 'Listening back', fraction: 0 })

    // Yield so the analysing screen paints before the main thread is busy.
    await new Promise((resolve) => setTimeout(resolve, 50))

    const analysis = analyzeRecording(
      recording.samples,
      recording.sampleRate,
      (stage, fraction) => setProgress({ stage, fraction }),
    )

    if (!analysis || analysis.chart.spans.length === 0) {
      setError('I could not hear enough singing to work with. Try again?')
      setScreen('idle')
      return
    }

    // Record what the analyser decided, so a take can be judged afterwards
    // against what was actually sung rather than from memory.
    logAnalysis(analysis)

    setResult(analysis)
    setScreen('review')
  }, [recorder])

  const editChord = useCallback((spanId: string, symbol: string) => {
    setResult((current) => {
      if (!current) return current
      const spans: ChordSpan[] = current.chart.spans.map((span) =>
        span.id === spanId ? { ...span, symbol, edited: true } : span,
      )
      return { ...current, chart: { spans } }
    })
  }, [])

  const setKey = useCallback((key: AnalysisResult['key']) => {
    setResult((current) => (current ? reanalyzeChart(current, { key }) : current))
  }, [])

  const setTempo = useCallback((bpm: number) => {
    setResult((current) => (current ? reanalyzeChart(current, { bpm }) : current))
  }, [])

  const sing = useCallback(async () => {
    if (!result) return
    setError(null)

    try {
      const context = contextRef.current ?? new AudioContext()
      contextRef.current = context
      await context.resume()

      const guitar = new GuitarPlayer(context)
      await guitar.load()

      const player = new ChartPlayer(context, guitar)
      player.load(result.chart, result.grid)
      playerRef.current = player

      setScreen('singing')
      player.start(() => setScreen('review'))
    } catch (cause) {
      setError(describeError(cause))
    }
  }, [result])

  const stopSinging = useCallback(() => {
    playerRef.current?.stop()
    setScreen('review')
  }, [])

  /**
   * The pasted lines spaced across the detected beat grid.
   *
   * Recomputed whenever the text or the tempo changes, so correcting the tempo
   * on the review screen re-times the words for free.
   */
  const lyricLines = useMemo(() => {
    if (!result || !lyrics.trim()) return []
    return timeLyrics(parseLyrics(lyrics), result.grid)
  }, [lyrics, result])

  const reset = useCallback(() => {
    playerRef.current?.stop()
    setResult(null)
    setError(null)
    setScreen('idle')
  }, [])

  return {
    screen,
    error,
    level,
    midi,
    listening,
    listen,
    lyrics,
    setLyrics,
    lyricLines,
    elapsed,
    progress,
    result,
    position,
    startRecording,
    stopRecording,
    editChord,
    setKey,
    setTempo,
    sing,
    stopSinging,
    reset,
  }
}

function describeError(cause: unknown): string {
  if (cause instanceof DOMException) {
    if (cause.name === 'NotAllowedError') {
      return 'Microphone access was blocked. Allow it in your browser settings and try again.'
    }
    if (cause.name === 'NotFoundError') {
      return 'No microphone found. Connect one and try again.'
    }
  }
  return cause instanceof Error ? cause.message : 'Something went wrong.'
}
