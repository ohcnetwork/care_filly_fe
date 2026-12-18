import { useCallback, useEffect, useRef, useState } from "react";

import { VadRecorder, preloadVad, segmentAudioFile } from "@/lib/filly-engine";
import {
  MedispeakApiError,
  type MedispeakResult,
  type MedispeakSessionHandle,
  type RetryParams,
  commitMedispeakSession,
  createMedispeakSession,
  ensureFillyBackendAvailable,
  pollMedispeakResult,
  retryMedispeakSession,
} from "@/lib/medispeak-api";
import { resolvePreferredMicDeviceId } from "@/lib/mic-preference";
import { resolveHistoryUserId } from "@/lib/recording-history";
import {
  createSessionRecord,
  enforceHistoryLimits,
  finalizeSession,
  purgeExpired,
  readSessionSegments,
} from "@/lib/segment-store";
import { SegmentUploader } from "@/lib/segment-uploader";
import { getFacilityIdFromUrl } from "@/lib/structured/care-api";
import {
  type FormField,
  buildFieldSpecs,
  extractFormFields,
} from "@/lib/template-builder";
import type {
  FillyResult,
  FillyStatus,
  ScribeFormSummary,
  ScribeInvoke,
} from "@/lib/types/filly";

const DEBUG = import.meta.env.DEV;

// Spoken language hint, comma-separated ISO codes (e.g. "ta" or "ta,en").
// Forcing the language avoids per-chunk auto-detection flip-flopping on
// code-switched speech (e.g. Tamil consultation with English drug names).
// "auto" is Medispeak's own no-hint sentinel (Scribe::AsrStage::AUTO_DETECT) —
// anything else reaches the ASR provider as a literal (invalid) language code.
const FILLY_LANGUAGES: string[] = (
  import.meta.env.REACT_FILLY_LANGUAGES || "auto"
)
  .split(",")
  .map((code: string) => code.trim())
  .filter(Boolean);

/**
 * `getUserMedia` rejects with a raw DOMException whose message is either
 * unhelpful ("The request is not allowed by the user agent or the platform
 * in the current context.") or browser-specific jargon. Map the well-known
 * mic-access failure cases to a message a clinician can actually act on.
 */
export function describeRecordingError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case "NotAllowedError":
      case "SecurityError":
        return "Microphone access is blocked. Please allow microphone permissions for this site in your browser settings and try again.";
      case "NotFoundError":
      case "OverconstrainedError":
        return "No microphone was found. Please connect a microphone and try again.";
      case "NotReadableError":
        return "The microphone could not be accessed — it may be in use by another application.";
    }
  }
  return err instanceof Error ? err.message : "Failed to start recording";
}

function describeStopError(err: unknown): string {
  if (err instanceof MedispeakApiError && err.code === "audio_upload_failed") {
    return "No speech was detected in that recording. Please try again.";
  }
  return err instanceof Error ? err.message : "Failed to process recording";
}

function describeRetryError(err: unknown): string {
  return err instanceof Error ? err.message : "Failed to retry";
}

function describeUndelivered(count: number): string {
  return `${count} audio segment${count > 1 ? "s" : ""} could not be uploaded, so part of the recording may be missing from the transcript.`;
}

/** Segment transcription runs async server-side; re-committing retries
 * exactly the still-pending segments, so this failure alone is recoverable. */
function isRecommittableFailure(data: MedispeakResult): boolean {
  return (
    data.status === "failed" &&
    data.errors.some((e) => e.includes("re-commit to retry"))
  );
}

const COMMIT_RETRY_ATTEMPTS = 3;
const COMMIT_RETRY_DELAY_MS = 1500;

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 4;

interface StartOptions {
  encounterId?: string;
  templateIds?: string[];
  language?: string[];
  /** Overrides the facility read from the URL. */
  facilityId?: string | null;
  /** Set false for throwaway recordings, such as voice commands. */
  keepHistory?: boolean;
}

interface UseFillyOptions {
  /** Reserved — the CARE JWT is read from localStorage by the request layer. */
  accessToken?: string;
  invoke?: ScribeInvoke;
  preloadEnabled?: boolean;
  onStatusChange?: (status: FillyStatus) => void;
  onTranscript?: (transcript: string) => void;
  onResult?: (result: FillyResult) => void;
  onError?: (error: Error) => void;
}

interface UseFillyReturn {
  status: FillyStatus;
  isStarting: boolean;
  isRecording: boolean;
  isPaused: boolean;
  duration: number;
  result: FillyResult | null;
  error: string | null;
  /** Uploads a session from local history again and fills the open form from it. */
  processStoredSession: (
    sessionId: string,
    options?: StartOptions,
  ) => Promise<void>;
  startRecording: (options?: StartOptions) => Promise<void>;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => Promise<void>;
  uploadAudioFile: (file: File, options?: StartOptions) => Promise<void>;
  cancelRecording: () => Promise<void>;
  reset: () => Promise<void>;
  retryStructuring: (transcript: string) => Promise<void>;
  retryTranscription: () => Promise<void>;
}

export function useFilly({
  invoke,
  preloadEnabled = true,
  onStatusChange,
  onTranscript,
  onResult,
  onError,
}: UseFillyOptions = {}): UseFillyReturn {
  const [status, setStatus] = useState<FillyStatus>("idle");
  const [isStarting, setIsStarting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [result, setResult] = useState<FillyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<VadRecorder | null>(null);
  const medispeakHandleRef = useRef<MedispeakSessionHandle | null>(null);
  const segmentSeqRef = useRef(0);
  const uploaderRef = useRef<SegmentUploader | null>(null);
  const historyUserRef = useRef("anonymous");
  const keepHistoryRef = useRef(true);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(0);
  const accumulatedRef = useRef<number>(0); // ms accumulated before current segment

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const updateStatus = useCallback(
    (newStatus: FillyStatus) => {
      setStatus(newStatus);
      onStatusChange?.(newStatus);
    },
    [onStatusChange],
  );

  // ── timers ─────────────────────────────────────────────────────────────

  const startTimer = useCallback(() => {
    startTimeRef.current = Date.now();
    timerRef.current = setInterval(() => {
      setDuration(
        Math.floor(
          (accumulatedRef.current + Date.now() - startTimeRef.current) / 1000,
        ),
      );
    }, 1000);
  }, []);

  const stopTimer = useCallback((save = false) => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (save) {
      accumulatedRef.current += Date.now() - startTimeRef.current;
    }
  }, []);

  // Warm the VAD (no mic involved) once the widget is mounted and idle, so
  // starting a recording only has to attach the microphone.
  useEffect(() => {
    if (!preloadEnabled) return;
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(preloadVad, { timeout: 5000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(preloadVad, 2000);
    return () => clearTimeout(id);
  }, [preloadEnabled]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      recorderRef.current?.cancel();
      recorderRef.current = null;
      uploaderRef.current?.close();
    };
  }, []);

  // ── chunk uploads ────────────────────────────────────────────────────────

  const enqueueSegment = useCallback((wav: Blob) => {
    uploaderRef.current?.enqueue(segmentSeqRef.current++, wav);
  }, []);

  /**
   * Session parameters: facility, the form fields shaped into Medispeak's
   * FieldSpec[], and the language hint. The field list comes from the
   * Scribe action registry (`questionnaire.forms.list`), not a prop, so
   * this reads whatever form is open right now rather than a snapshot.
   */
  const buildSessionExtras = useCallback(
    async (options?: StartOptions) => {
      const facilityId = options?.facilityId ?? getFacilityIdFromUrl();
      let formFields: FormField[] = [];
      if (invoke) {
        const formsResult = await invoke("questionnaire.forms.list", {});
        if (formsResult.ok) {
          formFields = extractFormFields(
            (formsResult.data ?? []) as ScribeFormSummary[],
          );
        } else if (DEBUG) {
          console.warn(
            "[Filly] Could not read the open form:",
            formsResult.error,
          );
        }
      }
      const language = options?.language || FILLY_LANGUAGES;
      return { facilityId, formFields, language };
    },
    [invoke],
  );

  // ── result polling ───────────────────────────────────────────────────────

  const finishWithMedispeakResult = useCallback(
    (data: MedispeakResult) => {
      if (DEBUG) console.log("[Filly] Result:", data);

      const fillyResult: FillyResult = {
        transcript: data.transcript || undefined,
        structuredData:
          Object.keys(data.structuredData).length > 0
            ? data.structuredData
            : undefined,
      };

      setResult(fillyResult);
      if (data.status === "failed" && !data.transcript) {
        updateStatus("failed");
        onError?.(new Error(data.errors[0] || "Filly processing failed"));
        return;
      }
      updateStatus("completed");
      onResult?.(fillyResult);
    },
    [updateStatus, onResult, onError],
  );

  /** Poll the Medispeak session until it reaches a terminal status. */
  const awaitMedispeakResult = useCallback(
    async (handle: MedispeakSessionHandle) => {
      const data = await pollMedispeakResult(handle, {
        onTranscript: (transcript) => onTranscript?.(transcript),
      });
      if (data.transcript) onTranscript?.(data.transcript);
      return data;
    },
    [onTranscript],
  );

  /** Commit the session's uploaded segments, then poll through to a result. */
  const commitAndFinish = useCallback(
    async (handle: MedispeakSessionHandle) => {
      await commitMedispeakSession(handle);
      let data = await awaitMedispeakResult(handle);
      for (
        let attempt = 0;
        isRecommittableFailure(data) && attempt < COMMIT_RETRY_ATTEMPTS;
        attempt++
      ) {
        await new Promise((r) => setTimeout(r, COMMIT_RETRY_DELAY_MS));
        await commitMedispeakSession(handle);
        data = await awaitMedispeakResult(handle);
      }
      finishWithMedispeakResult(data);
    },
    [awaitMedispeakResult, finishWithMedispeakResult],
  );

  // ── recording lifecycle ──────────────────────────────────────────────────

  const startRecording = useCallback(
    async (options?: StartOptions) => {
      setIsStarting(true);
      try {
        setError(null);
        setResult(null);
        uploaderRef.current?.close();
        uploaderRef.current = null;
        accumulatedRef.current = 0;
        segmentSeqRef.current = 0;
        setDuration(0);
        void purgeExpired();

        await ensureFillyBackendAvailable();

        const { facilityId, formFields, language } =
          await buildSessionExtras(options);

        const handle = await createMedispeakSession({
          facilityId,
          fields: buildFieldSpecs(formFields),
          language,
        });
        medispeakHandleRef.current = handle;
        keepHistoryRef.current = options?.keepHistory ?? true;
        historyUserRef.current = await resolveHistoryUserId();
        if (keepHistoryRef.current) {
          void createSessionRecord(
            handle.medispeakSessionId,
            historyUserRef.current,
          );
        }
        uploaderRef.current = new SegmentUploader(
          handle,
          keepHistoryRef.current,
        );

        const recorder = new VadRecorder({
          onSpeechChunk: enqueueSegment,
          onError: (err) => {
            setError(describeRecordingError(err));
            onErrorRef.current?.(err);
          },
        });
        recorderRef.current = recorder;
        await recorder.start(
          (await resolvePreferredMicDeviceId()) ?? undefined,
        );
        // Cancelled/reset while the mic was starting — don't flip to recording.
        if (recorderRef.current !== recorder) return;

        updateStatus("recording");
        startTimer();
      } catch (err) {
        recorderRef.current?.cancel();
        recorderRef.current = null;
        uploaderRef.current?.discard();
        uploaderRef.current = null;
        const message = describeRecordingError(err);
        setError(message);
        updateStatus("failed");
        onError?.(err instanceof Error ? err : new Error(message));
      } finally {
        setIsStarting(false);
      }
    },
    [buildSessionExtras, enqueueSegment, updateStatus, startTimer, onError],
  );

  const pauseRecording = useCallback(() => {
    if (!recorderRef.current) return;
    recorderRef.current.pause();
    stopTimer(true);
    updateStatus("paused");
  }, [stopTimer, updateStatus]);

  const resumeRecording = useCallback(() => {
    if (!recorderRef.current) return;
    recorderRef.current.resume();
    startTimer();
    updateStatus("recording");
  }, [startTimer, updateStatus]);

  const stopRecording = useCallback(async () => {
    const handle = medispeakHandleRef.current;
    try {
      const recorder = recorderRef.current;
      if (!recorder || !handle) return;

      stopTimer(true);
      updateStatus("processing");

      // Stop capture first so the last utterance's segment is queued, then
      // wait for every in-flight upload before committing — `/audio/segments`
      // has no `final` marker, so commit must not race the last uploads.
      // `recorder.stop()` is also the only thing that tears down the VAD and
      // stops the MediaStream tracks — never drop this call, or the mic
      // stays live.
      await recorder.stop();
      recorderRef.current = null;
      const uploader = uploaderRef.current;
      const undelivered = (await uploader?.flush()) ?? 0;
      uploader?.close();
      uploaderRef.current = null;
      if (segmentSeqRef.current === 0) {
        // No speech was captured, so there is nothing worth keeping in history.
        uploader?.discard();
      } else if (keepHistoryRef.current) {
        await finalizeSession(
          handle.medispeakSessionId,
          undelivered > 0 ? "partial" : "uploaded",
        );
        void enforceHistoryLimits(historyUserRef.current);
      }

      await commitAndFinish(handle);
      if (undelivered > 0) setError(describeUndelivered(undelivered));
    } catch (err) {
      const message = describeStopError(err);
      setError(message);
      updateStatus("failed");
      onError?.(err instanceof Error ? err : new Error(message));
    }
  }, [stopTimer, updateStatus, commitAndFinish, onError]);

  const uploadAudioFile = useCallback(
    async (file: File, options?: StartOptions) => {
      setError(null);
      setResult(null);
      segmentSeqRef.current = 0;
      accumulatedRef.current = 0;
      setDuration(0);

      if (file.size > MAX_UPLOAD_BYTES) {
        const message = "This audio file is too large. The limit is 100 MB.";
        setError(message);
        updateStatus("failed");
        onError?.(new Error(message));
        return;
      }

      updateStatus("processing");
      let uploader: SegmentUploader | null = null;
      let kept = false;
      try {
        await ensureFillyBackendAvailable();

        const { facilityId, formFields, language } =
          await buildSessionExtras(options);

        const handle = await createMedispeakSession({
          facilityId,
          fields: buildFieldSpecs(formFields),
          language,
        });
        medispeakHandleRef.current = handle;
        const userId = await resolveHistoryUserId();
        void createSessionRecord(handle.medispeakSessionId, userId);
        uploader = new SegmentUploader(handle);

        let total = 0;
        for await (const wav of segmentAudioFile(file)) {
          uploader.enqueue(segmentSeqRef.current++, wav);
          total++;
          // Bounded parallelism so a long file isn't held in memory as one
          // burst of simultaneous uploads.
          await uploader.waitForCapacity(UPLOAD_CONCURRENCY);
        }
        if (total === 0) {
          throw new Error("No speech was detected in that audio file.");
        }
        const undelivered = await uploader.flush();
        if (undelivered >= total) {
          throw new Error("Failed to upload the audio. Please try again.");
        }
        uploader.close();
        await finalizeSession(
          handle.medispeakSessionId,
          undelivered > 0 ? "partial" : "uploaded",
        );
        kept = true;
        void enforceHistoryLimits(userId);

        await commitAndFinish(handle);
        if (undelivered > 0) setError(describeUndelivered(undelivered));
      } catch (err) {
        if (kept) uploader?.close();
        else uploader?.discard();
        const message = describeStopError(err);
        setError(message);
        updateStatus("failed");
        onError?.(err instanceof Error ? err : new Error(message));
      }
    },
    [buildSessionExtras, updateStatus, commitAndFinish, onError],
  );

  const runRetry = useCallback(
    async (params: RetryParams) => {
      const handle = medispeakHandleRef.current;
      if (!handle) return;
      try {
        setError(null);
        updateStatus("processing");
        await retryMedispeakSession(handle, params);
        const data = await awaitMedispeakResult(handle);
        finishWithMedispeakResult(data);
      } catch (err) {
        const message = describeRetryError(err);
        setError(message);
        updateStatus("failed");
        onError?.(err instanceof Error ? err : new Error(message));
      }
    },
    [updateStatus, awaitMedispeakResult, finishWithMedispeakResult, onError],
  );

  const retryStructuring = useCallback(
    (transcript: string) => runRetry({ scope: "structuring", transcript }),
    [runRetry],
  );

  const retryTranscription = useCallback(
    () => runRetry({ scope: "transcription" }),
    [runRetry],
  );

  const processStoredSession = useCallback(
    async (sessionId: string, options?: StartOptions) => {
      setError(null);
      setResult(null);
      setDuration(0);
      updateStatus("processing");
      try {
        const wavs = await readSessionSegments(sessionId);
        if (wavs.length === 0) {
          throw new Error("This recording is no longer stored on this device.");
        }
        await ensureFillyBackendAvailable();
        const { facilityId, formFields, language } =
          await buildSessionExtras(options);
        const handle = await createMedispeakSession({
          facilityId,
          fields: buildFieldSpecs(formFields),
          language,
        });
        medispeakHandleRef.current = handle;

        // A fresh Medispeak session, so the stored copy is already in history.
        const uploader = new SegmentUploader(handle, false);
        wavs.forEach((wav, seq) => uploader.enqueue(seq, wav));
        const undelivered = await uploader.flush();
        uploader.close();
        if (undelivered > 0) {
          throw new Error(
            "Some audio could not be uploaded. Check your connection and try again.",
          );
        }
        await finalizeSession(sessionId, "uploaded");
        await commitAndFinish(handle);
      } catch (err) {
        const message = describeStopError(err);
        setError(message);
        updateStatus("failed");
        onError?.(err instanceof Error ? err : new Error(message));
      }
    },
    [buildSessionExtras, commitAndFinish, updateStatus, onError],
  );

  const cancelRecording = useCallback(async () => {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    medispeakHandleRef.current = null;
    uploaderRef.current?.discard();
    uploaderRef.current = null;
    stopTimer();
    accumulatedRef.current = 0;
    setDuration(0);
    updateStatus("idle");
  }, [stopTimer, updateStatus]);

  const reset = useCallback(async () => {
    // Cut off mid-recording: the partial session is dropped from history.
    if (recorderRef.current) {
      uploaderRef.current?.discard();
      uploaderRef.current = null;
    }
    recorderRef.current?.cancel();
    recorderRef.current = null;
    medispeakHandleRef.current = null;
    segmentSeqRef.current = 0;
    stopTimer();
    accumulatedRef.current = 0;
    setDuration(0);
    setResult(null);
    setError(null);
    updateStatus("idle");
  }, [stopTimer, updateStatus]);

  return {
    status,
    isStarting,
    isRecording: status === "recording",
    isPaused: status === "paused",
    duration,
    result,
    error,
    processStoredSession,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    uploadAudioFile,
    cancelRecording,
    reset,
    retryStructuring,
    retryTranscription,
  };
}
