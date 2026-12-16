import { resolveCurrentUserId } from "@/lib/fab-position";
import { readSessionSegments } from "@/lib/segment-store";
import { mergeWavBlobs } from "@/lib/wav";

/** History is scoped per CARE user so a shared workstation doesn't mix them. */
export async function resolveHistoryUserId(): Promise<string> {
  try {
    return (await resolveCurrentUserId()) ?? "anonymous";
  } catch {
    return "anonymous";
  }
}

/** A stored session as one WAV, or null if nothing is stored. */
export async function loadSessionAudio(
  sessionId: string,
): Promise<Blob | null> {
  return mergeWavBlobs(await readSessionSegments(sessionId));
}
