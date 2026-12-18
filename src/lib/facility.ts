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

/** The facility in the URL, else the last one opened on this device. */
export function resolveFacilityIdOrLast(): string | undefined {
  const fromPath = resolveFacilityIdFromPath();
  try {
    if (fromPath) {
      localStorage.setItem(LAST_FACILITY_KEY, fromPath);
      return fromPath;
    }
    return localStorage.getItem(LAST_FACILITY_KEY) ?? undefined;
  } catch {
    return fromPath;
  }
}
