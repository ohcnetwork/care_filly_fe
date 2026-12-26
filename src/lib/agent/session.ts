import {
  ensureFacilityId,
  listFacilityIds,
  rememberFacilityId,
} from "@/lib/facility";
import {
  MedispeakApiError,
  type MedispeakSessionHandle,
  createMedispeakSession,
} from "@/lib/medispeak-api";

import { clinicianName } from "./user";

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
let inFlight: {
  language: string;
  promise: Promise<MedispeakSessionHandle | null>;
} | null = null;

/** Hover and the real start share one lookup, so neither waits on a second. */
export function getAgentSession(
  language: string,
): Promise<MedispeakSessionHandle | null> {
  if (inFlight?.language === language) return inFlight.promise;
  const promise = loadAgentSession(language).finally(() => {
    if (inFlight?.promise === promise) inFlight = null;
  });
  inFlight = { language, promise };
  return promise;
}

async function loadAgentSession(
  language: string,
): Promise<MedispeakSessionHandle | null> {
  void clinicianName();
  const preferred = await ensureFacilityId();
  if (
    cached &&
    cached.facilityId === preferred &&
    cached.language === language
  ) {
    return cached.handle;
  }

  const attempt = async (facilityId: string) => {
    try {
      const handle = await createMedispeakSession({
        facilityId,
        language: [language],
      });
      cached = { facilityId, language, handle };
      rememberFacilityId(facilityId);
      return handle;
    } catch (error) {
      // 400: no such facility (a stale id); 403: Filly is not allowed there.
      if (
        error instanceof MedispeakApiError &&
        (error.status === 400 || error.status === 403)
      ) {
        return null;
      }
      throw error;
    }
  };

  // The facility of the page first, then each the user can open.
  const tried = new Set<string>();
  for (const facilityId of preferred
    ? [preferred, ...(await listFacilityIds())]
    : await listFacilityIds()) {
    if (tried.has(facilityId)) continue;
    tried.add(facilityId);
    const handle = await attempt(facilityId);
    if (handle) return handle;
  }
  return null;
}

/** Forget the session, for when the server says it has expired. */
export function resetAgentSession() {
  cached = null;
}
