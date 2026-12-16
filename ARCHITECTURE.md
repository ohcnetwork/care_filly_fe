# Architecture

How CARE Filly records a consultation, gets it transcribed and fills a CARE
form. For setup see [DEVELOPMENT.md](DEVELOPMENT.md).

## Overview

```text
care_fe (host) ──loads remoteEntry.js──▶ manifest.ts ──extends "Scribe"──▶ FillyController
                                                                        │
                                        useFilly + template-builder ◀───┘
                                                    │
              ┌─────────────────────────────────────┴──────────────────────────┐
              ▼                                                                ▼
  care_filly backend (CARE JWT)                                    Medispeak API (scoped token)
  create session + mint token                                   audio segments, commit, poll results
```

The Medispeak account secret never reaches the browser. The `care_filly`
backend creates each session server-side and mints a short-lived,
session-scoped token. Everything after that goes straight from the browser to
Medispeak.

## Recording flow

1. `care_fe` loads this plugin as a federated remote and renders
   `FillyController` on questionnaire forms.
2. On start, `useFilly` reads the open form's fields through the Scribe action
   registry (`questionnaire.forms.list`) and shapes them into Medispeak
   `FieldSpec[]` (`template-builder.ts`).
3. It asks the `care_filly` backend for a session and a scoped token.
4. `VadRecorder` opens the microphone. A client-side Silero VAD
   (`@ricky0123/vad-web`) detects each utterance and encodes it as a standalone
   WAV. Utterances under 0.4 s are dropped and long ones are split at 25 s.
5. Each segment goes to `POST /scribe_sessions/:id/audio/segments`. Medispeak
   transcribes segments as they arrive.
6. On stop, the plugin waits for every upload, commits the session, and polls
   until the transcript and structured result are ready.
7. Extracted values are fuzzy-matched to question labels and written into the
   form (`lib/structured`), then highlighted for review. An answer that already
   exists is never replaced without a click: the clinician chooses Replace,
   Keep both or Keep existing.

Uploading an audio file follows the same path. `segmentAudioFile` decodes the
file and segments it with the same VAD settings, with at most 4 uploads in
flight, and the session is then committed as above.

## Uploads and retries

`SegmentUploader` owns the uploads for one session.

- A segment is retried on network errors and on 408, 429 and 5xx responses,
  with backoff of 1, 2, 4, 8 and 15 seconds, waiting for the `online` event
  while the browser is offline.
- Re-sending a segment is safe because Medispeak treats a repeated `seq` as a
  no-op.
- Other 4xx responses are not retried. A segment that runs out of retries is
  parked and re-sent when the connection returns.
- Before commit, parked segments get one last short pass. If some still failed,
  the session is committed anyway and the clinician is told part of the
  recording may be missing.
- A token that expires mid-session is refreshed once through the backend.

## Local history

Segments are also kept on the device so a recording can be replayed or
processed again.

- **Store:** IndexedDB database `care-filly-audio`, with a `segments` store
  (one row per segment) and a `sessions` store (id, user, time, length, size,
  status). Everything in `segment-store.ts` is best effort and never throws, so
  recording still works if storage is unavailable.
- **Format:** segments are stored as 16-bit 16 kHz mono WAV, half the size of
  the float32 the VAD produces. Uploads send the original encoding.
- **Limits:** per user, the newest 20 sessions, at most 400 MB in total, and no
  older than 48 hours. Expired data is purged when a new recording starts.
- **Scope:** history is keyed by the CARE user id, so people sharing a
  workstation don't see each other's recordings. It is not cleared on logout.
- **Playback:** `mergeWavBlobs` joins a session's segments into one WAV. The
  result contains speech only, because the VAD drops silence.
- **Process again:** creates a new Medispeak session from the form that is open
  now, uploads the stored segments, commits, and fills the form as usual.
- Sessions with no captured speech are discarded and never shown.

## UI

- `FillyController` renders the floating widget in two layouts, the animated
  mascot and a plain icon version, switched by `ENABLE_FILLY_MASCOT`.
- `FillySettingsMenu` is shared by both layouts. It holds the microphone list,
  the language list, audio-file upload and the history view. It opens from the
  gear button, a long press, or a right click on the idle widget.
- The widget can be dragged. Its position is stored per user in
  `localStorage` and clamped to the viewport.

## Gating and preferences

- The `can_use_filly` facility permission is enforced by the backend.
- Each user opts in on their own Filly settings page. The flag, and the
  field-fill speed, live in CARE core's `User.preferences.filly`. This plugin
  has no preference model of its own.
- Microphone, language and widget position are stored in `localStorage`, keyed
  per user.
