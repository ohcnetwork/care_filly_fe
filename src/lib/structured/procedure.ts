import {
  type DeserializeResult,
  dedupeByCode,
  formatDisplayNames,
  normalizeDisplayNames,
  normalizeSnomedInfo,
  resolveFindingCode,
} from "./deserializers";
import {
  isPlausiblePastDate,
  noNullStrings,
  parseRelativeOnset,
  validateDate,
} from "./time";
import type { Code } from "./types";
import { lookupCode } from "./valueset";

// Mirrors care_fe's PROCEDURE_STATUS / PROCEDURE_OUTCOME (historical statuses only).
const PROCEDURE_STATUS = [
  "completed",
  "not_done",
  "stopped",
  "unknown",
] as const;
const PROCEDURE_OUTCOME = [
  "successful",
  "partially_successful",
  "unsuccessful",
] as const;
const STATUS_WITH_REASON = ["not_done", "stopped"];

function normalizeToken(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function pickEnum<T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | undefined {
  const normalized = normalizeToken(value);
  return allowed.find((option) => option === normalized);
}

/** Past date only, and no default — most procedures are recorded long after the fact. */
function resolveOccurrence(row: Record<string, unknown>): {
  occurrence_datetime?: string;
  occurrence_string?: string;
} {
  const candidate = row.occurrence_datetime;
  if (typeof candidate === "string" && candidate.trim()) {
    const dateOnly =
      parseRelativeOnset(candidate) ?? validateDate(candidate.slice(0, 10));
    if (dateOnly && isPlausiblePastDate(dateOnly)) {
      const [year, month, day] = dateOnly.split("-").map(Number);
      // Matches care_fe's picker, which stores the start of the local day.
      return {
        occurrence_datetime: new Date(year, month - 1, day).toISOString(),
      };
    }
  }

  const description =
    typeof row.occurrence_string === "string"
      ? noNullStrings(row.occurrence_string.trim())
      : undefined;
  return description ? { occurrence_string: description } : {};
}

async function resolveCodeList(
  value: unknown,
  valueSetSlug: string,
  label: string,
  errors: string[],
): Promise<Code[]> {
  if (!Array.isArray(value)) return [];
  const resolved = await Promise.all(
    value.map(async (item) => {
      if (!item || typeof item !== "object") return undefined;
      const snomed = normalizeSnomedInfo(item as Record<string, unknown>);
      if (!snomed) return undefined;
      const names = normalizeDisplayNames(snomed.display_names);
      const code = await lookupCode(snomed.code, names, valueSetSlug);
      if (!code) {
        errors.push(
          `Could not find a ${label} matching "${formatDisplayNames(names)}". Please enter manually.`,
        );
      }
      return code ?? undefined;
    }),
  );
  return dedupeByCode(resolved, new Set(), (c) => c.code);
}

export async function deserializeProcedures(
  data: unknown,
  currentData: unknown[] | null | undefined,
): Promise<DeserializeResult<unknown[]>> {
  if (!Array.isArray(data)) return { data: currentData ?? [], errors: [] };

  const errors: string[] = [];
  const current = (currentData ?? []) as Array<{ code: Code; status?: string }>;
  // A row marked entered in error does not exist, so its code can be added again.
  const currentCodes = new Set(
    current
      .filter((p) => p.status !== "entered_in_error")
      .map((p) => p.code.code),
  );
  const parsed = await Promise.all(
    data.map(async (item) => {
      try {
        const row = item as Record<string, unknown>;
        const snomed = normalizeSnomedInfo(row);
        if (!snomed) return undefined;

        const { code, error } = await resolveFindingCode(
          snomed,
          "system-procedure-code",
          "procedure",
        );
        if (error) errors.push(error);
        if (!code) return undefined;

        const status = pickEnum(row.status, PROCEDURE_STATUS) ?? "completed";

        let statusReason: Code | null = null;
        if (
          STATUS_WITH_REASON.includes(status) &&
          row.status_reason &&
          typeof row.status_reason === "object"
        ) {
          [statusReason = null] = await resolveCodeList(
            [row.status_reason],
            "system-procedure-status-reason",
            "status reason",
            errors,
          );
        }

        const [bodySite, reason] = await Promise.all([
          resolveCodeList(
            row.body_site,
            "system-body-site",
            "body site",
            errors,
          ),
          resolveCodeList(
            row.reason,
            "system-procedure-reason",
            "procedure reason",
            errors,
          ),
        ]);

        const occurrence = resolveOccurrence(row);

        return {
          code,
          status,
          ...(statusReason && { status_reason: statusReason }),
          outcome: pickEnum(row.outcome, PROCEDURE_OUTCOME) ?? null,
          occurrence,
          category: [],
          body_site: bodySite,
          reason,
          note: noNullStrings(row.note as string),
          dirty: true,
        };
      } catch (err) {
        errors.push(
          `Failed to parse procedure: ${err instanceof Error ? err.message : "unknown error"}`,
        );
        return undefined;
      }
    }),
  );

  const merged = [
    ...current,
    ...dedupeByCode(parsed, currentCodes, (p) => p.code.code),
  ];

  return { data: merged, errors };
}
