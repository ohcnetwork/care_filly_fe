# CARE Filly

Dictate a consultation and let CARE fill the form. CARE Filly adds an AI
assistant to CARE questionnaires. A clinician records the conversation, Filly
transcribes it with [Medispeak](https://medispeak.ohc.network), and the values
it finds are written into the matching form fields for the clinician to review.

## What you can do

- **Record a consultation.** Tap the floating Filly button, talk as usual, and
  tap stop. Filly sends your speech for transcription while you record, so
  results arrive soon after you finish.
- **Have the form filled for you.** Values found in the conversation are
  matched to the form's questions and entered. Each one is highlighted and
  scrolled into view so you can check it.
- **Upload a recording instead.** Choose **Upload audio file** in the settings
  menu to process an existing audio file of up to 100 MB.
- **Fix mistakes without re-recording.** Edit the transcript and retry, or
  **Reprocess** to run the saved audio again.
- **Keep your own answers.** If a question already has an answer, Filly asks
  whether to **Replace** it, **Keep both**, or **Keep existing**. It never
  overwrites an answer without your click.
- **Pick your microphone and language.** Open the settings menu with a right
  click on the Filly button, a long press, or the gear icon. Choose the
  microphone and the spoken language. Both are remembered for your user.
- **Replay and reuse recent recordings.** **Recording history** in the same menu
  lists your latest recordings. Play one back as a single clip, **Process
  again** to fill a form from it, or delete it.
- **Move the button.** Drag Filly away from a page's own buttons. Double-click
  it, or press and hold, to send it back to its corner.
- **Choose how fast fields fill.** Instant, Fast or Normal, on your Filly
  settings page.

## In the patient's record

Filly writes into the form as an ordinary clinician would, so the answers are
saved, printed and audited like any other CARE questionnaire answers. Nothing
is saved until you save the form.

## Good to know

- Your speech is sent to Medispeak for transcription. The Medispeak account
  secret stays on the CARE server and never reaches the browser.
- Filly needs microphone permission in the browser.
- If the connection drops while you record, Filly keeps retrying the upload and
  warns you at the end if part of the recording could not be sent.
- Recordings in your history stay on this device only. Filly keeps your latest
  20 for 48 hours, and you can delete any of them, or all of them, from the
  history.
- Filly is off until you turn it on from your user menu.

## Getting started

CARE Filly needs CARE 3.1 or later. Setup has a backend part and a frontend
part.

1. Get a [Medispeak account](https://medispeak.ohc.network) and ask for the
   account API key and the API base URL for your deployment.
2. Install and enable the `care_filly` backend plugin in your CARE deployment.
   Set `MEDISPEAK_BASE_URL` and `MEDISPEAK_API_KEY` in its configuration, run
   its migrations and restart the backend. Keep the API key on the backend
   only.
3. A CARE administrator installs **CARE Filly** from the Apps page and sets the
   plugin config `MEDISPEAK_API_URL` to the Medispeak v2 API root. This is a
   public URL, not the account secret. To limit the spoken languages offered,
   also set `FILLY_LANGUAGES`, for example `"ta,en"`.
4. Grant the people who should use Filly the `can_use_filly` facility
   permission.
5. Each user turns Filly on from **Filly** in their user menu.

The package's backend health check is `/api/care_filly/healthz`. It confirms
that the backend plugin is installed, not that the Medispeak credentials are
valid. Missing or invalid credentials stop sessions from being created.

For developers: [DEVELOPMENT.md](DEVELOPMENT.md) covers setup, configuration
and scripts, and [ARCHITECTURE.md](ARCHITECTURE.md) describes how recording,
uploads and local history work. Licensed under MIT.
