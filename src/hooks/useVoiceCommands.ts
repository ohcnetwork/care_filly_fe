import { useCallback, useEffect, useRef, useState } from "react";

import { getAgentSession, resetAgentSession } from "@/lib/agent/session";
import { resolveFacilityIdOrLast } from "@/lib/facility";
import { VadRecorder } from "@/lib/filly-engine";
import {
  MedispeakApiError,
  ensureFillyBackendAvailable,
  transcribeCommand,
} from "@/lib/medispeak-api";
import { resolvePreferredMicDeviceId } from "@/lib/mic-preference";

import { describeRecordingError } from "@/hooks/useFilly";

/** Listening ends on its own after this long without speech. */
const IDLE_STOP_MS = 20_000;

/** "asking" while the browser shows its microphone permission prompt. */
export type VoiceState = "off" | "starting" | "asking" | "listening";

interface UseVoiceCommandsOptions {
  language: string;
  onHeard: (text: string) => void | Promise<void>;
  onError: (message: string) => void;
}

/**
 * Hands-free listening. Each utterance the VAD finishes is transcribed in a
 * single request, so a command runs as soon as it is spoken.
 */
export function useVoiceCommands({
  language,
  onHeard,
  onError,
}: UseVoiceCommandsOptions) {
  const [state, setState] = useState<VoiceState>("off");
  const [pending, setPending] = useState(0);
  const [micMuted, setMicMutedState] = useState(false);
  const micMutedRef = useRef(false);
  const recorderRef = useRef<VadRecorder | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  const optionsRef = useRef({ language, onHeard, onError });
  optionsRef.current = { language, onHeard, onError };

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  }, []);

  const stop = useCallback(() => {
    clearIdleTimer();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) void recorder.stop();
    micMutedRef.current = false;
    setMicMutedState(false);
    setState("off");
  }, [clearIdleTimer]);

  const armIdleTimer = useCallback(() => {
    clearIdleTimer();
    // Muting is on purpose, so it does not count as idle.
    if (micMutedRef.current) return;
    idleTimerRef.current = setTimeout(() => {
      if (pendingRef.current === 0) stop();
      else armIdleTimer();
    }, IDLE_STOP_MS);
  }, [clearIdleTimer, stop]);

  const handleUtterance = useCallback(async (wav: Blob) => {
    const { language } = optionsRef.current;
    try {
      let handle = await getAgentSession(language);
      if (!handle) return;
      let heard: string;
      try {
        heard = await transcribeCommand(handle, wav);
      } catch (err) {
        const expired =
          err instanceof MedispeakApiError &&
          (err.status === 404 || err.status === 410);
        if (!expired) throw err;
        resetAgentSession();
        handle = await getAgentSession(language);
        if (!handle) return;
        heard = await transcribeCommand(handle, wav);
      }
      if (heard.trim()) await optionsRef.current.onHeard(heard.trim());
    } catch {
      optionsRef.current.onError("agent_failed");
    }
  }, []);

  const start = useCallback(async () => {
    if (recorderRef.current) return;
    const facilityId = resolveFacilityIdOrLast();
    if (!facilityId) {
      optionsRef.current.onError("agent_needs_facility");
      return;
    }
    setState("starting");
    try {
      await ensureFillyBackendAvailable();
      const recorder = new VadRecorder({
        onSpeechChunk: (wav) => {
          armIdleTimer();
          pendingRef.current += 1;
          setPending(pendingRef.current);
          // One at a time, so commands run in the order they were spoken.
          queueRef.current = queueRef.current
            .then(() => handleUtterance(wav))
            .finally(() => {
              pendingRef.current -= 1;
              setPending(pendingRef.current);
              if (recorderRef.current) armIdleTimer();
            });
        },
        onError: (err) =>
          optionsRef.current.onError(describeRecordingError(err)),
        onMicWait: (waiting) =>
          setState((current) =>
            waiting ? "asking" : current === "asking" ? "starting" : current,
          ),
      });
      recorderRef.current = recorder;
      await recorder.start((await resolvePreferredMicDeviceId()) ?? undefined);
      // Stopped while the microphone was starting.
      if (recorderRef.current !== recorder) return;
      setState("listening");
      armIdleTimer();
    } catch (err) {
      recorderRef.current?.cancel();
      recorderRef.current = null;
      setState("off");
      optionsRef.current.onError(describeRecordingError(err));
    }
  }, [armIdleTimer, handleUtterance]);

  useEffect(() => () => stop(), [stop]);

  const setMicMuted = useCallback(
    (next: boolean) => {
      micMutedRef.current = next;
      setMicMutedState(next);
      const recorder = recorderRef.current;
      if (next) {
        recorder?.pause();
        clearIdleTimer();
      } else if (recorder) {
        recorder.resume();
        armIdleTimer();
      }
    },
    [armIdleTimer, clearIdleTimer],
  );

  return {
    state,
    thinking: pending > 0,
    micMuted,
    setMicMuted,
    start,
    stop,
  };
}
