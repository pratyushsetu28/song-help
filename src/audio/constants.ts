/**
 * Detection gates shared by every consumer of the pitch pipeline: the live
 * engine, the offline analyser, and the benchmark harness.
 *
 * These values were chosen by measurement against the vocadito benchmark (see
 * CLAUDE.md), so they live in one place rather than being hand-synced between
 * files - a copied constant is a measurement waiting to be lost.
 */

/** Analysis window, mirroring `public/worklets/analyser.js`. */
export const FRAME_SIZE = 2048
/** Hop between windows: 50% overlap at 2048. */
export const HOP_SIZE = 1024

/** Below this RMS we treat the frame as silence and skip detection. */
export const SILENCE_RMS = 0.008

/**
 * pitchy clarity below this is unreliable - usually noise or consonants.
 *
 * Sweeping this over the 40-track set shows a flat tradeoff rather than a sweet
 * spot: 0.60 gives 68.5% voiced at 98.8% accurate, 0.90 gives 58.7% at 99.2%.
 * Accuracy barely moves, so the threshold really chooses how much singing to
 * throw away. 0.72 keeps most of it.
 */
export const MIN_CLARITY = 0.72

/**
 * Sung range, roughly E2-C6. Anything outside is an octave error or noise.
 *
 * Measured against ground-truth pitch across 40 singers, a floor of 40 discards
 * only 0.24% of real singing, where 45 discards 4% and 48 discards 13%. Do not
 * raise it to chase sub-harmonics.
 */
export const MIN_MIDI = 40
export const MAX_MIDI = 84
