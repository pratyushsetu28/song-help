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
