import { FILLY_BASE_URL } from "@/lib/filly-be";
import { readPluginConfig } from "@/lib/plugin-config";
import { getHeaders } from "@/lib/request";
import type { MedispeakFieldSpec } from "@/lib/template-builder";

/**
 * Talks directly to Medispeak — the browser never holds the account
 * secret. Sessions are created and scoped tokens minted by our own
 * care_filly backend (the only two routes that hold `MEDISPEAK_API_KEY`);
 * everything else (chunk upload, commit, polling) goes straight to
 * Medispeak using that short-lived, session-scoped token.
 */

export interface MedispeakSessionHandle {
  /** Our backend's MedispeakSession row id (for history/token-refresh). */
  sessionId: string;
  medispeakSessionId: string;
  token: string;
  /** When `token` was minted: a fresh one is reused instead of minting another. */
  tokenAt?: number;
}

export interface MedispeakResult {
  status: string;
  transcript: string;
  structuredData: Record<string, unknown>;
  errors: string[];
}

interface CreateParams {
  facilityId?: string | null;
  fields?: MedispeakFieldSpec[];
  language?: string[];
  mode?: string;
}

class MedispeakAuthError extends Error {}

/** A Medispeak error envelope's `code`, e.g. `"audio_upload_failed"`. */
export class MedispeakApiError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

/** Network failures and 408/429/5xx are transient; other 4xx will not succeed on retry. */
export function isRetryableUploadError(err: unknown): boolean {
  if (err instanceof MedispeakApiError) {
    const { status } = err;
    return (
      status !== undefined &&
      (status >= 500 || status === 408 || status === 429)
    );
  }
  // fetch() rejects with a TypeError when the request never completes.
  return err instanceof TypeError;
}

/**
 * The Medispeak API root. Resolved at call time, in order:
 *
 *   1. `MEDISPEAK_API_URL` in the plugin's config, set when the plugin is
 *      registered in CARE — changing it needs no rebuild.
 *   2. `REACT_MEDISPEAK_API_URL`, baked in at build time. Kept as a local
 *      dev convenience.
 *
 * Never cache this at module scope: care_fe publishes the plugin config
 * from an effect after the configs load, so an import-time read is empty.
 */
function requireMedispeakBase(): string {
  const configured =
    readPluginConfig("MEDISPEAK_API_URL") ??
    readPluginConfig("REACT_MEDISPEAK_API_URL") ??
    (import.meta.env.REACT_MEDISPEAK_API_URL || "").toString();

  const baseUrl = configured.trim().replace(/\/$/, "");
  if (!baseUrl) {
    throw new Error(
      'Medispeak API URL is not configured. Set "MEDISPEAK_API_URL" in this ' +
        "plugin's config in CARE (Admin → plugins), or REACT_MEDISPEAK_API_URL " +
        "in .env for local development (requires a rebuild).",
    );
  }
  return baseUrl;
}

function requireFillyBase(): string {
  if (!FILLY_BASE_URL) {
    throw new Error("Filly backend is not configured.");
  }
  return FILLY_BASE_URL;
}

/** Verify that CARE has the care_filly backend plugin mounted. */
export async function ensureFillyBackendAvailable(): Promise<{ ok: true }> {
  const response = await fetch(`${requireFillyBase()}/../healthz`);
  const data = (await response.json().catch(() => null)) as {
    ok?: boolean;
  } | null;

  if (!response.ok || data?.ok !== true) {
    throw new MedispeakApiError(
      "The Filly service is not available. Verify that the care_filly BE plugin is enabled in CARE and try again.",
    );
  }

  return { ok: true };
}

async function parseError(response: Response): Promise<never> {
  const data = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };
  throw new MedispeakApiError(
    data.error?.message ?? `Request failed with status ${response.status}`,
    data.error?.code,
    response.status,
  );
}

/** Create a Medispeak session + scoped token via our backend seam. */
export async function createMedispeakSession(
  params: CreateParams,
): Promise<MedispeakSessionHandle> {
  const response = await fetch(`${requireFillyBase()}/medispeak/sessions`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      facility_id: params.facilityId,
      fields: params.fields,
      language: params.language,
      mode: params.mode,
    }),
  });
  if (!response.ok) return parseError(response);
  const data = await response.json();
  return {
    sessionId: data.session_id,
    medispeakSessionId: data.medispeak_session_id,
    token: data.token,
    tokenAt: Date.now(),
  };
}

async function refreshToken(sessionId: string): Promise<string> {
  const response = await fetch(
    `${requireFillyBase()}/medispeak/sessions/${sessionId}/token`,
    { method: "POST", headers: getHeaders() },
  );
  if (!response.ok) return parseError(response);
  const data = await response.json();
  return data.token;
}

async function medispeakFetch(
  path: string,
  token: string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(`${requireMedispeakBase()}${path}`, {
    ...init,
    headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (response.status === 401) throw new MedispeakAuthError("token expired");
  if (!response.ok) return parseError(response);
  return response;
}

/** Retries once with a freshly-minted token if the current one has expired. */
async function withTokenRefresh<T>(
  handle: MedispeakSessionHandle,
  call: (token: string) => Promise<T>,
): Promise<T> {
  try {
    return await call(handle.token);
  } catch (err) {
    if (!(err instanceof MedispeakAuthError)) throw err;
    handle.token = await refreshToken(handle.sessionId);
    return call(handle.token);
  }
}

/**
 * Upload one standalone, independently-decodable VAD utterance.
 * Medispeak's `/audio/chunks` stitches raw parts into ONE
 */
export async function uploadMedispeakSegment(
  handle: MedispeakSessionHandle,
  seq: number,
  audio: Blob,
): Promise<void> {
  await withTokenRefresh(handle, async (token) => {
    const form = new FormData();
    form.append("seq", String(seq));
    form.append("segment", audio, `${seq}.wav`);
    await medispeakFetch(
      `/scribe_sessions/${handle.medispeakSessionId}/audio/segments`,
      token,
      { method: "POST", body: form },
    );
  });
}

/** Mark the session's audio complete and kick off processing. */
export async function commitMedispeakSession(
  handle: MedispeakSessionHandle,
): Promise<void> {
  await withTokenRefresh(handle, async (token) => {
    await medispeakFetch(
      `/scribe_sessions/${handle.medispeakSessionId}/commit`,
      token,
      { method: "POST" },
    );
  });
}

export interface RetryParams {
  scope: "structuring" | "transcription";
  /** structuring scope only — replaces the transcript and fills from it. */
  transcript?: string;
}

export interface AgentScreenElement {
  id: number;
  role: string;
  name: string;
  value?: string;
  /** Where on the page it sits (sidebar, header, main, dialog, popup). */
  area?: string;
  /** The placeholder of a field whose name says something else. */
  hint?: string;
  /** What the card or row around a repeated control says about itself. */
  within?: string;
  /** Whether a radio, checkbox or switch is on. */
  checked?: boolean;
  /** The title of the block it sits in, such as a board column (Booked). */
  section?: string;
  /** Already the active page, tab or selection. */
  current?: boolean;
}

export interface AgentHistoryEntry {
  command: string;
  target?: number;
  /** The element the step used; numbers change on every screen, names do not. */
  name?: string;
  text?: string;
  result: string;
}

export interface AgentPlanRequest {
  utterance: string;
  /** Who the agent is and what the application is; Medispeak's prompt is generic. */
  instructions?: string;
  screen: {
    url: string;
    title: string;
    /** Section titles with the count beside each, such as "Booked Showing 10 of 23". */
    headings?: string[];
    elements: AgentScreenElement[];
  };
  history: AgentHistoryEntry[];
}

export interface AgentPlanStep {
  command: string;
  target?: number | null;
  text?: string | null;
}

export interface AgentPlanResponse {
  say?: string | null;
  /** The element `say` is about; the note is typed beside it. */
  say_target?: number | null;
  steps: AgentPlanStep[];
  done: boolean;
}

/**
 * Opens the Live voice WebSocket. A browser cannot set an Authorization header
 * on a WebSocket, so the scoped token goes in the query; it is minted fresh
 * because a handshake failure never says whether the token had expired.
 */
export async function openLiveSocket(
  handle: MedispeakSessionHandle,
): Promise<WebSocket> {
  // Tokens live 15 minutes: one minted in the last 5 saves a round trip.
  if (!handle.tokenAt || Date.now() - handle.tokenAt > 5 * 60_000) {
    handle.token = await refreshToken(handle.sessionId);
    handle.tokenAt = Date.now();
  }
  const url = new URL(
    `${requireMedispeakBase()}/scribe_sessions/${handle.medispeakSessionId}/live`,
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", handle.token);
  return new WebSocket(url);
}

/** Transcribes one spoken command in a single request, with no commit or polling. */
export async function transcribeCommand(
  handle: MedispeakSessionHandle,
  audio: Blob,
): Promise<string> {
  return withTokenRefresh(handle, async (token) => {
    const form = new FormData();
    form.append("audio", audio, "command.wav");
    form.append("transcribe_only", "1");
    const response = await medispeakFetch(
      `/scribe_sessions/${handle.medispeakSessionId}/plan`,
      token,
      { method: "POST", body: form },
    );
    const data = await response.json();
    return typeof data.transcript === "string" ? data.transcript : "";
  });
}

/** One planning step: what the user wants and what is on screen -> next steps. */
export async function planAgentStep(
  handle: MedispeakSessionHandle,
  body: AgentPlanRequest,
): Promise<AgentPlanResponse> {
  return withTokenRefresh(handle, async (token) => {
    const response = await medispeakFetch(
      `/scribe_sessions/${handle.medispeakSessionId}/plan`,
      token,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return response.json();
  });
}

/**
 * Re-runs a finished session (POST .../retry). `scope: "structuring"` keeps
 * (or replaces, via `transcript`) the existing transcript and only re-fills
 * the form; `scope: "transcription"` re-derives the transcript from the
 * audio already stored on Medispeak — no re-upload needed either way.
 */
export async function retryMedispeakSession(
  handle: MedispeakSessionHandle,
  params: RetryParams,
): Promise<void> {
  await withTokenRefresh(handle, async (token) => {
    await medispeakFetch(
      `/scribe_sessions/${handle.medispeakSessionId}/retry`,
      token,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      },
    );
  });
}

const TERMINAL_STATUSES = new Set(["completed", "partial", "failed"]);

/** Poll until the session reaches a terminal status, mapping the result. But show transcript updates as they arrive. */
export async function pollMedispeakResult(
  handle: MedispeakSessionHandle,
  {
    intervalMs = 750,
    maxAttempts = 240,
    onTranscript,
  }: {
    intervalMs?: number;
    maxAttempts?: number;
    onTranscript?: (transcript: string) => void;
  } = {},
): Promise<MedispeakResult> {
  let announcedTranscript = "";
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const payload = await withTokenRefresh(handle, async (token) => {
      const response = await medispeakFetch(
        `/scribe_sessions/${handle.medispeakSessionId}`,
        token,
      );
      return response.json();
    });

    const transcriptSoFar = extractText(payload.transcript);
    if (transcriptSoFar && transcriptSoFar !== announcedTranscript) {
      announcedTranscript = transcriptSoFar;
      onTranscript?.(transcriptSoFar);
    }

    if (TERMINAL_STATUSES.has(payload.status)) {
      return mapResult(payload);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("Medispeak session timed out waiting for a result");
}

/** `transcript` on both the session and each output can be either a plain
 * string or `{text, language}` — normalize either shape to a string. */
function extractText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "text" in value) {
    return String((value as { text: unknown }).text ?? "");
  }
  return "";
}

function mapResult(payload: Record<string, unknown>): MedispeakResult {
  const outputs = (payload.outputs as Array<Record<string, unknown>>) || [];
  const transcriptOutput = outputs.find((o) => o.type === "transcript");
  const transcript =
    extractText(payload.transcript) || extractText(transcriptOutput?.result);

  const structuredData: Record<string, unknown> = {};
  for (const output of outputs) {
    if (output.type !== "form") continue;
    Object.assign(structuredData, output.result || {});
  }

  const errors = outputs.flatMap(
    (o) => (o.errors as string[] | undefined) || [],
  );

  return {
    status: payload.status as string,
    transcript,
    structuredData,
    errors,
  };
}
