# Development

How to set up, configure, build and test CARE Filly locally. For a user-facing
overview see [README.md](README.md); for how the pieces fit together see
[ARCHITECTURE.md](ARCHITECTURE.md).

## Prerequisites

- **Node.js ≥ 22.9.0**
- A running [care_fe](https://github.com/ohcnetwork/care_fe) instance that loads this plugin
- The [care_filly](https://github.com/ohcnetwork/care_filly) CARE backend plugin, auto-detected via `window.CARE_API_URL` and served under `/api/care_filly/v1`
- A Medispeak account with an API root and an account key. The key goes on the backend, never in this repo or a browser build.

## Setup

```bash
# 1. Configure environment (optional, see "Configuration" below)
cp .env.example .env

# 2. Install dependencies
npm install

# 3. Start the dev server (build:watch + preview on port 10122)
npm start
```

`npm start` runs two processes concurrently:

| Script        | What it does                                            |
| ------------- | ------------------------------------------------------- |
| `build:watch` | Nodemon watches `src/` and runs `vite build` on changes |
| `preview`     | Serves built assets on **port 10122** with CORS enabled |

## Registering the plugin in care_fe

Register the plugin in care_fe via the admin panel:

```json
{
  "url": "http://localhost:10122/assets/remoteEntry.js",
  "name": "care_filly_fe",
  "config": {
    "MEDISPEAK_API_URL": "https://api.medispeak.example/api/v2"
  }
}
```

care_fe loads `remoteEntry.js` and mounts `FillyController` on forms that
expose the `Scribe` extension point. Everything under `config` is published to
the plugin at runtime as `window.__CARE_PLUGIN_RUNTIME__`.

## Configuration

Every setting is read from the plugin `config` first and falls back to a
build-time `REACT_*` environment variable. Plugin config is preferred for
deployments: it needs no rebuild and can differ per environment.

| Plugin config key     | Env fallback                | Purpose                                                                    |
| --------------------- | --------------------------- | -------------------------------------------------------------------------- |
| `MEDISPEAK_API_URL`   | `REACT_MEDISPEAK_API_URL`   | Medispeak v2 API root. Required: the browser uploads audio straight to it. |
| `FILLY_LANGUAGES`     | `REACT_FILLY_LANGUAGES`     | Comma-separated ISO codes offered as spoken languages. Default: auto only. |
| `ENABLE_FILLY_MASCOT` | `REACT_ENABLE_FILLY_MASCOT` | The animated mascot is on by default. Set to `"false"` for the plain UI.   |

> Vite bakes `REACT_*` variables in at **build time** (`envPrefix: "REACT_"`).
> Rebuild after editing `.env`; editing it without rebuilding changes nothing.

Plugin config is read at call time, never at module scope, because care_fe
publishes it from an effect after the plugin loads.

Supported language codes: `en`, `hi`, `ta`, `te`, `ml`, `kn`, `bn`, `mr`, `gu`,
`pa`, `as`, `ur`, `ne`, `kok`, `ks`, `sd`, `sa`, `sat`, `mni`, `brx`, `mai`,
`doi`, plus `auto`.

The backend plugin has its own settings, `MEDISPEAK_BASE_URL` and
`MEDISPEAK_API_KEY`. Without them, session creation returns 502.

## Scripts

| Command                | What it does                                |
| ---------------------- | ------------------------------------------- |
| `npm start`            | Build in watch mode and serve on port 10122 |
| `npm run build`        | Production build (`vite build`)             |
| `npm run preview`      | Serve built assets on port 10122            |
| `npm run lint`         | ESLint over `src/`                          |
| `npm run lint-fix`     | ESLint with `--fix`                         |
| `npm run format`       | Prettier over `src/`                        |
| `npm run sort-locales` | Sort the keys in `public/locale/*.json`     |

Type-check with `npx tsc -p tsconfig.app.json --noEmit`. A bare
`tsc --noEmit` passes without checking anything, because the root
`tsconfig.json` is a solution file with `files: []`.

## Translations

User-facing strings go through i18next. Add English strings to
`public/locale/en.json` and run `npm run sort-locales`. Other languages are
managed separately and should not be edited by hand.

## Project structure

```text
src/
├── manifest.ts                 # Plugin manifest (routes, extension points, nav items)
├── routes.tsx                  # User Filly settings page route
├── index.tsx                   # Module-federation entry and exports
├── components/filly/
│   ├── FillyController.tsx     # Floating widget, recording states, form auto-fill
│   ├── FillySettingsMenu.tsx   # Mic, language and other-features menu (both layouts)
│   ├── RecordingHistoryPanel.tsx # Local recording history list
│   ├── AudioPlayer.tsx         # Playback control for a stored recording
│   ├── FillyAvatar.tsx         # Animated mascot
│   ├── FillyProfileSection.tsx # Profile opt-in section
│   ├── FillySettingsPage.tsx   # User settings page
│   └── FieldFillDelaySettings.tsx
├── hooks/
│   ├── useFilly.ts             # Recording and Medispeak session lifecycle
│   ├── useFillyLanguage.ts     # Language options and per-user selection
│   ├── useFillyPreference.ts   # Per-user opt-in via CARE User.preferences
│   ├── useMicrophoneDevices.ts # Microphone list and selection
│   └── useRecordingHistory.ts  # Local history list and actions
└── lib/
    ├── filly-be.ts             # care_filly backend URL (from window.CARE_API_URL)
    ├── plugin-config.ts        # Host-supplied runtime plugin config
    ├── medispeak-api.ts        # Session and token seam, direct Medispeak calls
    ├── filly-engine.ts         # VadRecorder (Silero VAD) and audio-file segmentation
    ├── segment-uploader.ts     # Segment uploads with retries
    ├── segment-store.ts        # IndexedDB store for local history
    ├── recording-history.ts    # History user scoping and merged playback audio
    ├── wav.ts                  # WAV merge and 16-bit conversion
    ├── template-builder.ts     # Form fields to Medispeak FieldSpec[]
    ├── structured/             # Structured data matching and form fill
    └── types/filly.ts
```

## Tech stack

React 19 · TypeScript · Vite · Module Federation · Tailwind CSS · Radix UI ·
`@ricky0123/vad-web`
