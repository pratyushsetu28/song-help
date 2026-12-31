/**
 * Recording worklet: captures the microphone into contiguous blocks.
 *
 * Deliberately separate from analyser.js. That one emits *overlapping* windows,
 * sliding its buffer by one hop each time, so concatenating its frames would
 * duplicate half of every sample. This one emits each block exactly once.
 *
 * Blocks are transferred rather than copied, so a long take costs almost
 * nothing in message traffic.
 */

/** ~0.5s at 48kHz. Big enough to keep messages rare, small enough to stop fast. */
const BLOCK_SIZE = 24576;

class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK_SIZE);
    this.written = 0;
    this.recording = true;

    this.port.onmessage = (event) => {
      if (event.data?.type === 'stop') {
        this.flush();
        this.recording = false;
        this.port.postMessage({ type: 'done' });
      }
    };
  }

  /** Send whatever is buffered, even a partial block. */
  flush() {
    if (this.written === 0) return;
    const chunk = this.block.slice(0, this.written);
    this.port.postMessage({ type: 'block', samples: chunk }, [chunk.buffer]);
    this.written = 0;
  }

  process(inputs) {
    if (!this.recording) return false;

    const channel = inputs[0]?.[0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      this.block[this.written++] = channel[i];
      if (this.written === BLOCK_SIZE) this.flush();
    }

    return true;
  }
}

registerProcessor('recorder-processor', RecorderProcessor);
