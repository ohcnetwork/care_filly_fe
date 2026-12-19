# Filly voice agent: how it works

Filly is the assistant inside CARE. You talk to it, and it works the screen for you: it opens pages, finds patients and encounters, and clicks and types through the forms, like a person sitting at the keyboard. This document explains how that works end to end.

## What the user sees

1. The user clicks Filly (or its microphone) and speaks: "Open Ramesh Kumar's encounter", "Go to patients and search for Meera", "Click save".
2. Filly answers in a small text bubble. It does not speak back.
3. A green arrow flies out of Filly to the button or field it is about to use, with a one-word label ("clicking", "typing", "opening"), then it acts.
4. The conversation is continuous. There is no push-to-talk, and the user can talk over Filly to interrupt it.

## The big picture

```mermaid
flowchart LR
  subgraph Browser["Browser (CARE + the Filly plugin)"]
    Mic["Microphone"] --> Agent["Filly agent<br/>(care_filly_fe)"]
    Agent --> Page["The CARE page<br/>(DOM)"]
    Agent --> Speaker["Speaker + text bubble"]
  end
  Agent <-- "WebSocket (audio, transcripts, tool calls)" --> Relay["Medispeak relay<br/>(Rails)"]
  Relay <-- "WebSocket + service-account token" --> Vertex["Gemini 3.8 Live<br/>on Vertex AI (asia-south1)"]
```

Three parts:

| Part | Where | Job |
| --- | --- | --- |
| Filly agent | `care_filly_fe` (a plugin loaded into care_fe) | Captures the mic, shows the page to the model, shows its replies as text, and carries out the model's actions on the page. |
| Relay | Medispeak (`backend`, Rails) | Holds the credentials and passes messages between the browser and Google. Authorizes, limits and meters each session. |
| Model | Gemini 3.8 Live on Vertex AI | Hears the audio, decides what to do, calls tools, and replies. |

The relay exists because Vertex's Live API is server-to-server only. A browser cannot send the required auth header on a WebSocket, and the Google Cloud service-account token must never reach the browser.

## How Filly can use the page

The model never sees pixels and never gets access to the app's code. It gets two things: a list of what is on the screen, and a small set of tools.

### 1. Seeing: the screen as a numbered list

`src/lib/agent/screen.ts` reads the live page and turns the visible, usable controls (links, buttons, inputs, tabs, menu items, checkboxes and so on) into a numbered list:

```json
{
  "url": "/facility/abc/patients",
  "title": "Patients",
  "elements": [
    { "id": 1, "role": "link", "name": "Home" },
    { "id": 2, "role": "input", "name": "Search by name", "value": "" },
    { "id": 3, "role": "button", "name": "Register patient" }
  ]
}
```

- Names come from the accessible name: `aria-label`, linked labels, placeholder, or the visible text.
- When a dialog is open, only the dialog's controls are listed.
- Password values are never included. Filly's own widgets are never listed.
- The list is capped at 150 elements.
- The numbers change on every screen. They are only valid for the latest list.

### 2. Acting: tools

The model can call these tools (`src/lib/agent/live/tools.ts`):

| Tool | What it does |
| --- | --- |
| `look` | Returns the current screen list. |
| `click(id)` | Clicks an element by its number. |
| `type(id, text)` | Types into a field, replacing its value. |
| `scroll(direction)` | Scrolls up or down. |
| `back` | Goes back. |
| `open(path)` | Goes to an in-app path. |
| `find_patient(name)` | Searches patients through the CARE API. One match opens the patient; several come back for the user to choose. |
| `open_encounter(name)` | Same, for the patient's active encounter. |

Every tool that acts waits a moment for the page to settle and then returns the new screen list with its result. That is what lets Filly chain steps ("open patients, search Meera, open the first result") without asking you anything in between: each action tells the model what the screen looks like now.

### 3. The loop

```mermaid
sequenceDiagram
  participant U as Clinician
  participant F as Filly (browser)
  participant M as Gemini Live
  U->>F: speaks ("open Meera's encounter")
  F->>M: mic audio, streamed as it is spoken
  M-->>F: transcript of what was heard
  M->>F: tool call: find_patient("Meera")
  F->>F: runs it (CARE API), arrow flies, page opens
  F->>M: result + the new screen list
  M->>F: tool call: click(7)
  F->>M: result + the new screen list
  M-->>F: reply as a transcript ("Opened Meera's encounter.")
  F-->>U: types the bubble text
```

The model decides the next step each time. Filly only executes it and reports back.

## Why it is safe

Filly acts for a clinician in a clinical system, so the actions are fenced in on the browser side. The model cannot get around these, because they are enforced in the plugin, not in the prompt.

- **Confirmation before risky clicks.** Buttons named like delete, remove, discard, discharge, submit, save, sign, confirm, pay, dispense, discontinue, terminate, log out and similar are held: the arrow waits and counts down for 3 seconds. The user can press Stop or just move the mouse to cancel.
- **Stop at any time.** Esc once cancels the current step; Esc twice ends Filly. The stop button in the pill also ends everything.
- **No secrets, no files.** Filly will not type into password, file, checkbox or radio inputs, and never reads password values.
- **Stays inside CARE.** `open` only accepts in-app paths (starting with `/`), so a plan can never send the user to another site.
- **Stale screens are refused.** If the page changed since the model last looked, a click or type is rejected with "call look first" instead of hitting a wrong element.
- **No invented data.** The instructions tell the model to ask for missing details instead of making up names, ages, numbers or diagnoses, and to say what it is about to do before a destructive click.
- **Hands off to forms.** When a command opens a form that has its own Filly recorder, the agent stops and releases the microphone for it.

## How the audio and the relay work

- **Mic to model.** The browser captures the mic and converts it to 16 kHz, 16-bit mono PCM in 50 ms frames (`src/lib/agent/live/audio.ts`; an AudioWorklet, with a fallback). Frames go up the WebSocket as they are produced. Google's own voice detection decides when the user has finished a sentence.
- **Replies are text only.** The model still generates its reply as audio (the Live model has no text-only output), but the plugin does not play it. Only the transcript is shown.
- **Transcripts.** The model sends text of what it heard and what it said. The text is what fills the bubble.
- **Notes on the screen.** Replies are typed beside the control Filly last pointed at, not in a chat window. To explain where something is or share an idea, the model calls `point_out` with a few words and a control number: Filly flies its arrow there and types the note beside it, without clicking.
- **The relay** (`Scribe::LiveEndpoint` and `Scribe::LiveRelay` in Medispeak):
  - The route is `GET /api/v2/scribe_sessions/:id/live?token=…`. The token is the same short-lived, single-session `mss_` token Filly already uses for other Medispeak calls. It goes in the query because browsers cannot set headers on a WebSocket, and the parameter is filtered from the logs.
  - It checks the token belongs to that session, the session has not expired, and a live model is configured.
  - It opens the connection to Vertex with a service-account access token, then passes messages both ways. Audio and transcripts are not stored or logged.
  - It rewrites the browser's first message so only whitelisted settings get through, and it forces the model, audio replies and transcripts on. The browser cannot choose a different model.
  - It limits a connection to 10 minutes and records token usage when the connection ends.
- **Reconnects.** If a connection ends without the user stopping it, the plugin reconnects automatically (up to three quick failures in a row). Conversation memory does not carry over a reconnect. Live mode also stops by itself after 60 seconds with nothing said or done.

## Fallback

If live voice is not set up on the server, or the user has switched "Live voice" off on the Filly settings page (stored in their CARE user preferences as `live_enabled`, on by default), the plugin falls back to the older path (see [filly-plan-agent.md](./filly-plan-agent.md)): a voice-activity detector cuts each spoken command, Medispeak transcribes it, and a text planner (`/plan`) returns the next steps one round at a time. Typed commands still use that planner. The actions and safety rules are shared by both paths.

## Setup

On the Medispeak side:

1. The Vertex AI provider must exist with a service-account key (this is what the other Vertex models already use).
2. Add an AI model: provider Vertex AI, model id `gemini-3.8-live`, capability `supports_live` set to true.
3. Add a System-scope model assignment for function `live` pointing at that model, with option `vertex_location` set to `asia-south1`.
4. Optional: add a price row for the model so usage is costed. Without it, usage is recorded with a cost of 0.

With no `live` assignment, the live route answers 503 and Filly uses the fallback.

On the plugin side, nothing extra: it uses the same Medispeak URL (`MEDISPEAK_API_URL` in the plugin config) as the rest of Filly.

Notes on the model: `gemini-3.8-live` is available in `asia-south1`, which keeps data in India. Older Live models are not available in that region, and the `global` endpoint is blocked by the organization's policy in the current project.

## Privacy

- The audio goes from the browser through Medispeak to Google Vertex AI in the configured region. It is not stored by Medispeak.
- The model also receives the names and current values of the controls on the page (except passwords), and the results of the CARE searches it asks for. That can include patient names. Treat the live agent like any other PHI-handling feature when reviewing it.
- Use Vertex's data terms for the project. Do not point this at a consumer or free-tier Gemini key.

## Where the code is

Plugin (`care_filly_fe`):

| File | Role |
| --- | --- |
| `src/components/filly/FillyAgent.tsx` | The UI: arrow, bubble, pill, confirm countdown, Esc handling, and live/fallback switching. |
| `src/hooks/useLiveAgent.ts` | Starts and stops the live session, idle timer, reconnects, mic mute. |
| `src/lib/agent/live/live-agent.ts` | The WebSocket client: setup, audio frames, transcripts, tool calls. |
| `src/lib/agent/live/audio.ts` | Mic capture. |
| `src/lib/agent/live/tools.ts` | The tool list and how each one runs. |
| `src/lib/agent/screen.ts` | Reads the page into the numbered list. |
| `src/lib/agent/actions.ts` | The actual click, type, scroll, search and open actions, with the safety checks. |
| `src/lib/agent/instructions.ts` | Who Filly is and how it should behave. |
| `src/lib/medispeak-api.ts` | Medispeak calls, including `openLiveSocket`. |

Medispeak (`backend`):

| File | Role |
| --- | --- |
| `app/services/scribe/live_endpoint.rb` | The WebSocket route: authentication and checks. |
| `app/services/scribe/live_relay.rb` | The browser-to-Vertex relay and metering. |
| `app/services/llm/adapters/vertex_ai.rb` | `live_target`: the Vertex host, model path and access token. |
| `app/models/model_assignment.rb`, `app/models/ai_model.rb`, `app/models/usage_event.rb` | The `live` function and `supports_live` capability. |
| `app/services/llm/config_resolver.rb` | Resolves the `live` model; no assignment means live is off. |

## Adding a new ability

1. Add the action in `src/lib/agent/actions.ts` (it gets the same safety context as the others).
2. Declare it in `LIVE_TOOLS` and handle it in `runLiveTool` in `src/lib/agent/live/tools.ts`.
3. If it should be confirmed first, make sure its button name matches the sensitive-name list in `screen.ts`, or add a confirm call in the action.
4. Mention it in `FILLY_LIVE_INSTRUCTIONS` if the model needs to know when to use it.

## Troubleshooting

- **Filly says it is not available, or goes back to the old recorder:** the `live` assignment is missing, or the Vertex key or region is wrong. The Medispeak log line `Live relay upstream failed` or `closed … code=` gives the reason (a model "not found" means the model is not offered in that region).
- **Connection closes right after opening:** the token has expired or belongs to another session. The plugin mints a fresh one for every connection, so check the care_filly backend's token route.
- **Filly clicks the wrong thing:** the control's accessible name is unclear (an icon button with no label). Add an `aria-label`; it helps screen readers too.
