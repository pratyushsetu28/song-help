![Project banner](docs/assets/banner.svg)

# Song Help

A React/TypeScript browser app for recording your own voice, analysing pitch and
chords, and exploring accompaniment. Built with Vite, Web Audio, Three.js and Tonal.

## Run

Requirements: Node.js 22.12+ and npm.

```sh
git clone https://github.com/pratyushsetu28/song-help.git
cd song-help
npm ci
npm run dev
```

Open the localhost URL Vite prints. Microphone capture needs browser permission
and a secure context (localhost works; a deployed site needs HTTPS). Record your
own material. Existing recordings and evaluation data are excluded from this
repository; the evaluation script needs user-supplied input files.

```sh
npm run build
npm run lint
npm run preview
```

Audio functionality requires a browser and output device. Some instrument samples
are loaded by third-party libraries at playback time and need network access.
Build/lint checks do not verify live microphone or sample playback.
See `ARCHITECTURE.md` for the design notes. No API keys or backend are needed for
the local UI. This repository contains a sanitized current-source snapshot.

## Architecture at a glance

```mermaid
flowchart LR
  Mic["Your microphone recording"] --> Audio["Web Audio pipeline"]
  Audio --> Pitch["Pitch + chord analysis"]
  Pitch --> Review["Review / timeline UI"]
  Review --> Play["Accompaniment exploration"]
  Review --> Visuals["React + Three.js"]
```

[Publication verification](VERIFICATION.md) · [GitHub profile](https://github.com/pratyushsetu28)

## Implementation walkthrough
### Recording-to-chart pipeline

The analysis core accepts a mono `Float32Array` and sample rate. `analyzeRecording` in `src/analysis/analyze.ts` is synchronous and independent of DOM/Web Audio; recording and playback live in separate browser modules. It returns `null` when no usable key/pitched content is found.

```mermaid
flowchart TD
  PCM["Recorded PCM samples + sample rate"] --> Frames["2048-sample windows / 1024-sample hop"]
  Frames --> Gates["RMS / clarity / pitch-range gates"]
  Gates --> Pitch["pitchy fundamental frequency track"]
  Pitch --> Key["Pitch-class histogram / key-profile correlation"]
  Pitch --> Grid["Onset envelope / tempo / beat phase"]
  Key --> Chords["Diatonic candidates / bar-level Viterbi"]
  Grid --> Chords
  Chords --> Chart["Chord spans in beats"]
  Chart --> Edit["Key / tempo / chart review"]
  Edit --> Playback["Web Audio accompaniment"]
```

### Algorithms in the source

| Stage | Implementation |
| --- | --- |
| Pitch extraction | `pitchTrack.ts` uses `pitchy`; silence RMS < 0.008, clarity < 0.72 and MIDI outside 40–84 are rejected |
| Key estimation | `key.ts` accumulates an RMS-weighted pitch-class histogram; `audio/theory.ts` correlates major/minor key profiles |
| Relative-key ambiguity | Near-tied relative major/minor candidates use the final sustained pitch class as a tiebreak; an alternative remains available for review |
| Tempo/grid | `grid.ts` forms an onset envelope, scores autocorrelation with harmonics, searches 60–170 BPM and refines beat phase; assumes four beats per bar |
| Harmony segmentation | `segment.ts` scores diatonic chord candidates over bars, then uses a Viterbi-style dynamic program with chord-change/root-motion costs |
| Mid-bar changes | A second pass splits a bar only when its two halves improve fit enough; identical adjacent chords are merged |

The segmentation change penalty is currently 0.10, with a split penalty scale of 1.0. These are source parameters, not calibrated confidence values. A monophonic melody can support several harmonizations; this system proposes accompaniment and does not recover a unique “original” chord track.

### Main modules and output

- `src/audio/recorder.ts`: browser microphone/recording boundary.
- `src/analysis/analyze.ts`: orchestration and `reanalyzeChart` for key/BPM overrides.
- `src/analysis/types.ts`: `PitchTrack`, `BeatGrid`, `ChordSpan`, diagnostics and versioned result schema.
- `src/audio/engine.ts`: live processing path, which has stateful behavior distinct from offline analysis.
- `src/audio/playback.ts`, `guitar.ts`, `strummer.ts`: playback and instrument scheduling.
- `src/`: React review interface and Three.js presentation.

`AnalysisResult` contains duration, key, beat grid, chord chart, pitch frames and diagnostics. Each pitch frame retains time, RMS, clarity and nullable MIDI. Chord spans use beat positions, so playback maps them through the beat grid. `reanalyzeChart` reuses extracted pitches while deriving a new chart; it does not re-record the take.

### Practical checks

With the app served on localhost or HTTPS, allow the microphone and record a short original vocal exercise. Check capture, a silent take returning no analysis, a usable take reaching the review screen, key/BPM adjustments and start/stop behavior. Accompaniment requires an available output device and may fetch instrument samples. Do not assume that a build passing proves audio permission or sample delivery works.

Build and lint passed for this source publication. No live microphone session, playback test or benchmark corpus run was performed. Evaluation data and recordings are excluded; historical measurement comments in the source were not independently reproduced here. Rhythm assumptions, key ambiguity, noise, unvoiced consonants and octave errors limit results. Use material you created or are authorized to process.

### Papers and implementation references

- McLeod & Wyvill (2005), [A Smarter Way to Find Pitch](https://www.cs.otago.ac.nz/graphics/Geoff/tartini/papers/A_Smarter_Way_to_Find_Pitch.pdf) — McLeod Pitch Method background used by [pitchy](https://github.com/ianprime0509/pitchy).
- [Tonal](https://github.com/tonaljs/tonal) — note, key and chord utilities used by the implementation.
- [Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API) — browser recording/playback infrastructure.
- [ARCHITECTURE.md](ARCHITECTURE.md) — source design notes; distinguish those notes from the publication verification record.

[CI setup](.github/CI-SETUP.md) documents the inactive workflow example.
