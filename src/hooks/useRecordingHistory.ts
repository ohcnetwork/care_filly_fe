import { useCallback, useEffect, useState } from "react";

import {
  loadSessionAudio,
  resolveHistoryUserId,
} from "@/lib/recording-history";
import {
  type StoredSession,
  deleteSession,
  deleteUserSessions,
  finalizeSession,
  listSessions,
} from "@/lib/segment-store";

/** The signed-in user's recordings kept on this device; loads when `enabled`. */
export function useRecordingHistory(enabled: boolean) {
  const [sessions, setSessions] = useState<StoredSession[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const refresh = useCallback(async () => {
    const userId = await resolveHistoryUserId();
    // A session cut short (tab closed, crash) never got its totals written.
    const unfinished = (await listSessions(userId)).filter(
      (s) => s.status === "pending",
    );
    await Promise.all(
      unfinished.map((s) => finalizeSession(s.sessionId, "pending")),
    );
    const all = await listSessions(userId);
    const empty = all.filter((s) => s.segmentCount === 0);
    await Promise.all(empty.map((s) => deleteSession(s.sessionId)));
    setSessions(all.filter((s) => !empty.includes(s)));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    setIsLoading(true);
    void refresh().finally(() => setIsLoading(false));
  }, [enabled, refresh]);

  const remove = useCallback(
    async (sessionId: string) => {
      await deleteSession(sessionId);
      await refresh();
    },
    [refresh],
  );

  const clear = useCallback(async () => {
    await deleteUserSessions(await resolveHistoryUserId());
    await refresh();
  }, [refresh]);

  return { sessions, isLoading, remove, clear, loadAudio: loadSessionAudio };
}
