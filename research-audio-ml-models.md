# Open-Source Models & Tools for Real-Time Music/Audio Analysis
## Research for Guitar Accompaniment App (September 2026)

---

## 1. Pitch Detection Models

### CREPE (Convolutional Representation for Pitch Estimation)
- **Repo**: [github.com/marl/crepe](https://github.com/marl/crepe) (~1.5k stars)
- **License**: MIT
- **Browser**: Yes - has a [browser demo](https://marl.github.io/crepe/) running a stripped-down "tiny" model via TensorFlow.js (<3% of full model parameters)
- **Model sizes**: tiny / small / medium / large / full (trade accuracy for speed)
- **Latency**: Tiny model runs real-time in browser; full model needs GPU
- **Notes**: State-of-the-art monophonic pitch tracker. Operates on raw waveform.

### TorchCrepe + onnxcrepe
- **Repos**: [maxrmorrison/torchcrepe](https://github.com/maxrmorrison/torchcrepe), [yqzhishen/onnxcrepe](https://github.com/yqzhishen/onnxcrepe)
- **License**: MIT
- **Browser**: ONNX exports available for all 5 sizes (tiny/small/medium/large/full). Could run via onnxruntime-web in browser.
- **Model sizes**: Tiny model is very small (~few hundred KB ONNX); full is ~20MB+
- **Notes**: Best path for browser CREPE. Export script available. Inference needs only numpy + onnxruntime.

### SPICE (Google)
- **Source**: [TensorFlow Hub](https://www.tensorflow.org/hub/tutorials/spice)
- **License**: Apache 2.0
- **Browser**: Available as TF.js model via TF Hub. Designed for on-device use.
- **Model size**: Lightweight (~few MB)
- **Latency**: Designed for real-time on mobile; browser viable
- **Notes**: Outputs pitch + uncertainty. Good for monophonic. Less accurate than CREPE.

### basic-pitch (Spotify)
- **Repo**: [github.com/spotify/basic-pitch](https://github.com/spotify/basic-pitch) (~3.5k stars)
- **TypeScript**: [github.com/spotify/basic-pitch-ts](https://github.com/spotify/basic-pitch-ts)
- **License**: Apache 2.0
- **Browser**: YES - official npm package `@spotify/basic-pitch`. Uses TF.js.
- **Model formats**: TensorFlow, CoreML, TFLite, ONNX all included
- **Notes**: Polyphonic pitch detection + onset/offset + pitch bend. Audio-to-MIDI. Resamples to 22050 Hz. This is the most browser-ready polyphonic pitch solution.

### pYIN
- **Source**: Part of librosa (Python) / Essentia
- **License**: MIT (librosa)
- **Browser**: No native browser support. Pure DSP algorithm, could be ported to JS/WASM.
- **Notes**: Not ML-based, signal processing approach. Lightweight but less accurate than CREPE.

**Recommendation**: Use **basic-pitch-ts** for polyphonic pitch/MIDI in browser. Use **onnxcrepe tiny** via onnxruntime-web for fast monophonic pitch.

---

## 2. Chord Recognition Models

### BTC (Bi-directional Transformer for Chord Recognition)
- **Repo**: Available via ChordMiniApp and various research repos
- **License**: Varies (research code, typically MIT)
- **Browser**: Not natively; Python/PyTorch. Would need ONNX export.
- **Notes**: State-of-the-art transformer model. Supports BTC-SL (supervised) and BTC-PL (pre-trained).

### ChordMiniApp
- **Repo**: [github.com/ptnghia-j/ChordMiniApp](https://github.com/ptnghia-j/ChordMiniApp)
- **License**: Open source
- **Browser**: Web application with backend
- **Models included**: Chord-CNN-LSTM, BTC-SL, BTC-PL, Beat-Transformer, madmom
- **Notes**: Full pipeline for chord recognition + beat tracking. Best reference implementation.

### BACHI (ICASSP 2026)
- **Source**: [HuggingFace dataset](https://huggingface.co/datasets/Itsuki-music/BACHI_Chord_Recognition)
- **Notes**: Newest chord recognition model presented at ICASSP 2026.

### madmom (chord features)
- **Repo**: [github.com/CPJKU/madmom](https://github.com/CPJKU/madmom) (~1.3k stars)
- **License**: BSD
- **Browser**: No (Python/Cython). Would need ONNX conversion.
- **Notes**: Includes CNN-based chord recognition and deep chroma features.

**Recommendation**: For browser, the practical approach is to export BTC or a CNN chord model to ONNX and run via onnxruntime-web. Alternatively, use a lightweight backend with madmom/BTC and stream results via WebSocket.

---

## 3. Music Source Separation

### Demucs v4 / HTDemucs (Meta)
- **Repo**: [github.com/facebookresearch/demucs](https://github.com/facebookresearch/demucs) (~8k+ stars)
- **License**: MIT
- **Browser**: YES via multiple projects:
  - **demucs-web**: [github.com/timcsy/demucs-web](https://github.com/timcsy/demucs-web) - ONNX Runtime Web + WebGPU/WASM
  - **demucs-rs**: [github.com/nikhilunni/demucs-rs](https://github.com/nikhilunni/demucs-rs) - Rust + WASM, runs in browser
  - **freemusicdemixer**: Browser-based, shown on HN
- **ONNX model**: [HuggingFace: StemSplitio/htdemucs-onnx](https://huggingface.co/StemSplitio/htdemucs-onnx)
- **Model size**: ~172MB ONNX
- **Latency**: NOT real-time in browser. Processing a 4-min song takes minutes via WASM. WebGPU helps but still slow. Best for offline/batch.
- **Output**: 4 stems (drums, bass, vocals, other)
- **Notes**: Highest quality separation. Browser version works but is 5-15x slower than native.

### Spleeter (Deezer)
- **Repo**: [github.com/deezer/spleeter](https://github.com/deezer/spleeter) (~26k stars)
- **License**: MIT
- **Browser**: Not directly. TensorFlow-based, theoretically convertible.
- **Notes**: Fast, 2/4/5-stem modes. Lower quality than Demucs v4. Good for quick vocal/instrumental split.

### Open-Unmix
- **Repo**: [github.com/sigsep/open-unmix-pytorch](https://github.com/sigsep/open-unmix-pytorch)
- **License**: MIT
- **Browser**: Lightweight enough for ONNX export. Smaller model than Demucs.
- **Notes**: Research-grade, lower quality than Demucs. Good lightweight alternative.

**Recommendation**: Use **demucs-web** or **demucs-rs** for browser-based separation, but treat it as a preprocessing step (not real-time). For real-time needs, use a lightweight backend with Demucs.

---

## 4. Beat/Tempo Tracking

### BeatNet
- **Repo**: [github.com/mjhydri/BeatNet](https://github.com/mjhydri/BeatNet)
- **License**: MIT
- **Browser**: No (Python). CRNN-based, could be exported to ONNX.
- **Modes**: Streaming (mic input), real-time (file), online, offline
- **Notes**: State-of-the-art. Joint beat, downbeat, tempo, and meter tracking. Uses particle filtering.

### BeatNet+ (2026)
- **Paper**: Published in TISMIR
- **Notes**: Improved version with better handling of diverse music.

### madmom (beat tracking)
- **Repo**: [github.com/CPJKU/madmom](https://github.com/CPJKU/madmom)
- **License**: BSD
- **Browser**: No (Python/Cython)
- **Notes**: RNNBeatProcessor + DBN beat tracker. Very reliable. Used as baseline everywhere.

### BTrack
- **Repo**: [github.com/adamstark/BTrack](https://github.com/adamstark/BTrack)
- **License**: GPL v3
- **Browser**: C++ library, could compile to WASM
- **Notes**: Lightweight real-time beat tracker. Best candidate for browser port via Emscripten/WASM.

### librosa beat tracking
- **License**: ISC
- **Browser**: No (Python/NumPy)
- **Notes**: Simple onset-based beat tracking. Not real-time.

**Recommendation**: For browser real-time beat tracking, compile **BTrack** to WASM. For higher accuracy, run BeatNet on a backend and stream results. Alternatively, export BeatNet's CRNN to ONNX and run via onnxruntime-web.

---

## 5. Music Generation Models

### MusicGen (Meta / AudioCraft)
- **Repo**: [github.com/facebookresearch/audiocraft](https://github.com/facebookresearch/audiocraft) (~22k stars)
- **License**: MIT (code), CC-BY-NC 4.0 (models)
- **Browser**: No. Large models (300M-3.3B params). Server-side only.
- **HuggingFace**: Available, but ONNX export is still an open issue (#1297 on optimum).
- **Notes**: Text-conditioned or melody-conditioned generation. Could generate accompaniment given melody input. NOT real-time.

### Diff-A-Riff (Sony CSL Paris)
- **Repo**: [github.com/SonyCSLParis/diffariff-companion](https://github.com/SonyCSLParis/diffariff-companion)
- **License**: Research (Sony CSL)
- **Browser**: No. Latent diffusion model, heavy compute.
- **Notes**: Specifically designed for accompaniment co-creation. Takes audio reference and/or text prompt, generates instrumental accompaniment at 48kHz stereo. Most relevant to your use case.

### LiveBand (2026, Sony CSL Paris)
- **Paper**: arxiv.org/abs/2606.03803
- **Notes**: Built on Diff-A-Riff, adds real-time causal generation of accompaniments to live audio. Uses Diffusion Transformer + consistency framework for faster inference. Most directly relevant research for a live guitar accompaniment app.

### Riffusion
- **License**: MIT (code)
- **Browser**: No (Stable Diffusion based, needs GPU)
- **Notes**: Generates music via spectrograms. Creative but not controllable enough for accompaniment.

### S2Accompanist (2026)
- **Paper**: arxiv.org/abs/2605.17414
- **Notes**: Semantic-aware and structure-guided diffusion model for accompaniment generation.

**Recommendation**: Music generation is NOT browser-viable today. Use a **backend service** running MusicGen (melody-conditioned) or Diff-A-Riff for accompaniment generation. LiveBand is the most promising for real-time accompaniment but is cutting-edge research.

---

## 6. Song Identification

### Chromaprint + AcoustID
- **Repo**: [github.com/acoustid/chromaprint](https://github.com/acoustid/chromaprint) (~1.8k stars)
- **License**: LGPL 2.1 (Chromaprint library), API free for non-commercial
- **Browser**: C library, compilable to WASM via Emscripten
- **How it works**: Analyzes first 2 min, extracts 12 pitch classes 8x/sec, compresses to fingerprint
- **API**: AcoustID.org provides free lookup API. Crowdsourced database linked to MusicBrainz.
- **Notes**: Standard open-source fingerprinting. Would need WASM compilation + API call for lookup.

### Alternatives
- No fully open-source alternative to ACRCloud exists with comparable coverage
- Chromaprint/AcoustID is the best open-source option; coverage depends on community contributions
- For a guitar app, you likely need chord/key recognition more than song ID

**Recommendation**: Compile **Chromaprint to WASM**, generate fingerprint client-side, call AcoustID API for lookup. Minimal latency since fingerprint generation is lightweight.

---

## 7. Browser ML Runtime State (2026)

### ONNX Runtime Web (v1.26.0, May 2026)
- **npm**: `onnxruntime-web`
- **Execution backends**: WebGPU, WebNN, WebGL, WebAssembly (WASM)
- **Performance**: WASM is 5-15x slower than native PyTorch. WebGPU narrows gap to ~5x.
- **Best for**: Custom ONNX models, audio processing, any PyTorch model exported to ONNX
- **Notes**: Most flexible option. Supports 130,000+ HuggingFace models.

### TensorFlow.js
- **Backends**: WebGL, WebGPU, WASM, plain JS
- **Best for**: TF-native models (basic-pitch, SPICE, CREPE)
- **Notes**: Mature ecosystem, but ONNX Runtime Web is gaining ground.

### Transformers.js (v4.2.0, @huggingface/transformers)
- **Built on**: ONNX Runtime Web
- **Best for**: Running HuggingFace models directly in browser
- **Audio support**: Whisper (speech), audio classification
- **Notes**: Easiest path from HuggingFace model to browser. Handles ONNX conversion.

### WebGPU Status (2026)
- Supported in Chrome/Edge. Firefox experimental.
- Significant speedup over WASM for larger models
- Still ~5x slower than native GPU

### Key Practices
- Run inference in **Web Workers** to keep UI responsive
- Use **WebGPU** when available, fall back to WASM
- Quantize models (int8) for faster browser inference
- Small models (<50MB) work well; large models (>200MB) are painful

---

## 8. Relevant HuggingFace Models

| Model | Task | ONNX? | JS Compatible? | Notes |
|-------|------|-------|----------------|-------|
| spotify/basic-pitch | Polyphonic pitch/AMT | Yes | Yes (official TS pkg) | Best browser pitch option |
| StemSplitio/htdemucs-onnx | Source separation | Yes | Yes (onnxruntime-web) | 172MB, not real-time |
| openai/whisper-* | Speech recognition | Yes | Yes (Transformers.js) | Useful for lyrics |
| MuScriptor/muscriptor-large | Multi-instrument transcription | Check | Possible via ONNX | New 2026 model |
| BACHI chord recognition | Chord detection | Check | Would need export | ICASSP 2026 |

### Transformers.js Audio Pipeline
Transformers.js supports `automatic-speech-recognition` and `audio-classification` pipelines out of the box. For music-specific tasks, you'd need to use the lower-level ONNX Runtime Web API with custom exported models.

---

## Architecture Recommendation for Guitar Accompaniment App

### Browser-Side (Real-Time, Low Latency)
| Task | Tool | Runtime | Latency |
|------|------|---------|---------|
| Pitch detection (mono) | onnxcrepe tiny | onnxruntime-web | <20ms |
| Pitch detection (poly) | basic-pitch-ts | TF.js | ~100ms chunks |
| Beat tracking | BTrack (WASM) | WASM | <50ms |
| Audio fingerprint | Chromaprint (WASM) | WASM | ~seconds |
| Audio capture + FFT | Web Audio API | Native | <5ms |

### Backend-Side (Heavier Processing)
| Task | Tool | Notes |
|------|------|-------|
| Source separation | Demucs v4 | GPU recommended, ~seconds per song |
| Chord recognition | BTC / madmom | Can run on CPU |
| Advanced beat tracking | BeatNet | More accurate than BTrack |
| Accompaniment generation | MusicGen / Diff-A-Riff | GPU required, seconds-minutes |
| Song identification | AcoustID API | HTTP lookup |

### Hybrid Architecture
1. **Client captures audio** via Web Audio API
2. **Real-time browser analysis**: pitch (onnxcrepe tiny), beat (BTrack WASM)
3. **Stream to backend** for chord recognition (BTC) and source separation (Demucs)
4. **Backend generates accompaniment** via MusicGen or pre-computed patterns
5. **Stream accompaniment back** to client for playback

---

## Sources

- [CREPE - marl/crepe](https://github.com/marl/crepe)
- [CREPE Interactive Demo](https://marl.github.io/crepe/)
- [onnxcrepe](https://github.com/yqzhishen/onnxcrepe)
- [TorchCrepe](https://github.com/maxrmorrison/torchcrepe)
- [SPICE on TensorFlow Hub](https://www.tensorflow.org/hub/tutorials/spice)
- [Spotify basic-pitch](https://github.com/spotify/basic-pitch)
- [Spotify basic-pitch-ts](https://github.com/spotify/basic-pitch-ts)
- [basic-pitch npm](https://www.npmjs.com/package/@spotify/basic-pitch)
- [ChordMiniApp](https://github.com/ptnghia-j/ChordMiniApp)
- [madmom chords](https://madmom.readthedocs.io/en/v0.16/modules/features/chords.html)
- [BACHI Chord Recognition Dataset](https://huggingface.co/datasets/Itsuki-music/BACHI_Chord_Recognition)
- [Demucs (Meta)](https://github.com/facebookresearch/demucs)
- [demucs-web](https://github.com/timcsy/demucs-web)
- [demucs-rs (Rust/WASM)](https://github.com/nikhilunni/demucs-rs)
- [htdemucs-onnx on HuggingFace](https://huggingface.co/StemSplitio/htdemucs-onnx)
- [demucs-onnx PyPI](https://pypi.org/project/demucs-onnx/)
- [Spleeter vs Demucs 2026](https://stemsplit.io/blog/spleeter-vs-demucs)
- [BeatNet](https://github.com/mjhydri/BeatNet)
- [BeatNet+ (TISMIR)](https://transactions.ismir.net/articles/10.5334/tismir.198)
- [BTrack](https://github.com/adamstark/BTrack)
- [AudioCraft / MusicGen](https://audiocraft.metademolab.com/musicgen.html)
- [Diff-A-Riff](https://arxiv.org/abs/2406.08384)
- [LiveBand (2026)](https://arxiv.org/pdf/2606.03803)
- [Chromaprint](https://github.com/acoustid/chromaprint)
- [AcoustID](https://acoustid.org/)
- [ONNX Runtime Web](https://onnxruntime.ai/inference)
- [Transformers.js](https://huggingface.co/docs/transformers.js/index)
- [Transformers.js v3 Blog](https://huggingface.co/blog/transformersjs-v3)
- [ONNX Runtime Web npm](https://www.npmjs.com/package/onnxruntime-web)
- [Transformers.js vs ONNX Runtime Web 2026](https://www.pkgpulse.com/guides/transformersjs-vs-onnx-runtime-web-2026)
- [Browser AI with WebGPU Guide](https://aicompetence.org/ai-in-browser-with-webgpu/)
- [MuScriptor](https://huggingface.co/MuScriptor/muscriptor-large)
- [Open-Source Beat Detection Compared](https://biff.ai/a-rundown-of-open-source-beat-detection-models/)
- [Browser Neural Network Stem Splitting](https://dev.to/aralroca/i-ran-a-neural-network-in-a-browser-tab-to-split-a-song-into-stems-10mk)
