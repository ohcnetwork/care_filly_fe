import { getCurrentUser } from "@/lib/structured/care-api";

let cached: Promise<string> | null = null;

/** The signed-in clinician's name, fetched once; empty when it cannot be read. */
export function clinicianName(): Promise<string> {
  cached ??= getCurrentUser().then((user) => {
    const name = [user?.first_name, user?.last_name]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!name) cached = null;
    return name;
  });
  return cached;
}
