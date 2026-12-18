import { resolveFacilityIdOrLast } from "@/lib/facility";
import {
  type MedispeakSessionHandle,
  createMedispeakSession,
} from "@/lib/medispeak-api";

let cached: {
  handle: MedispeakSessionHandle;
  facilityId: string;
  language: string;
} | null = null;

/**
 * One Medispeak session serves every spoken or planned command: nothing is ever
 * committed on it, it only carries the token for the `plan` route and the
 * language hint for transcription.
 */
export async function getAgentSession(
  language: string,
): Promise<MedispeakSessionHandle | null> {
  const facilityId = resolveFacilityIdOrLast();
  if (!facilityId) return null;
  if (cached?.facilityId !== facilityId || cached.language !== language) {
    cached = {
      facilityId,
      language,
      handle: await createMedispeakSession({
        facilityId,
        language: [language],
      }),
    };
  }
  return cached.handle;
}

/** Forget the session, for when the server says it has expired. */
export function resetAgentSession() {
  cached = null;
}
