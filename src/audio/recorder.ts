/**
 * Captures the microphone to a single Float32Array.
 *
 * Nothing plays while this runs. That is the whole point of the record-first
 * design: with no accompaniment leaking into the microphone, the recording is
 * as clean as the studio takes the analysis pipeline scores 98.9% on, instead
 * of the 20% voiced rate a speaker session produces.
 */
import { PitchDetector } from 'pitchy'
import {
  FRAME_SIZE,
  MAX_MIDI,
  MIN_CLARITY,
  MIN_MIDI,
  SILENCE_RMS,
} from './constants'
import { frequencyToMidi } from './theory'

export interface Recording {
  samples: Float32Array
  sampleRate: number
  duration: number
}

/** Level and, when a confident pitch is present, the note being sung. */
export type LevelListener = (rms: number, midi: number | null) => void

export class Recorder {
  private context: AudioContext | null = null
  private stream: MediaStream | null = null
  private worklet: AudioWorkletNode | null = null
  private blocks: Float32Array[] = []
  private total = 0
  private levelListener: LevelListener | null = null
  private detector: PitchDetector<Float32Array> | null = null
  /** Cached from the context, so pitch detection does not reach for it. */
  private sampleRate = 48000

  get recording(): boolean {
    return this.context !== null
  }

  /** Called with a rough input level so the UI can show a meter. */
  onLevel(listener: LevelListener | null): void {
    this.levelListener = listener
  }

  /**
   * Begin recording. Must be called from a user gesture - iOS Safari will not
   * open an AudioContext otherwise.
   */
  async start(): Promise<void> {
    if (this.context) return

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        // Every one of these would fight the pitch detector.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })

    const context = new AudioContext({ latencyHint: 'interactive' })
    await context.resume()
    await context.audioWorklet.addModule('/worklets/recorder.js')

    const source = context.createMediaStreamSource(stream)
    const worklet = new AudioWorkletNode(context, 'recorder-processor')
    source.connect(worklet)

    // The worklet produces no output, but some browsers suspend nodes that
    // cannot reach the destination, so route it through a silent gain.
    const sink = context.createGain()
    sink.gain.value = 0
    worklet.connect(sink).connect(context.destination)

    this.blocks = []
    this.total = 0

    worklet.port.onmessage = (event) => {
      if (event.data?.type !== 'block') return
      const samples = event.data.samples as Float32Array
      this.blocks.push(samples)
      this.total += samples.length
      this.reportLevel(samples)
    }

    this.context = context
    this.stream = stream
    this.worklet = worklet
    this.sampleRate = context.sampleRate
  }

  /** Stop recording and return everything captured. */
  async stop(): Promise<Recording> {
    const context = this.context
    const worklet = this.worklet
    if (!context || !worklet) {
      return { samples: new Float32Array(0), sampleRate: 48000, duration: 0 }
    }

    // Ask the worklet for its partial block before tearing anything down, or
    // the last half-second of singing is lost.
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 200)
      const previous = worklet.port.onmessage
      worklet.port.onmessage = (event) => {
        previous?.call(worklet.port, event)
        if (event.data?.type === 'done') {
          clearTimeout(timeout)
          resolve()
        }
      }
      worklet.port.postMessage({ type: 'stop' })
    })

    const sampleRate = context.sampleRate
    const samples = this.concatenate()

    worklet.disconnect()
    this.stream?.getTracks().forEach((track) => track.stop())
    await context.close()

    this.context = null
    this.stream = null
    this.worklet = null
    this.blocks = []
    this.total = 0

    return { samples, sampleRate, duration: samples.length / sampleRate }
  }

  /** Abandon the take without returning it. */
  async cancel(): Promise<void> {
    await this.stop()
  }

  private concatenate(): Float32Array {
    const samples = new Float32Array(this.total)
    let offset = 0
    for (const block of this.blocks) {
      samples.set(block, offset)
      offset += block.length
    }
    return samples
  }

  private reportLevel(block: Float32Array): void {
    if (!this.levelListener) return

    // Sample sparsely: a level meter needs a number, not an exact one.
    let sumSquares = 0
    const step = Math.max(1, Math.floor(block.length / 512))
    let count = 0
    for (let i = 0; i < block.length; i += step) {
      sumSquares += block[i] * block[i]
      count++
    }

    const rms = Math.sqrt(sumSquares / Math.max(1, count))
    this.levelListener(rms, this.detectPitch(block, rms))
  }

  /**
   * Detect the sung pitch of a block, for live visual feedback.
   *
   * Separate from the offline analysis pass, which re-derives everything from
   * the finished recording. This one exists purely so the visuals can respond
   * while singing, so it runs on the last analysis window of each block rather
   * than every frame - the eye cannot see faster than that, and the offline
   * pass remains the authority on what was actually sung.
   */
  private detectPitch(block: Float32Array, rms: number): number | null {
    if (rms < SILENCE_RMS || block.length < FRAME_SIZE) return null

    if (!this.detector) {
      this.detector = PitchDetector.forFloat32Array(FRAME_SIZE)
    }

    const window = block.subarray(block.length - FRAME_SIZE)
    const [hz, clarity] = this.detector.findPitch(window, this.sampleRate)
    if (hz <= 0 || clarity < MIN_CLARITY) return null

    const midi = frequencyToMidi(hz)
    return midi < MIN_MIDI || midi > MAX_MIDI ? null : midi
  }
}
