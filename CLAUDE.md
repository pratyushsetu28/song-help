# GuitarBuddy

A PWA that listens to you sing and plays real-time guitar accompaniment. Detects pitch and key
on-device, picks diatonic chords, and strums them back with a sampled guitar.

Full technical design lives in [ARCHITECTURE.md](ARCHITECTURE.md); model research in
[research-audio-ml-models.md](research-audio-ml-models.md). Read those before changing the
audio pipeline or proposing a backend.

## Stack

- Vite + React 19 + TypeScript
- Web Audio API + AudioWorklet for the latency-critical path
- `pitchy` for pitch detection, `tonal` for music theory, `smplr` for guitar soundfont playback
- React Three Fiber for the 3D UI (added in Phase 2)

## Build phases

1. **Core audio pipeline** — mic → AudioWorklet → pitch → key estimation → chord selection → strum. Offline, no backend.
2. **3D UI** — R3F scene, audio-reactive shaders, glassmorphism panels.
3. **Song mode** — local chord database, progression timeline synced to BPM.
4. **Backend enhancement** — FastAPI + Demucs/BTC over WebSocket.
5. **Polish & deploy** — service worker, offline caching, hosting.

## Audio rules

- Never do analysis or synthesis on the main thread. Analysis belongs in an AudioWorklet; the
  main thread only receives messages and schedules.
- All playback is scheduled against `AudioContext.currentTime`, 50–100ms ahead. Never trigger
  sound from a `setTimeout` or a React render.
- The AudioContext must be created or resumed inside a user gesture handler — iOS Safari
  silently fails otherwise.
- Budget: mic-to-speaker under ~80ms. If a change pushes past that, say so.

## Design

Design skills are vendored in `.claude/skills/`. Consult them before writing UI:

- `taste-skill/` — keeps the UI from looking like generic AI output.
- `impeccable/` — anti-pattern rules to check work against.
- `awesome-design-skills/` — reference design systems; we follow the glassmorphism/cosmic direction.
- `img2threejs/` — image-to-Three.js pipeline for the 3D guitar and visualizer.

Visual direction: **warm white paper**, one 3D object, amber accent. The speaker with water on
it is the interface, not a background for one; audio-reactive motion is the centerpiece, so the
DOM around it stays quiet. Avoid default Inter + purple gradient card grids.

(The dark/cosmic/glassmorphic direction was replaced. If you find dark-theme values — white inner
highlights, near-black shadows, `color-scheme: dark`, white-on-white track fills — they are
leftovers, and are invisible or wrong on paper.)

### The canvas and the DOM cannot see each other

Every screen reserves space for the 3D speaker from `--stage-top` in App.css. Four rules, each
learned by shipping the bug:

- **Reserve from one variable, not per screen.** Hand-tuned `vh` margins per screen is how the
  review panels came to be drawn across the speaker's face.
- **A `vh` share needs an absolute floor.** `min(56vh, max(20vh, 100dvh - 26rem))`: on a 640px-tall
  phone a flat percentage pushed the primary action off the bottom.
- **When content height is unknown, do not guess it.** The recording screen's lyric sheet varies
  with how many lines were pasted, so it uses `margin-top: auto` and the speaker keeps what is
  left. Guessing a reservation put the words across the object.
- **The 3D placement must track the CSS breakpoint.** `useMatch` in Scene.tsx mirrors the media
  queries; if the two disagree, the object and the panels claim the same half of the frame.

Verify layout by measuring, not by eye: screenshot with Playwright and assert
`scrollHeight - innerHeight <= 1` across viewports (360x640 through 1920x1080) and all five
screens. `?preview=recording|analysing|review|singing` mounts the post-recording screens with
synthetic data, since a headless browser's fake audio device never passes pitch detection.

### Lyrics

The app never sources lyrics of existing songs — it only times text the singer pastes in.

During **recording** there is no beat grid yet (it is derived from that very take), and pitch and
level cannot identify *words*, so the app genuinely cannot know which line the singer is on. The
singer drives it: tap any line to jump straight to it, or space for the next.

**Auto-advance on detected phrases was built, shipped and removed.** It moved on one line per sung
phrase after ~900ms of quiet. Singers breathe mid-line and run lines together, so it desynchronises
within a few lines and every line after that is wrong — worse than no highlight, because you fight
it while singing. No threshold fixes this; it is the wrong signal. Real word-level sync needs
speech recognition matched against the pasted text, which is the open next step.

After analysis, `timeLyrics` spaces lines evenly across the bars — crude, and documented as such,
because without forced alignment a confident guess is wrong in a more misleading way.

## Measuring changes to the audio pipeline

Do not tune detection thresholds by ear or from live-session logs alone. Run:

```
npx tsx scripts/evaluate.ts        # all 40 tracks, ~1 minute
npx tsx scripts/evaluate.ts 34     # one track
```

This replays the real detection code over [vocadito](https://zenodo.org/records/5578807)
(CC BY 4.0), 40 solo vocal excerpts with frame-level f0 ground truth, so a change
can be shown to help or hurt rather than argued about. The dataset lives in
`testdata/` and is gitignored; anything derived from it needs CC BY attribution.

Current baseline: **98.9% pitch accuracy, 1.1% octave errors, 67% voiced,
tempo found on 39/40 tracks.**

### What the benchmark has already settled

- **`pitchy` is not the bottleneck.** It scores 98.9% on clean singing. Live
  sessions scoring ~20% voiced are an acoustic problem, not a detector problem.
  Swapping in CREPE would add megabytes and fix nothing. Measure before replacing it.
- **`MIN_CLARITY` is a flat tradeoff**, not a sweet spot: 0.60 gives 68.5% voiced
  at 98.8% accurate, 0.90 gives 58.7% at 99.2%. It chooses how much singing to
  discard. 0.72 keeps most of it.
- **The octave corrector earns its place, barely**: octave errors 1.04% → 0.84%,
  accuracy +0.16 points. Keep it, but do not build on the assumption that octave
  errors are a major loss.
- **Register filtering is expensive.** Rejecting pitches below MIDI 48 discards
  12.75% of real singing; below MIDI 45, 4.08%. Only apply it on speakers.
- **Never raise the silence floor to fight leakage.** Tripling it discarded 23.3%
  of real singing versus 3.9%. Duck the guitar instead.
- **`MIN_MIDI = 40` is correct** and should not be raised to catch sub-harmonics:
  it discards only 0.24% of real singing, while 45 discards 4% and 48 discards 13%.
- **Key estimation is inherently unstable and needs hysteresis.** Relative major
  and minor share all seven notes, so perturbing a typical histogram flips the
  winner on ~40% of trials. Without hysteresis the key changes ~19 times per
  track (each vocadito track is one song in one key).
- **Compare candidate keys on the same evidence.** Scoring a new estimate against
  the confidence the incumbent happened to have when chosen compares different
  histograms; it looks stable (3.6 changes/track) but is just stuck, and lands on
  the right key only 21/40 times. Re-scoring the incumbent against the current
  histogram (`scoreKey`) with a 0.15 margin gives 25/40 correct at 5.7 changes.
  Judge key handling on correctness *and* stability - stability alone rewards
  being confidently wrong.
- **Median-anchored octave correction was tried and is worse** (accuracy -0.88pp,
  octave errors 0.84% → 1.85%, one track 5% → 24%). A window wide enough to
  outlast a bad run also drags correct readings toward the singer's previous
  register. The remaining errors are confident sub-harmonics (median clarity 0.90
  when wrong), so no clarity or range threshold catches them; fixing track 34
  properly needs a different detector, not another heuristic.

### Offline analysis findings

The `src/analysis/` pipeline runs over a finished recording rather than a live
stream. Everything below is measured over the same 40 tracks.

- **Count every frame flat when building the key histogram.** Weighting by note
  duration sounds obviously right and measures worse: collapsing sustained runs
  into one `sqrt(frames)`-weighted event holds the key stable on 27/40 tracks
  under ±10% noise, `log` on 25/40, against **32/40 for flat accumulation**.
  Compressing the evidence leaves rival keys closer together, which is exactly
  what makes the winner flip.
- **Judge beat phase against random phase at the same tempo.** Raw
  onset-to-beat alignment conflates phase errors with tempo errors. It also
  rewards fast tempos for free: at 70ms tolerance a 170 BPM grid covers 40% of
  the timeline by chance against 14% at 60 BPM, so "best aligning tempo" is
  biased fast and **cannot be used to choose tempo** without subtracting the
  random-phase baseline at that same tempo. The corrected metric is
  `best-phase alignment - mean random-phase alignment`, in points of lift.
- **The grid was measured and rebuilt (this is the record of it).** Under the
  corrected metric the pipeline scored **12.7 points of lift against a 23.7
  ceiling**, and the detected tempo was near-optimal on only 8/40 tracks. Three
  fixes, each measured separately:
  - **Log-energy onset envelope, not linear.** Ceiling 20.2 → **24.0 points**.
    Linear rise is dominated by the loudest passage, so quiet onsets - which
    mark the beat just as well - contribute nothing.
  - **No pitch-novelty term.** It sounds obviously right ("a sung phrase marks
    beats by changing note") and measures worse: 24.0 → 20.5. Syllable changes
    inside a held word are not beats.
  - **No half-lag comb term.** `+0.5*at(lag/2)` was meant to pull a subdivision
    lock back to the real beat and did the reverse - it rewards any lag whose
    half also correlates, which is what a subdivision *is*. Worth ~2.5 points
    alone, the single largest win.
  - **Sub-lag tempo precision, and do not round BPM to an integer.**
    Autocorrelation is defined only at integer lags; near 120 BPM consecutive
    lags are ~6 BPM apart (lag 21 = 123.0, lag 22 = 117.5), so the true tempo
    can be 3 BPM away and unreachable. 3 BPM at 120 is 2.5%, which walks the
    grid **250ms off the beat in 10s and 1.5s off in a minute** - far outside
    the 70ms window. This was the reported "sing-along drifts out of time".

  Result: **12.7 → 15.6 points** of lift. The ceiling is 23.7, so the tempo
  search is still the weakest stage and is where further work belongs.
- **Never let a post-pass bypass the tuning knob.** The half-bar split pass
  originally used its own fixed penalty, so chord changes per minute sat at ~13
  no matter what `CHANGE_PENALTY` was set to. Scaling the split threshold from
  the same penalty restored control.
- **`CHANGE_PENALTY` is 0.14, and there is no stability/accuracy tradeoff.**
  Re-swept after the beat grid was fixed, because the old 0.28 was tuned against
  bars in the wrong place. Lowering it improves movement *and* harmonic fit
  together, which is what makes 0.28 indefensible rather than conservative:

  | penalty | changes/min | one-chord tracks | harmonic fit |
  |---|---|---|---|
  | 0.28 | 9.2 | **7/40** | 0.488 |
  | 0.18 | 19.9 | 3/40 | 0.516 |
  | **0.14** | 23.2 | 1/40 | 0.529 |
  | 0.06 | 28.0 | 0/40 | 0.545 |

  At 0.28 seven of forty recordings returned a **single chord for the whole
  song**. Below 0.14 the fit still creeps up, but the chart changes faster than
  a singer with a guitar can follow.
- **Score each bar from note EVENTS, not from frames.** Weighting every frame
  by its RMS makes one held note the whole bar: a long note contributes
  hundreds of loud frames, so the histogram becomes that note and the chord is
  chosen to sit on it. When the singer holds the third or fifth - most of the
  time - that picks the wrong chord, and it still scores well enough to look
  fine. Collapsing each contiguous run of one pitch class into one event
  weighted `sqrt(frames) + 0.6` drops "chord root is merely the bar's loudest
  pitch class" from 48% of bars to 38%. This is the fix for accompaniment that
  chases the melody instead of supporting it.
- **The half-bar split test must compare means, not sums.** The original test
  was `first + second - penalty > 2 * barEmission`. Each half is scored over
  fewer notes than the whole bar, so half-bar scores run systematically higher
  and the sum cleared twice the bar score *by construction* - the split fired
  on ~50% of bars whatever the penalty was, and raising the penalty only pushed
  the whole chart toward one chord. Compare `mean(halves) - penalty >
  barEmission` instead, then sweep.
- **Short spans and static tracks trade off; there is no free setting.** Swept
  after the split test was fixed (`SPLIT_PENALTY_SCALE` / `CHANGE_PENALTY`):

  | split | penalty | fit | changes/min | <=2-beat spans | one-chord tracks |
  |---|---|---|---|---|---|
  | 0.5 | 0.10 | 0.514 | 27.2 | 61% | 1/40 |
  | **1.0** | **0.10** | **0.499** | **20.3** | **50%** | **1/40** |
  | 1.5 | 0.10 | 0.478 | 14.0 | 36% | 5/40 |
  | 1.5 | 0.14 | 0.454 | 8.2 | 35% | 8/40 |

  Unlike the earlier `CHANGE_PENALTY` sweep, this one has a real cost on both
  sides. 1.0/0.10 is the balance; do not raise the split scale to chase the
  short-span number without checking what it does to static tracks.
- **Watch for `undefined` poisoning numeric pipelines.** A running-mean
  normaliser wrote to a shifted index and silently left its tail `undefined`;
  the resulting NaNs propagated through the autocorrelation and pinned *every*
  recording to the same tempo. It presented as four unrelated failures.

## Feedback on speakers

Without headphones the accompaniment leaks into the microphone, and every
naive defence makes it worse by deafening the analysis. What works:

- Duck the guitar through a gain node (0.22 on speakers, full on headphones).
- Reject detected pitches that match the chord currently being strummed, and
  only in guitar register.
- Once playing, only real pitch keeps the accompaniment alive. A level-based
  keepalive lets the guitar hold the door open for itself and it plays forever.
- Stop feeding the tempo tracker while playing on speakers, or it measures its
  own strumming and never leaves the default tempo.

## Commands

```
npm run dev      # dev server
npm run build    # tsc -b && vite build
npm run lint     # oxlint
npx tsx scripts/evaluate.ts   # benchmark the audio pipeline
```
