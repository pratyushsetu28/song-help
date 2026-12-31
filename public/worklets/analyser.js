/**
 * Analysis worklet: accumulates mic input into an overlapping window and ships
 * it to the main thread for pitch detection.
 *
 * The worklet itself stays deliberately dumb — it only buffers and measures RMS.
 * Pitch detection needs pitchy, which we don't want to bundle into the worklet
 * scope, so the FFT work happens on the main thread against these frames.
 */

const FRAME_SIZE = 2048;
// Emit every HOP_SIZE samples, so windows overlap by 50%. At 48kHz that is a
// frame every ~21ms, which is fast enough to track a sung note's onset.
const HOP_SIZE = 1024;

class AnalyserProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(FRAME_SIZE);
    this.written = 0;
    this.running = true;

    this.port.onmessage = (event) => {
      if (event.data?.type === 'stop') this.running = false;
    };
  }

  process(inputs) {
    if (!this.running) return false;

    const channel = inputs[0]?.[0];
    // No input connected yet (or a muted track): keep the node alive.
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.written++] = channel[i];

      if (this.written === FRAME_SIZE) {
        let sumSquares = 0;
        for (let j = 0; j < FRAME_SIZE; j++) {
          sumSquares += this.buffer[j] * this.buffer[j];
        }

        this.port.postMessage({
          type: 'frame',
          // Copy: the buffer is reused, and the transfer is only 8KB.
          samples: this.buffer.slice(),
          rms: Math.sqrt(sumSquares / FRAME_SIZE),
          time: currentTime,
        });

        // Slide the window back by one hop so the next frame overlaps.
        this.buffer.copyWithin(0, HOP_SIZE);
        this.written = FRAME_SIZE - HOP_SIZE;
      }
    }

    return true;
  }
}

registerProcessor('analyser-processor', AnalyserProcessor);
