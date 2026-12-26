import { HttpMethod, type PaginatedResponse, request } from "@/lib/request";

/**
 * Best-effort facility id straight from the URL, for plugin slots that don't
 * receive it as a prop. Mirrors care_fe's own `useCurrentFacility`
 * path-parsing convention (`/facility/:facilityId/...`).
 */
export function resolveFacilityIdFromPath(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const segments = window.location.pathname.split("/");
  return segments[1] === "facility" ? segments[2] || undefined : undefined;
}

const LAST_FACILITY_KEY = "care_filly_last_facility";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The facilities the user can open, first one first. Cached for a minute. */
let facilityList: { ids: string[]; at: number } | null = null;

export async function listFacilityIds(): Promise<string[]> {
  if (facilityList && Date.now() - facilityList.at < 60_000) {
    return facilityList.ids;
  }
  try {
    const { results } = await request(
      {
        path: "/api/v1/facility/",
        method: HttpMethod.GET,
        TResponse: {} as PaginatedResponse<{ id: string }>,
      },
      { queryParams: { limit: 50 } },
    );
    const ids = results
      .map((facility) => facility.id)
      .filter((id) => UUID.test(id));
    facilityList = { ids, at: Date.now() };
    return ids;
  } catch {
    return [];
  }
}

/** Keeps a facility as the one to use when the page names none. */
export function rememberFacilityId(id: string) {
  try {
    localStorage.setItem(LAST_FACILITY_KEY, id);
  } catch {
    // Storage is off: the next command looks it up again.
  }
}

/**
 * The facility to work in: the page's, else the one used last if the user can
 * still open it (a saved id outlives a reset database), else their first.
 */
export async function ensureFacilityId(): Promise<string | undefined> {
  const fromPath = resolveFacilityIdFromPath();
  if (fromPath && UUID.test(fromPath)) return fromPath;
  const ids = await listFacilityIds();
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_FACILITY_KEY);
  } catch {
    // Storage is off: fall through to the first facility.
  }
  return last && ids.includes(last) ? last : ids[0];
}
