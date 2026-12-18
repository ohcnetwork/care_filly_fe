import { useCallback, useEffect, useRef, useState } from "react";

import {
  LiveAgent,
  LiveMicError,
  LiveUnavailableError,
} from "@/lib/agent/live/live-agent";
import { runLiveTool } from "@/lib/agent/live/tools";
import { getAgentSession } from "@/lib/agent/session";
import type { AgentContext } from "@/lib/agent/types";
import { resolveFacilityIdOrLast } from "@/lib/facility";

import { describeRecordingError } from "@/hooks/useFilly";

/** The conversation ends on its own after this long with nothing said or done. */
const IDLE_STOP_MS = 60_000;
/** Connections dropping sooner than this in a row are given up on. */
const MAX_QUICK_RECONNECTS = 3;
const HEALTHY_SESSION_MS = 30_000;
const MUTED_KEY = "filly-live-muted";

/** "asking" while the browser shows its microphone permission prompt. */
export type LiveState = "off" | "starting" | "asking" | "listening";
/** "unavailable" means live voice is not set up, so the caller can fall back. */
export type LiveStartOutcome = "started" | "unavailable" | "failed";

interface UseLiveAgentOptions {
  language: string;
  getContext: () => AgentContext;
  onHeard: (text: string) => void;
  onSaid: (text: string) => void;
  onError: (message: string) => void;
}

/**
 * Hands-free conversation with Filly over Gemini Live. Unlike per-command
 * listening, the microphone streams the whole time, so Filly answers as soon
 * as the clinician stops and can be spoken over.
 */
export function useLiveAgent(options: UseLiveAgentOptions) {
  const [state, setState] = useState<LiveState>("off");
  const [working, setWorking] = useState(false);
  const [muted, setMutedState] = useState(
    () => localStorage.getItem(MUTED_KEY) === "1",
  );
  const agentRef = useRef<LiveAgent | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectsRef = useRef(0);
  const startedAtRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [micMuted, setMicMutedState] = useState(false);
  const micMutedRef = useRef(false);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  }, []);

  const stop = useCallback(() => {
    clearIdleTimer();
    const agent = agentRef.current;
    agentRef.current = null;
    agent?.stop();
    micMutedRef.current = false;
    setMicMutedState(false);
    setWorking(false);
    setState("off");
  }, [clearIdleTimer]);

  const armIdleTimer = useCallback(() => {
    clearIdleTimer();
    // Muting is on purpose, so it does not count as idle.
    if (micMutedRef.current) return;
    idleTimerRef.current = setTimeout(stop, IDLE_STOP_MS);
  }, [clearIdleTimer, stop]);

  const start = useCallback(async (): Promise<LiveStartOutcome> => {
    if (agentRef.current) return "started";
    if (!resolveFacilityIdOrLast()) {
      optionsRef.current.onError("agent_needs_facility");
      return "failed";
    }
    setState("starting");

    let agent: LiveAgent | null = null;
    try {
      const handle = await getAgentSession(optionsRef.current.language);
      if (!handle) {
        optionsRef.current.onError("agent_needs_facility");
        setState("off");
        return "failed";
      }
      const created = new LiveAgent({
        handle,
        muted: mutedRef.current,
        runTool: (name, args) =>
          runLiveTool(name, args, optionsRef.current.getContext()),
        callbacks: {
          onHeard: (text) => optionsRef.current.onHeard(text),
          onSaid: (text) => optionsRef.current.onSaid(text),
          onActivity: armIdleTimer,
          onWorking: setWorking,
          onEnded: () => {
            if (agentRef.current === created) stop();
          },
          onMicWait: (waiting) =>
            setState((current) =>
              waiting ? "asking" : current === "asking" ? "starting" : current,
            ),
          onClosed: () => {
            if (agentRef.current !== created) return;
            agentRef.current = null;
            clearIdleTimer();
            if (Date.now() - startedAtRef.current > HEALTHY_SESSION_MS) {
              reconnectsRef.current = 0;
            }
            if (reconnectsRef.current < MAX_QUICK_RECONNECTS) {
              reconnectsRef.current++;
              void start();
              return;
            }
            setWorking(false);
            setState("off");
            optionsRef.current.onError("agent_failed");
          },
        },
      });
      agent = created;
      agentRef.current = created;
      await created.start();
      if (agentRef.current !== created) return "started";
      startedAtRef.current = Date.now();
      setState("listening");
      armIdleTimer();
      return "started";
    } catch (err) {
      if (agentRef.current === agent) agentRef.current = null;
      agent?.stop();
      clearIdleTimer();
      setState("off");
      if (err instanceof LiveUnavailableError) return "unavailable";
      optionsRef.current.onError(
        err instanceof LiveMicError
          ? describeRecordingError(err.reason)
          : "agent_failed",
      );
      return "failed";
    }
  }, [armIdleTimer, clearIdleTimer]);

  const setMuted = useCallback((next: boolean) => {
    localStorage.setItem(MUTED_KEY, next ? "1" : "0");
    setMutedState(next);
    agentRef.current?.setMuted(next);
  }, []);

  const setMicMuted = useCallback(
    (next: boolean) => {
      micMutedRef.current = next;
      setMicMutedState(next);
      agentRef.current?.setMicMuted(next);
      if (next) clearIdleTimer();
      else if (agentRef.current) armIdleTimer();
    },
    [armIdleTimer, clearIdleTimer],
  );

  useEffect(() => () => stop(), [stop]);

  return {
    state,
    working,
    muted,
    setMuted,
    micMuted,
    setMicMuted,
    start,
    stop,
  };
}
