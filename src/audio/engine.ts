import { PitchDetector } from 'pitchy'
import { GuitarPlayer } from './guitar'
import { Strummer } from './strummer'
import { TempoTracker } from './tempo'
import { audioLog } from './log'
import { voiceChord } from './guitar'
import {
  MAX_MIDI,
  MIN_CLARITY,
  MIN_MIDI,
  SILENCE_RMS,
} from './constants'
import {
  centsOffset,
  chordForNote,
  estimateKey,
  frequencyToMidi,
  midiToName,
  scoreKey,
  type KeyEstimate,
} from './theory'

/**
 * Pitch-class histogram decay per frame, so the key tracks recent singing.
 *
 * At ~47 frames/second this halves the weight of what we heard roughly every
 * four seconds. Slow enough to be stable within a phrase, fast enough that
 * the engine follows the singer when they move rather than locking to whatever
 * it decided first.
 */
const HISTOGRAM_DECAY = 0.9965
/**
 * Evidence needed before we first commit to a key. Kept low so accompaniment
 * starts within a note or two; the estimate keeps refining afterwards.
 */
const MIN_HISTOGRAM_WEIGHT = 4
/**
 * How much better a competing key must score before we switch to it. Relative
 * major and minor share every note, so their scores sit close together and a
 * bare comparison flips between them on noise.
 */
const KEY_SWITCH_MARGIN = 0.15

/**
 * What the engine is doing right now.
 *
 * `listening` is a deliberate warm-up: a musician asked to join in does not
 * play on the first note, they work out the key and the pulse first. Coming in
 * early is what made the accompaniment feel like it was guessing.
 */
export type Phase = 'idle' | 'listening' | 'playing'

export interface EngineState {
  phase: Phase
  /** Detected fundamental in Hz, or null during silence. */
  frequency: number | null
  note: string | null
  cents: number
  level: number
  key: KeyEstimate | null
  chord: string | null
  /** Tempo the accompaniment is strumming at, in BPM. */
  tempo: number
  /** 0-1 progress through the listening phase, for the UI. */
  ready: number
}

export type EngineListener = (state: EngineState) => void

const IDLE_STATE: EngineState = {
  phase: 'idle',
  frequency: null,
  note: null,
  cents: 0,
  level: 0,
  key: null,
  chord: null,
  tempo: 0,
  ready: 0,
}

/**
 * Owns the whole live path: microphone, analysis worklet, pitch detection,
 * key tracking and the guitar.
 *
 * Analysis runs off frames posted by the worklet rather than a render loop, so
 * detection rate is tied to audio time, not frame rate.
 */
export class AccompanimentEngine {
  private context: AudioContext | null = null
  private stream: MediaStream | null = null
  private worklet: AudioWorkletNode | null = null
  private guitar: GuitarPlayer | null = null
  private strummer: Strummer | null = null
  private tempoTracker = new TempoTracker()
  private detector: PitchDetector<Float32Array> | null = null
  private detectorBuffer: Float32Array | null = null

  private histogram = new Array<number>(12).fill(0)
  private state: EngineState = { ...IDLE_STATE }
  private listeners = new Set<EngineListener>()

  /** Chord currently being strummed, and when we last changed it. */
  private currentChord: string | null = null
  private lastChordChange = 0
  /**
   * Minimum seconds between chord changes. Long enough that the harmony does
   * not chase every passing note, short enough to follow a melody. The first
   * chord is exempt so accompaniment starts as soon as we have a key.
   */
  private chordHoldTime = 0.9

  /** Chord being considered, and how many frames have agreed on it. */
  private candidateChord: string | null = null
  private candidateVotes = 0
  /** Frames of agreement before the harmony actually moves (~0.2s). */
  private static readonly VOTES_TO_CHANGE = 10

  /**
   * On a speaker the guitar leaks back into the microphone. Since the strumming
   * is now continuous we cannot simply gate analysis around it, so instead we
   * require a louder signal before trusting a frame: the singer is close to the
   * mic and the leaked guitar is not.
   */
  private usingHeadphones = false

  /**
   * Listening phase: we wait until we have actually heard enough singing to
   * commit to a key and a pulse, rather than starting on a timer. Counted in
   * voiced frames so silence does not advance it.
   */
  private phase: Phase = 'idle'
  private voicedFrames = 0
  /**
   * Voiced frames before we come in, at ~47 frames/second. Deliberately short:
   * a longer count-in reads as the app being broken, and the key keeps
   * refining after we start anyway.
   */
  private static readonly FRAMES_TO_COMMIT = 40

  /**
   * Audio time of the last frame in which we actually heard the singer.
   * An accompanist stops when the singer stops; playing on regardless is what
   * makes it feel deaf.
   */
  /** Last accepted pitch, used to catch octave errors. */
  private recentMidi: number | null = null
  /** Consecutive octave-jump readings, to tell a glitch from a real leap. */
  private octaveJumps = 0

  private lastVoiceAt = 0
  /**
   * Silence this long ends the accompaniment. It has to comfortably outlast
   * the gaps between words and the breath at the end of a phrase, or the
   * guitar drops out mid-song; only a real stop should stop it.
   */
  private static readonly SILENCE_BEFORE_STOP = 4.5

  /** True when output is going somewhere the mic can hear. */
  get feedbackRisk(): boolean {
    return this.running && !this.usingHeadphones
  }

  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => this.listeners.delete(listener)
  }

  get running(): boolean {
    return this.context !== null
  }

  /**
   * Start listening. Must be called from a user gesture handler — iOS Safari
   * will not let an AudioContext produce sound otherwise.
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
    await context.audioWorklet.addModule('/worklets/analyser.js')

    const source = context.createMediaStreamSource(stream)
    const worklet = new AudioWorkletNode(context, 'analyser-processor')
    source.connect(worklet)
    // The worklet has no output, but some browsers suspend nodes that aren't
    // reachable from the destination, so route it through a silent gain.
    const sink = context.createGain()
    sink.gain.value = 0
    worklet.connect(sink).connect(context.destination)

    worklet.port.onmessage = (event) => {
      if (event.data?.type === 'frame') this.onFrame(event.data)
    }

    const guitar = new GuitarPlayer(context)

    this.context = context
    this.stream = stream
    this.worklet = worklet
    this.guitar = guitar
    this.strummer = new Strummer(guitar, context)
    this.tempoTracker.reset()
    this.phase = 'listening'
    this.voicedFrames = 0

    await this.refreshOutputRoute()
    // Plugging headphones in or out mid-session changes the feedback picture.
    navigator.mediaDevices.addEventListener(
      'devicechange',
      this.handleDeviceChange,
    )

    // Soundfont loads in the background; singing works before it arrives.
    void guitar.load()
  }

  /**
   * iOS suspends the AudioContext when the page is backgrounded or the screen
   * locks, and it does not resume on its own. Call this when the page becomes
   * visible again.
   */
  async resume(): Promise<void> {
    if (this.context?.state === 'suspended') await this.context.resume()
  }

  private handleDeviceChange = () => {
    void this.refreshOutputRoute()
  }

  /**
   * Guess whether audio is going to headphones. There is no direct API for
   * this, but an output device that is not the built-in speaker is a good
   * enough proxy, and on iOS Safari (which exposes no output devices at all)
   * we assume the speaker and keep the feedback guard on.
   */
  private async refreshOutputRoute(): Promise<void> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const outputs = devices.filter((d) => d.kind === 'audiooutput')
      this.usingHeadphones = outputs.some((d) =>
        /headphone|headset|bluetooth|airpod/i.test(d.label),
      )
    } catch {
      this.usingHeadphones = false
    }

    // On a speaker the guitar competes with the singer for the microphone. The
    // logs showed it winning outright - every surviving frame landing during a
    // strum, none between - so it has to sit well back to stay audible without
    // deafening the analysis. On headphones nothing leaks and we play at full.
    this.guitar?.setVolume(this.usingHeadphones ? 1 : 0.22)
  }

  /** Stop listening and release the microphone. */
  async stop(): Promise<void> {
    navigator.mediaDevices?.removeEventListener(
      'devicechange',
      this.handleDeviceChange,
    )
    // Stop the scheduling loop before the context goes away.
    this.strummer?.stop()
    this.worklet?.port.postMessage({ type: 'stop' })
    this.worklet?.disconnect()
    this.guitar?.stop()
    this.stream?.getTracks().forEach((track) => track.stop())
    await this.context?.close()

    this.context = null
    this.stream = null
    this.worklet = null
    this.guitar = null
    this.strummer = null
    this.detector = null
    this.detectorBuffer = null
    this.tempoTracker.reset()
    this.histogram.fill(0)
    this.recentMidi = null
    this.octaveJumps = 0
    this.phase = 'idle'
    this.voicedFrames = 0
    this.currentChord = null
    this.lastChordChange = 0

    this.emit({ ...IDLE_STATE })
  }

  private onFrame(frame: { samples: Float32Array; rms: number; time: number }) {
    const context = this.context
    if (!context) return

    // Track the singer's pulse from note onsets. On speakers, stop once we are
    // playing: the loudest thing in the room is then our own strumming, so the
    // tracker would be measuring the guitar's rhythm and confirming whatever
    // tempo it already had. The logs showed it pinned at the default forever.
    const canHearSinger = this.usingHeadphones || this.phase !== 'playing'
    if (canHearSinger) {
      this.tempoTracker.observe(frame.rms, frame.time)
      const detected = this.tempoTracker.bpm
      if (detected && this.strummer) this.strummer.setTempo(detected)
    }

    // Unpitched sound at singing level keeps the accompaniment alive between
    // words - but only while we are not playing. Our own guitar sits well above
    // any loudness threshold, so once it starts, a level-based keepalive is
    // really the guitar holding the door open for itself, and the engine plays
    // forever to an empty room. While playing, only real pitch counts.
    if (this.phase !== 'playing' && frame.rms >= SILENCE_RMS * 2) {
      this.lastVoiceAt = frame.time
    }

    // One silence threshold, regardless of output route. Raising it on speakers
    // discarded 23% of real singing against the vocadito benchmark (versus 4%
    // here), which is most of the low voiced rate seen in live sessions. Guitar
    // leakage is handled where it belongs: by ducking the accompaniment and by
    // rejecting pitches in guitar register, not by going deaf to quiet singing.
    if (frame.rms < SILENCE_RMS) {
      this.decayHistogram()
      this.checkForSilence(frame.time)
      this.emit({ ...this.state, frequency: null, note: null, level: frame.rms })
      return
    }

    audioLog.frames++
    const { midi, clarity, hz } = this.detectPitch(
      frame.samples,
      context.sampleRate,
    )
    if (midi === null) {
      this.decayHistogram()
      this.checkForSilence(frame.time)
      this.emit({ ...this.state, frequency: null, note: null, level: frame.rms })
      return
    }
    // The logs show the engine locking onto the bass note of its own chord and
    // then confirming that chord forever. Ignore pitches that are exactly what
    // we are currently playing, unless they are up in singing register where
    // the guitar is quiet and the singer is not.
    if (this.soundsLikeOurGuitar(midi)) {
      this.decayHistogram()
      this.emit({ ...this.state, frequency: null, note: null, level: frame.rms })
      return
    }

    audioLog.voiced++
    this.voicedFrames++
    this.lastVoiceAt = frame.time

    // Weight the histogram by loudness: notes sung with conviction should
    // count more toward the key than passing ones.
    this.decayHistogram()
    this.histogram[((Math.round(midi) % 12) + 12) % 12] += frame.rms

    audioLog.pitch({
      t: Number(frame.time.toFixed(3)),
      hz: Number(hz.toFixed(2)),
      midi: Number(midi.toFixed(2)),
      cents: centsOffset(midi),
      clarity: Number(clarity.toFixed(3)),
      rms: Number(frame.rms.toFixed(4)),
    })

    const key = this.updateKey()
    const chord = key ? chordForNote(key, Math.round(midi)) : null

    if (chord && key) this.updateChord(chord, key, frame.time)

    this.emit({
      phase: this.phase,
      frequency: 440 * Math.pow(2, (midi - 69) / 12),
      note: midiToName(midi),
      cents: centsOffset(midi),
      level: frame.rms,
      key,
      // Nothing is sounding yet during the listening phase.
      chord: this.phase === 'playing' ? this.currentChord : null,
      tempo: this.phase === 'playing' ? (this.strummer?.tempoBpm ?? 0) : 0,
      ready: this.readiness,
    })
  }

  /**
   * Detect the fundamental. Returns the raw clarity alongside the result so
   * callers can log how often real singing misses the confidence gate.
   */
  private detectPitch(
    samples: Float32Array,
    sampleRate: number,
  ): { midi: number | null; clarity: number; hz: number } {
    if (!this.detector || this.detectorBuffer?.length !== samples.length) {
      this.detector = PitchDetector.forFloat32Array(samples.length)
      this.detectorBuffer = new Float32Array(samples.length)
    }

    const [hz, clarity] = this.detector.findPitch(samples, sampleRate)
    if (clarity < MIN_CLARITY || hz <= 0) return { midi: null, clarity, hz }

    const raw = frequencyToMidi(hz)
    if (raw < MIN_MIDI || raw > MAX_MIDI) return { midi: null, clarity, hz }

    const midi = this.correctOctave(raw)
    // Track the *raw* reading, not the corrected one. Anchoring to corrected
    // values let a single bad correction drag everything after it into the
    // wrong octave, which the logs showed as midi and hz disagreeing.
    this.recentMidi = raw
    return { midi, clarity, hz }
  }

  /**
   * Autocorrelation pitch detection is prone to octave errors: it reports half
   * or double the true frequency on individual frames, and the logs show it
   * flipping between them from one frame to the next while the singer holds a
   * steady note.
   *
   * A singer does not leap an octave and back in 20ms, so when a reading sits
   * exactly an octave from what we have been hearing, trust the history rather
   * than the frame.
   */
  private correctOctave(midi: number): number {
    // Anchoring to a median of recent pitch was tried here to catch sustained
    // runs of halvings, and measured worse: accuracy -0.88pp and octave errors
    // 0.84% -> 1.85% across the benchmark, with the second-worst track going
    // from 5% to 24%. A window wide enough to outlast a bad run also drags
    // correct readings toward wherever the singer previously sat.
    if (this.recentMidi === null) return midi

    const octaves = Math.round((midi - this.recentMidi) / 12)
    const isOctaveJump = octaves !== 0 && Math.abs(octaves) <= 2
    const corrected = midi - octaves * 12
    const snapsBack = Math.abs(corrected - this.recentMidi) < 2.5

    if (!isOctaveJump || !snapsBack) {
      this.octaveJumps = 0
      return midi
    }

    // A detector glitch lasts a frame or two; a singer who really jumped an
    // octave stays there. Count consecutive jumps and let a sustained one
    // through rather than pinning the melody to where it started.
    this.octaveJumps++
    if (this.octaveJumps >= 2) {
      // Two readings in a row at the new octave is a real move, not a glitch.
      // Harmony only depends on pitch class anyway, so erring toward trusting
      // the detector costs nothing and stops us fighting the singer.
      this.octaveJumps = 0
      return midi
    }

    return corrected
  }

  private decayHistogram() {
    for (let i = 0; i < 12; i++) this.histogram[i] *= HISTOGRAM_DECAY
  }

  private updateKey(): KeyEstimate | null {
    const weight = this.histogram.reduce((a, b) => a + b, 0)
    // Too little evidence so far — keep whatever we had.
    if (weight * 100 < MIN_HISTOGRAM_WEIGHT) return this.state.key

    const next = estimateKey(this.histogram)
    if (!next) return this.state.key

    const current = this.state.key
    if (!current) return next
    if (next.tonic === current.tonic && next.mode === current.mode) return next

    // The logs showed the key wandering every few seconds, most often between
    // a key and its relative minor, which share all seven notes and so score
    // almost identically: perturbing a typical histogram flips the winner on
    // 40% of trials. Only move when the new reading clearly beats the incumbent
    // *on the same evidence* - comparing against the confidence the incumbent
    // happened to have when it was chosen compares different histograms and
    // never fires.
    const incumbent = scoreKey(this.histogram, current)
    return next.confidence > incumbent + KEY_SWITCH_MARGIN ? next : current
  }

  /**
   * Hand the current chord to the strummer, which keeps a continuous rhythm
   * going underneath. We only gate how often the *harmony* may change; the
   * strumming itself never stops once we have come in.
   */
  private updateChord(chord: string, key: KeyEstimate, audioTime: number) {
    if (!this.guitar?.ready || !this.strummer) return

    // Still working out the key and the pulse. Track the chord silently so we
    // have something to play the instant we do come in.
    if (this.phase === 'listening') {
      this.currentChord = chord
      if (!this.readyToPlay(key)) return

      this.phase = 'playing'
      this.lastChordChange = audioTime
      this.strummer.setChord(chord)
      this.strummer.start()
      this.logChord(chord, audioTime)
      return
    }

    const isNewChord = chord !== this.currentChord
    const held = audioTime - this.lastChordChange

    // Require the new chord to persist before committing. The logs showed the
    // harmony changing at exactly the hold-time floor, over and over: it was
    // flipping on single frames, which is what made it sound restless.
    if (!isNewChord) {
      this.candidateChord = null
      this.candidateVotes = 0
    } else if (chord === this.candidateChord) {
      this.candidateVotes++
    } else {
      this.candidateChord = chord
      this.candidateVotes = 1
    }

    if (
      isNewChord &&
      held >= this.chordHoldTime &&
      this.candidateVotes >= AccompanimentEngine.VOTES_TO_CHANGE
    ) {
      this.currentChord = chord
      this.lastChordChange = audioTime
      this.candidateVotes = 0
      // Takes effect on the next beat, so the change lands in time.
      this.strummer.setChord(chord)
      this.logChord(chord, audioTime)
    }
  }

  /**
   * True when a detected pitch is most likely our own accompaniment leaking
   * back in rather than the singer.
   *
   * Guitar voicings live below the singing range, so anything down there while
   * we are playing is suspect. On headphones nothing leaks and we skip the
   * check entirely.
   */
  private soundsLikeOurGuitar(midi: number): boolean {
    if (this.usingHeadphones || this.phase !== 'playing') return false
    if (!this.currentChord) return false

    // Only reject well below the singer's range. The logs put this singer's
    // median around MIDI 49, so a cutoff at 48 was rejecting their actual
    // voice; the guitar's own bass notes sit lower than this.
    if (midi >= 45) return false

    const tones = voiceChord(this.currentChord)
    return tones.some((tone) => Math.abs(tone - midi) < 0.6)
  }

  /**
   * Stop the accompaniment when the singer has stopped, and go back to
   * listening so the next phrase is read fresh. Without this the guitar plays
   * over everything and drowns out the very signal it is meant to follow.
   */
  private checkForSilence(audioTime: number) {
    if (this.phase !== 'playing') return
    if (audioTime - this.lastVoiceAt < AccompanimentEngine.SILENCE_BEFORE_STOP) {
      return
    }

    this.strummer?.stop()
    this.guitar?.stop()
    this.phase = 'listening'
    // Keep some credit for what we already heard: we still know their key, so
    // coming back in after a pause should be quick rather than a full count-in.
    this.voicedFrames = Math.floor(AccompanimentEngine.FRAMES_TO_COMMIT / 2)
    this.currentChord = null
    // Keep the histogram: the key they were singing in is still the best guess
    // for the next phrase, it just no longer dominates as they move on.
    this.tempoTracker.reset()
  }

  /**
   * Come in only once we have heard enough singing to be confident, and know
   * the pulse. Falling back to a default tempo after enough evidence keeps a
   * singer with very even phrasing (where onsets are sparse) from waiting
   * forever.
   */
  private readyToPlay(key: KeyEstimate): boolean {
    const heardEnough = this.voicedFrames >= AccompanimentEngine.FRAMES_TO_COMMIT
    if (!heardEnough || !key) return false

    const bpm = this.tempoTracker.bpm
    if (bpm) {
      this.strummer?.setTempo(bpm)
      return true
    }

    // No clear pulse yet: rather than keep the singer waiting, come in at a
    // neutral tempo and let the tracker pull it into line as they carry on.
    return this.voicedFrames >= AccompanimentEngine.FRAMES_TO_COMMIT * 1.4
  }

  /** Progress through the listening phase, 0-1. */
  private get readiness(): number {
    if (this.phase === 'playing') return 1
    return Math.min(1, this.voicedFrames / AccompanimentEngine.FRAMES_TO_COMMIT)
  }

  private logChord(chord: string, t: number) {
    audioLog.chord({
      t: Number(t.toFixed(3)),
      chord,
      key: this.state.key
        ? `${this.state.key.tonic} ${this.state.key.mode}`
        : '?',
      midi: Math.round(frequencyToMidi(this.state.frequency ?? 440)),
    })
  }

  private emit(state: EngineState) {
    this.state = state
    this.listeners.forEach((listener) => listener(state))
  }
}
