# Real-Time Guitar Accompaniment Web App — System Architecture

## Table of Contents
1. [How Existing Apps Work](#1-how-existing-apps-work)
2. [Real-Time Audio Pipeline Design](#2-real-time-audio-pipeline-design)
3. [Hybrid Architecture: On-Device vs Server](#3-hybrid-architecture-on-device-vs-server)
4. [WebSocket Streaming for ML Inference](#4-websocket-streaming-for-ml-inference)
5. [Edge Deployment Strategy](#5-edge-deployment-strategy)
6. [Open-Source Chord Databases](#6-open-source-chord-databases)
7. [Offline-First Architecture](#7-offline-first-architecture)
8. [Mobile Audio Routing Challenges](#8-mobile-audio-routing-challenges)
9. [Complete System Diagram](#9-complete-system-diagram)

---

## 1. How Existing Apps Work

### Chordify
- Ingests audio (YouTube URL, upload, or Spotify link)
- Runs **server-side** source separation and chord recognition
- Uses Constant-Q Transform (CQT) spectrograms fed into a conformer-based acoustic model
- CTC forced alignment module produces time-aligned chord labels
- Result: a scrolling chord timeline synchronized to playback
- **Key insight**: All heavy ML is server-side; the client is a synchronized playback UI

### Yousician / Simply Guitar
- User plays a real instrument into the device microphone
- **On-device pitch detection** compares played notes against expected sheet music/tablature
- Scoring is note-level accuracy + timing, done locally for low latency
- Backing tracks and lesson content streamed from CDN
- Heavier analytics (progress tracking, recommendations) are server-side
- **Key insight**: Real-time feedback (pitch match) must be on-device; lesson content is pre-authored

### GuitarTuna
- Pure on-device FFT-based pitch detection for tuning
- Lightweight enough to run entirely in the browser or native app
- No server component needed for core tuning functionality

### Common Pattern
All these apps split work the same way:
- **On-device**: pitch detection, tuning, real-time feedback (latency-critical)
- **Server-side**: chord recognition from recordings, source separation, content management (compute-heavy, latency-tolerant)

---

## 2. Real-Time Audio Pipeline Design

### Target Latency Budget
For musical accompaniment to feel "live," total round-trip must be **< 30ms**. Breakdown:

| Stage | Budget |
|---|---|
| Mic capture + OS audio buffer | ~5-10ms |
| AudioWorklet processing | ~3ms (128 samples @ 44.1kHz) |
| Analysis (pitch/onset) | ~5-10ms |
| Synthesis/playback scheduling | ~3ms |
| Output buffer | ~5-10ms |
| **Total** | **~20-35ms** |

### Web Audio API Pipeline

```
navigator.mediaDevices.getUserMedia()
        │
        ▼
┌─────────────────────┐
│   MediaStreamSource  │
└─────────┬───────────┘
          │
          ▼
┌─────────────────────┐
│  AudioWorkletNode    │  ← Custom processor running in dedicated thread
│  (analysis-worklet)  │     - Pitch detection (YIN / autocorrelation)
│                      │     - Onset detection
│                      │     - RMS / amplitude envelope
└─────────┬───────────┘
          │ postMessage() to main thread
          ▼
┌─────────────────────┐
│  Main Thread Logic   │  ← Chord inference, UI updates, scheduling
│                      │     - Map detected pitches → chord candidates
│                      │     - Compare against expected progression
│                      │     - Schedule accompaniment playback
└─────────┬───────────┘
          │
          ▼
┌─────────────────────┐
│  AudioWorkletNode    │  ← Synthesis/mixing worklet
│  (synth-worklet)     │     - Mix backing track + accompaniment
│                      │     - Apply effects (reverb, compression)
└─────────┬───────────┘
          │
          ▼
┌─────────────────────┐
│  AudioDestination    │  → Speakers / headphones
└─────────────────────┘
```

### Key Implementation Details

- **AudioWorklet over ScriptProcessorNode**: ScriptProcessorNode is deprecated and runs on the main thread. AudioWorklet runs in a separate thread with a fixed 128-sample frame size (3ms at 44.1kHz).
- **Shared memory via SharedArrayBuffer**: For zero-copy data transfer between worklet thread and main thread (requires `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` headers).
- **Pre-decode all audio assets**: Use `AudioContext.decodeAudioData()` at load time, not during playback.
- **Schedule ahead**: Use `AudioContext.currentTime` to schedule notes 50-100ms ahead for glitch-free playback while maintaining perceived real-time feel.

---

## 3. Hybrid Architecture: On-Device vs Server

### Decision Matrix

| Feature | On-Device | Server-Side | Rationale |
|---|---|---|---|
| Pitch detection | Yes | — | Must be < 10ms, simple FFT/YIN |
| Onset/beat detection | Yes | — | Latency critical for sync |
| Single-chord classification | Yes | — | Small CNN/MLP, < 5ms on ONNX Runtime Web |
| Full-song chord recognition | — | Yes | Requires CQT + conformer, 100MB+ model |
| Source separation (vocals/guitar) | — | Yes | Demucs/MDX-Net, requires GPU |
| Chord progression DB lookup | Both | Both | Cache popular songs offline, fetch others |
| Audio synthesis / effects | Yes | — | Web Audio API handles this natively |
| User progress / social | — | Yes | Standard backend concerns |

### On-Device ML Stack

```
┌─────────────────────────────┐
│  Browser Runtime             │
│                              │
│  ┌────────────────────────┐  │
│  │  ONNX Runtime Web      │  │  ← Primary: 48ms avg inference, WebGPU backend
│  │  (WebAssembly + WebGPU)│  │
│  └────────────────────────┘  │
│            OR                │
│  ┌────────────────────────┐  │
│  │  TensorFlow.js         │  │  ← Alternative: larger ecosystem, 69ms avg
│  │  (WebGL / WebGPU)      │  │
│  └────────────────────────┘  │
│                              │
│  Models (cached in IndexedDB):│
│  - pitch_detector.onnx (~2MB)│
│  - chord_classifier.onnx     │
│  -   (~5MB, 12 major/minor)  │
│  - onset_detector.onnx (~1MB)│
└─────────────────────────────┘
```

**Recommendation**: Use **ONNX Runtime Web** as primary runtime. It benchmarks ~30% faster than TF.js for inference, and ONNX is the standard export format for PyTorch models (which dominate MIR research).

### Server-Side ML Stack

```
┌──────────────────────────────┐
│  Python Backend (FastAPI)     │
│                               │
│  - Demucs v4 (source sep)    │  ← GPU required, ~2s per 30s audio
│  - BTC / ChordNet (full song)│  ← CQT → transformer, ~1s per song
│  - Madmom (beat tracking)    │  ← CPU ok, ~0.5s per song
│                               │
│  Served via:                  │
│  - REST for batch processing  │
│  - WebSocket for streaming    │
└──────────────────────────────┘
```

---

## 4. WebSocket Streaming for ML Inference

### When to Use WebSocket vs REST

- **REST**: Full-song analysis (user uploads a file or provides URL → get chords back in 2-5s)
- **WebSocket**: Live jam mode where server-side model enhances real-time detection

### WebSocket Protocol Design

```
Client                              Server
  │                                    │
  │─── WS Connect ────────────────────▶│
  │◀── { type: "ready", sampleRate } ──│
  │                                    │
  │─── { type: "audio_chunk",         │
  │      data: Float32Array (4096),    │
  │      timestamp: 1234567 } ────────▶│
  │                                    │  ← Server buffers chunks,
  │                                    │    runs VAD + inference
  │◀── { type: "chord_result",        │
  │      chord: "Am",                  │
  │      confidence: 0.92,             │
  │      beat_position: 2.5,           │
  │      timestamp: 1234567 } ─────────│
  │                                    │
  │─── audio_chunk ───────────────────▶│
  │◀── chord_result ───────────────────│
  │         ... continuous ...          │
```

### Implementation

```python
# Server: FastAPI + WebSocket
@app.websocket("/ws/analyze")
async def analyze_stream(websocket: WebSocket):
    await websocket.accept()
    buffer = AudioBuffer(hop_size=4096, sample_rate=44100)

    async for message in websocket.iter_bytes():
        chunk = np.frombuffer(message, dtype=np.float32)
        buffer.append(chunk)

        if buffer.ready():  # enough samples for one inference window
            features = extract_cqt(buffer.get_window())
            chord, confidence = model.predict(features)
            await websocket.send_json({
                "type": "chord_result",
                "chord": chord,
                "confidence": confidence,
                "timestamp": buffer.timestamp
            })
```

### Latency Expectations
- Chunk size of 4096 samples at 44.1kHz = ~93ms of audio per chunk
- Network round-trip (same region): ~10-30ms
- Server inference: ~20-50ms
- **Total additional latency from server path: ~120-170ms**
- This is acceptable for "enhanced" detection, NOT for primary real-time feedback

### Fusion Strategy
The client runs lightweight on-device pitch/chord detection for immediate feedback (< 30ms) and simultaneously streams to server for higher-accuracy chord recognition. When server results arrive, they correct/confirm the on-device prediction:

```
Time ──────────────────────────────────────────────▶

On-device:   [Am?]   [Am?]   [Am]    [C?]    [C]
              │        │       │       │       │
Server:       ·────────·───[Am ✓]─────·───[C ✓]
                    ~150ms lag
```

---

## 5. Edge Deployment Strategy

### Recommended: Fly.io for GPU Inference + Cloudflare for Static/Light Inference

```
┌─────────────────────────────────────────────────┐
│                   Cloudflare                      │
│                                                   │
│  Workers (300+ PoPs)          R2 Storage          │
│  ├─ API routing               ├─ Song chord DB   │
│  ├─ Auth / rate limiting       ├─ ML model files  │
│  └─ Light inference            └─ Audio assets    │
│     (Whisper for audio tag)                       │
│                                                   │
│  Workers AI                   CDN                 │
│  └─ Sub-100ms for small       └─ Static assets   │
│     models at edge                                │
└──────────────────┬────────────────────────────────┘
                   │ (heavy ML routed to Fly.io)
                   ▼
┌─────────────────────────────────────────────────┐
│              Fly.io (GPU Regions)                 │
│                                                   │
│  Machines with L40S GPU                           │
│  ├─ Demucs source separation                     │
│  ├─ Full-song chord recognition                  │
│  └─ Beat/downbeat tracking                       │
│                                                   │
│  Scale to zero when idle                          │
│  Cold start: 8-20s (mitigate with min_machines=1)│
└─────────────────────────────────────────────────┘
```

### Why Not Cloudflare Workers AI Alone?
- Workers AI supports Whisper and text models, but NOT custom audio ML models (Demucs, BTC)
- No custom ONNX model upload to Workers AI as of 2026
- 50ms CPU time limit per request on Workers (insufficient for heavy inference)

### Why Not Fly.io Alone?
- Limited PoP locations compared to Cloudflare (30 vs 300+)
- Overkill for static asset serving and API routing
- GPU machines are expensive to keep warm everywhere

### Cold Start Mitigation
- Keep `min_machines=1` in primary regions (US-East, EU-West, Asia-Pacific)
- Use Fly.io's "auto stop/start" with 60s idle timeout
- Pre-warm on first WebSocket connection attempt
- Queue requests during cold start, show "preparing analysis..." UI

---

## 6. Open-Source Chord Databases

### Available Resources

| Source | Format | Size | License | Notes |
|---|---|---|---|---|
| **ChordSheetJS** | ChordPro parser | Library | MIT | Parse/render ChordPro format in JS |
| **OpenSong** | XML-based | 1000s of songs | GPL | Church/worship focus, community contributed |
| **OpenChord** | ChordPro | Growing | MIT | React Native app with open API (beta) |
| **OpenSongbook** | Embedded DB | Variable | Open source | Self-hosted, no external DB needed |
| **JustinGuitar Community** | ChordPro files | 100s | Community | Free downloads, user-contributed |
| **Hooktheory TheoryTab** | Custom JSON | 12,000+ | API access | Requires API key, academic-friendly |

### Legal Considerations
- **Chord progressions are NOT copyrightable** (facts, not creative works)
- **Lyrics ARE copyrightable** — never store/display lyrics without license
- **Song metadata** (title, artist, key, tempo) is factual and freely usable
- Strategy: Store only chord progressions + metadata, link to licensed lyrics providers

### Recommended Data Model

```typescript
interface SongChordData {
  id: string;
  title: string;
  artist: string;
  key: string;            // e.g., "Am"
  tempo: number;          // BPM
  timeSignature: [number, number]; // e.g., [4, 4]
  sections: Section[];
  source: "community" | "ml_generated" | "verified";
}

interface Section {
  name: string;           // "verse", "chorus", "bridge"
  bars: Bar[];
}

interface Bar {
  beats: number;          // usually 4
  chords: ChordEvent[];
}

interface ChordEvent {
  chord: string;          // "Am7", "G/B", "Cmaj9"
  beat: number;           // 1-indexed beat position
  duration: number;       // in beats
}
```

---

## 7. Offline-First Architecture

### Service Worker + Cache Strategy

```
┌──────────────────────────────────────────┐
│  Service Worker                           │
│                                           │
│  Cache Strategies:                        │
│  ├─ App Shell: Cache-First               │
│  │   (HTML, CSS, JS, WASM)               │
│  │                                        │
│  ├─ ML Models: Cache-First               │
│  │   (pitch_detector.onnx, etc.)         │
│  │   Stored in Cache API (not IndexedDB)  │
│  │   Total: ~8MB                          │
│  │                                        │
│  ├─ Song Data: Stale-While-Revalidate    │
│  │   (chord progressions, metadata)       │
│  │   Stored in IndexedDB via Dexie.js     │
│  │                                        │
│  ├─ Audio Assets: Cache-First             │
│  │   (backing tracks, samples)            │
│  │   Stored in Cache API                  │
│  │                                        │
│  └─ API Calls: Network-First             │
│      (user progress, social, search)      │
│      Queue offline mutations for sync     │
└──────────────────────────────────────────┘
```

### IndexedDB Schema (via Dexie.js)

```typescript
const db = new Dexie("SongHelpDB");
db.version(1).stores({
  songs: "id, title, artist, key, *tags",
  favorites: "songId, addedAt",
  practiceHistory: "++id, songId, timestamp, score",
  offlineQueue: "++id, action, payload, createdAt"
});
```

### iOS Constraints
- **50MB cache limit** on iOS Safari for PWAs — budget carefully:
  - App shell + JS/WASM: ~3MB
  - ML models: ~8MB (must prioritize which models to cache)
  - Song data (500 songs): ~2MB
  - Audio samples/backing tracks: ~30MB max
  - **Total: ~43MB** (tight but feasible)
- **No background sync** on iOS — sync on app foreground
- **Storage can be evicted** under pressure — re-download gracefully

### Offline Feature Matrix

| Feature | Offline? | Notes |
|---|---|---|
| Tuner | Yes | On-device pitch detection |
| Metronome | Yes | Web Audio oscillator |
| Chord reference | Yes | Cached diagrams + audio |
| Play along (cached songs) | Yes | Cached chord data + synth |
| Detect chords from mic | Partial | On-device model only (lower accuracy) |
| Full song analysis | No | Requires server GPU |
| Search new songs | No | Requires network |
| Sync progress | Queued | Syncs when online |

---

## 8. Mobile Audio Routing Challenges

### iOS Safari

| Issue | Impact | Mitigation |
|---|---|---|
| Audio requires user gesture | No autoplay | Show "Tap to Start" screen, resume AudioContext on tap |
| getUserMedia reroutes audio to speaker | Bluetooth headphones stop working for output when mic is active | Use `setSinkId()` where available; warn users |
| No background audio for PWAs | App stops when backgrounded | Warn users; this is a hard iOS limitation |
| 50MB cache limit | Limited offline content | Prioritize core models, lazy-load extras |
| No Web Bluetooth | Cannot connect to BLE MIDI controllers | Native app required for this feature |
| WebRTC required for simultaneous input/output | Complex audio routing | Use `createMediaStreamDestination()` for monitoring |

### Android Chrome
- Generally more permissive than iOS
- `getUserMedia` works well alongside audio output
- Background audio possible with proper `MediaSession` API usage
- Larger cache limits (~unlimited with persistent storage permission)

### Bluetooth Latency
- **Bluetooth Classic (A2DP)**: 100-300ms latency — unusable for real-time playing
- **Bluetooth LE Audio (LC3)**: 20-30ms — acceptable but not ideal
- **Wired headphones**: < 5ms — recommended
- **Strategy**: Detect Bluetooth connection, show warning: "For best experience, use wired headphones. Bluetooth adds 100-300ms delay."

```typescript
// Detect output device type
navigator.mediaDevices.enumerateDevices().then(devices => {
  const output = devices.find(d => d.kind === "audiooutput" && d.deviceId === "default");
  // Heuristic: check if label contains "Bluetooth" or "BT"
  if (output?.label?.match(/bluetooth|bt|airpod|wireless/i)) {
    showBluetoothWarning();
  }
});
```

### Recommended Mobile Audio Setup

```typescript
async function initAudio() {
  const ctx = new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });

  // iOS requires resume after user gesture
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,  // We want raw guitar signal
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      sampleRate: 44100
    }
  });

  const source = ctx.createMediaStreamSource(stream);
  // ... connect to analysis worklet
}
```

---

## 9. Complete System Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              CLIENT (PWA)                                │
│                                                                          │
│  ┌──────────────┐    ┌───────────────────────────────────────────────┐  │
│  │   UI Layer    │    │           Web Audio API Graph                 │  │
│  │  (React/Vue)  │    │                                               │  │
│  │               │    │  Mic ──▶ AnalysisWorklet ──▶ Main Thread     │  │
│  │  - Chord      │◀───│              │                    │           │  │
│  │    display     │    │              │              ┌─────▼────────┐ │  │
│  │  - Fretboard   │    │              │              │ ONNX Runtime │ │  │
│  │  - Score       │    │              │              │  Web (WASM/  │ │  │
│  │  - Lyrics sync │    │              │              │  WebGPU)     │ │  │
│  │  - Settings    │    │              │              │              │ │  │
│  │               │    │              │              │ pitch_det    │ │  │
│  │               │    │              │              │ chord_class  │ │  │
│  │               │    │              │              │ onset_det    │ │  │
│  │               │    │              │              └──────────────┘ │  │
│  │               │    │              │                    │           │  │
│  │               │    │              ▼                    ▼           │  │
│  │               │    │  SynthWorklet ◀── Scheduling ◀── Results    │  │
│  │               │    │       │                                       │  │
│  │               │    │       ▼                                       │  │
│  │               │    │   Speakers                                    │  │
│  └──────────────┘    └───────────────────────────────────────────────┘  │
│         │                         │                                      │
│  ┌──────▼──────┐          ┌──────▼───────┐                              │
│  │  IndexedDB   │          │  WebSocket   │                              │
│  │  (Dexie.js)  │          │  Client      │                              │
│  │              │          └──────┬───────┘                              │
│  │ - songs      │                 │                                      │
│  │ - favorites  │                 │                                      │
│  │ - history    │                 │                                      │
│  │ - offline Q  │                 │                                      │
│  └──────────────┘                 │                                      │
│                                   │                                      │
│  ┌────────────────┐               │                                      │
│  │ Service Worker  │               │                                      │
│  │ (Workbox)       │               │                                      │
│  │ - App shell     │               │                                      │
│  │ - ML models     │               │                                      │
│  │ - Audio assets  │               │                                      │
│  └────────────────┘               │                                      │
└────────────────────────────────────┼─────────────────────────────────────┘
                                     │
                          ┌──────────▼──────────┐
                          │   Cloudflare Edge    │
                          │                      │
                          │  Workers             │
                          │  ├─ API Gateway      │
                          │  ├─ Auth (JWT)       │
                          │  ├─ Rate limiting    │
                          │  └─ WS proxy         │
                          │                      │
                          │  R2 Storage          │
                          │  ├─ Song chord DB    │
                          │  ├─ Model files      │
                          │  └─ Audio samples    │
                          │                      │
                          │  D1 Database         │
                          │  ├─ User accounts    │
                          │  ├─ Progress data    │
                          │  └─ Community chords │
                          │                      │
                          │  KV Store            │
                          │  └─ Session cache    │
                          └──────────┬───────────┘
                                     │
                          ┌──────────▼──────────┐
                          │   Fly.io (GPU)       │
                          │                      │
                          │  FastAPI + WebSocket  │
                          │  ├─ Demucs v4        │
                          │  │  (source sep)     │
                          │  ├─ BTC / ChordNet   │
                          │  │  (chord recog)    │
                          │  ├─ Madmom           │
                          │  │  (beat tracking)  │
                          │  └─ Whisper          │
                          │     (audio tagging)  │
                          │                      │
                          │  L40S GPU            │
                          │  min_machines=1      │
                          │  3 regions           │
                          └─────────────────────┘
```

### Data Flow Summary

**Flow 1: Real-Time Jam Mode (latency-critical)**
```
Mic → AudioWorklet (3ms) → ONNX pitch/chord (5ms) → UI update + synth scheduling
Total: ~20-30ms — fully on-device, works offline
```

**Flow 2: Enhanced Detection (background, corrective)**
```
Mic → AudioWorklet → chunk buffer (93ms) → WebSocket → Fly.io GPU (50ms) → WebSocket → correction
Total: ~150-200ms — supplements on-device, requires network
```

**Flow 3: Song Analysis (one-time, async)**
```
User provides URL/file → REST API → Cloudflare Worker → Fly.io GPU
→ Source separation + chord recognition + beat tracking (~5-10s)
→ Store results in R2/D1 → Return chord timeline to client → Cache in IndexedDB
```

**Flow 4: Practice Session (mixed)**
```
Load cached song data from IndexedDB → Start playback + mic analysis
→ On-device chord matching → Score calculation → Store in IndexedDB
→ Sync to D1 when online
```

---

## Technology Stack Summary

| Layer | Technology | Rationale |
|---|---|---|
| Frontend Framework | React + TypeScript | Component model fits audio UI well |
| Audio Processing | Web Audio API + AudioWorklet | Only viable option for low-latency browser audio |
| On-Device ML | ONNX Runtime Web (WASM/WebGPU) | Fastest browser inference, PyTorch-compatible |
| Offline Storage | IndexedDB (Dexie.js) + Cache API | Structured data + binary assets |
| PWA | Workbox | Battle-tested service worker toolkit |
| Edge / API | Cloudflare Workers + R2 + D1 | Global edge, cheap, integrated |
| GPU Backend | Fly.io + FastAPI | GPU machines, scale-to-zero, WebSocket support |
| ML Models | Demucs, BTC, Madmom, custom ONNX | Best-in-class open-source MIR models |
| Chord Format | ChordPro (parsed by ChordSheetJS) | Industry standard, MIT-licensed parser |
| Real-Time Comms | WebSocket (native) | Full-duplex, low overhead vs HTTP |

---

## Cost Estimate (Monthly, 1000 DAU)

| Component | Cost |
|---|---|
| Cloudflare Workers (free tier → paid) | $5-25 |
| Cloudflare R2 (10GB storage) | $2 |
| Cloudflare D1 | $5 |
| Fly.io GPU (1x L40S, 3 regions, ~8h/day active) | $200-400 |
| Domain + misc | $15 |
| **Total** | **~$230-450/mo** |

The biggest cost driver is GPU inference. Strategies to reduce:
- Aggressively cache analysis results (most users play the same popular songs)
- Process songs once, serve results to all users
- Use on-device models as primary, server as enhancement
- Scale GPU machines to zero during off-peak hours
