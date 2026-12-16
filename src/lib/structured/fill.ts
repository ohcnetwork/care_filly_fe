import type {
  EnableWhenCondition,
  ScribeFormSummary,
  ScribeQuestionSummary,
} from "@/lib/types/filly";

import {
  getCurrentUser,
  getEncounterIdFromUrl,
  getFacilityIdFromUrl,
} from "./care-api";
import {
  DATE_BEARING_STRUCTURED_TYPES,
  buildDateContext,
} from "./date-contract";
import {
  STRUCTURED_TEMPLATE_DESCRIPTIONS,
  STRUCTURED_TEMPLATE_EXAMPLES,
  type StructuredFillContext,
  deserializeStructuredData,
} from "./index";
import { validateDate } from "./time";
import {
  BOOLEAN_NOT_MENTIONED,
  type SupportedStructuredType,
  isSupportedStructuredType,
} from "./types";

/** Refer to `useFillActions.ts` and see `coerceResponseValue` in care_fe. */
const WRITABLE_TYPES = new Set([
  "string",
  "text",
  "url",
  "choice",
  "integer",
  "decimal",
  "boolean",
  "time",
  "date",
  "dateTime",
]);

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const TIME_12H_PATTERN = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?\s*(am|pm)$/i;

function normalizeDateAnswer(raw: string): string | null {
  return validateDate(raw);
}

function normalizeDateTimeAnswer(raw: string): string | null {
  const date = new Date(raw.trim());
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeTimeAnswer(raw: string): string | null {
  const trimmed = raw.trim();
  if (TIME_PATTERN.test(trimmed)) return trimmed;

  const match = TIME_12H_PATTERN.exec(trimmed);
  if (!match) return null;
  let hours = Number(match[1]);
  const meridiem = match[3].toLowerCase();
  if (hours === 12) hours = 0;
  if (meridiem === "pm") hours += 12;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

/** Normalizes a matched date/dateTime/time answer into what care_fe's */
function normalizeTemporalAnswer(questionType: string, raw: string): string {
  const normalized =
    questionType === "date"
      ? normalizeDateAnswer(raw)
      : questionType === "dateTime"
        ? normalizeDateTimeAnswer(raw)
        : questionType === "time"
          ? normalizeTimeAnswer(raw)
          : null;
  return normalized ?? raw;
}

export interface FieldFill {
  questionnaireId: string;
  linkId: string;
  questionType: string;
  label: string;
  structuredType?: SupportedStructuredType;
  structuredEntries?: unknown[];
  structuredNewCount?: number;
  matchedValue: string | number | boolean | null;
  /** Set instead of `matchedValue` for a repeating (multi-select) choice
   *  question — every option the clinician mentioned, not just the first. */
  matchedValues?: (string | number)[];
  matchedNote: string | null;
  /** True when the question already had an answer before this extraction
   *  pass. Writing would REPLACE it wholesale (`questionnaire.response.set`
   *  never appends), so it's held back for an explicit clinician
   *  confirmation instead of being auto-applied like an unanswered field. */
  needsConfirmation?: boolean;
  /** The question's existing answer(s), shown next to the newly extracted
   *  value so the clinician can compare before replacing it. */
  existingValue?: string | null;
  /** Raw existing answer values (only set alongside `matchedValues`) —
   *  lets a repeating (multi-select) question be merged with the new
   *  selections instead of only replaced or kept as-is. */
  existingValues?: unknown[];
  /** Set once the clinician explicitly chose to keep the existing answer
   *  instead of replacing it with the newly extracted value. */
  keptExisting?: boolean;
  /** Set once the write has been attempted and the host rejected it, or
   *  when extraction itself found a value but couldn't use it (e.g. an
   *  unresolvable structured lookup) — shown instead of a value so it's
   *  never silently dropped with no explanation. */
  error?: string;
  /** `error` is a note on a field that was still filled — not a failure. */
  warning?: boolean;
}

export interface SetResponseInput {
  questionnaire_id: string;
  link_id: string;
  values: Array<string | number | boolean | Record<string, unknown>>;
  note?: string;
}

function normalizeLabel(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isValueDataKey(key: string): boolean {
  return key !== "clinical_notes" && !key.endsWith("_note");
}

export function findMatchingLabel(
  questionText: string,
  data: Record<string, unknown>,
  scalarOnly = false,
): string | null {
  const normalizedQ = normalizeLabel(questionText);
  const candidateKeys = Object.keys(data).filter((label) => {
    if (!isValueDataKey(label)) return false;
    const raw = data[label];
    return !(scalarOnly && raw != null && typeof raw === "object");
  });

  // Prefer an exact match over a loose substring one, so a stray key like
  // "additional_symptoms" can't win over the real "symptom" key.
  const exact = candidateKeys.find(
    (label) => normalizeLabel(label) === normalizedQ,
  );
  if (exact) return exact;

  for (const label of candidateKeys) {
    const normalizedLabel = normalizeLabel(label);
    if (
      normalizedQ.includes(normalizedLabel) ||
      normalizedLabel.includes(normalizedQ)
    ) {
      return label;
    }
  }

  if (normalizedQ.includes("systolic") || normalizedQ.includes("diastolic")) {
    for (const label of candidateKeys) {
      if (normalizeLabel(label).includes("bloodpressure")) return label;
    }
  }

  return null;
}

// Rejects a value that's itself serialized structured-data JSON (a stray
// fuzzy-match leak), so it never gets written into a plain text/note field.
function looksLikeSerializedStructuredData(text: string): boolean {
  return /^[[{]/.test(text) && parseStructuredRaw(text) !== null;
}

function extractScalarValue(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if ("value" in obj) return extractScalarValue(obj.value);
    return null;
  }
  if (Array.isArray(raw)) return null;
  const text = String(raw).trim();
  if (text === "") return null;
  if (looksLikeSerializedStructuredData(text)) return null;
  return text;
}

export function matchVitalToQuestion(
  questionText: string,
  data: Record<string, unknown>,
): string | null {
  const label = findMatchingLabel(questionText, data, true);
  if (!label) return null;

  const value = extractScalarValue(data[label]);
  if (value === null) return null;

  const normalizedQ = normalizeLabel(questionText);

  if (normalizeLabel(label).includes("bloodpressure") && value.includes("/")) {
    if (normalizedQ.includes("systolic")) return value.split("/")[0];
    if (normalizedQ.includes("diastolic")) return value.split("/")[1];
  }

  return value;
}

/** Same lookup as `matchVitalToQuestion`, but for a repeating (multi-select)
 *  choice question: `findMatchingLabel` runs with `scalarOnly=false` so a
 *  `multi_select` field's array value isn't filtered out, then every
 *  element is coerced to a scalar (a model that answers with a single
 *  string for a multi-select field still works, wrapped as a 1-item list). */
export function matchMultiVitalToQuestion(
  questionText: string,
  data: Record<string, unknown>,
): string[] | null {
  const label = findMatchingLabel(questionText, data, false);
  if (!label) return null;

  const raw = data[label];
  const items = Array.isArray(raw) ? raw : [raw];
  const values = items
    .map((item) => extractScalarValue(item))
    .filter((v): v is string => v !== null);
  return values.length ? values : null;
}

export function matchNoteToQuestion(
  questionText: string,
  data: Record<string, unknown>,
): string | null {
  const label = findMatchingLabel(questionText, data, true);
  if (!label) return null;

  const wrappedNote =
    typeof data[label] === "object" &&
    data[label] !== null &&
    !Array.isArray(data[label]) &&
    "note" in (data[label] as Record<string, unknown>)
      ? (data[label] as Record<string, unknown>).note
      : undefined;

  const note = wrappedNote ?? data[`${label}_note`];
  if (note == null) return null;
  const text = String(note).trim();
  if (text === "" || looksLikeSerializedStructuredData(text)) return null;
  return text;
}

function tryParseJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function parseStructuredRaw(raw: unknown): unknown[] | null {
  if (raw == null) return null;

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    if (!/^[[{]/.test(trimmed)) return [trimmed];

    let result = tryParseJSON(trimmed);
    if (result === undefined) {
      result = tryParseJSON(trimmed.replace(/\\"/g, '"'));
    }
    if (result === undefined) return null;
    parsed = result;
  }

  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === "object" && parsed !== null) return [parsed];
  return null;
}

const ENABLE_WHEN_TRUE_STRINGS = new Set(["true", "on", "ok", "y", "yes", "1"]);
const ENABLE_WHEN_FALSE_STRINGS = new Set(["false", "off", "no", "n", "0"]);

function normalizeEnableWhenValue(value: unknown): unknown {
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (ENABLE_WHEN_TRUE_STRINGS.has(v)) return true;
    if (ENABLE_WHEN_FALSE_STRINGS.has(v)) return false;
  }
  return value;
}

function evaluateEnableWhenCondition(
  condition: EnableWhenCondition,
  values: unknown[],
): boolean {
  const normalizedValues = values.map(normalizeEnableWhenValue);
  const expected = normalizeEnableWhenValue(condition.answer);

  switch (condition.operator) {
    case "exists":
      return condition.answer ? values.length > 0 : values.length === 0;
    case "equals":
      return normalizedValues.includes(expected);
    case "not_equals":
      return (
        normalizedValues.length > 0 && !normalizedValues.includes(expected)
      );
    case "greater":
    case "less":
    case "greater_or_equals":
    case "less_or_equals": {
      const expectedNum = Number(expected);
      if (Number.isNaN(expectedNum)) return false;
      return normalizedValues.some((v) => {
        const num = Number(v);
        if (Number.isNaN(num)) return false;
        if (condition.operator === "greater") return num > expectedNum;
        if (condition.operator === "less") return num < expectedNum;
        if (condition.operator === "greater_or_equals")
          return num >= expectedNum;
        return num <= expectedNum;
      });
    }
    default:
      return false;
  }
}

/**
 * Re-evaluates a question's enable_when using this pass's freshly
 * extracted value for its trigger — preferred over the trigger's already-
 * saved value — so a dependent field can still be filled when both it and
 * its trigger were said in the same sentence, not yet written to the form.
 * Falls back to the precomputed `enabled` flag entirely until care_fe
 * ships `enable_when`/`ancestors_enabled` (both optional), and for any
 * question with no conditions of its own.
 */
function isQuestionEnabledForFill(
  question: ScribeQuestionSummary,
  byLinkId: Map<string, ScribeQuestionSummary>,
  data: Record<string, unknown>,
): boolean {
  if (!question.enable_when?.length) return question.enabled;
  // An ancestor group being hidden can't be fixed by fresh trigger data.
  if (question.ancestors_enabled === false) return false;

  const results = question.enable_when.map((condition) => {
    const trigger = byLinkId.get(condition.question);
    if (!trigger || trigger.enabled === false) {
      // A hidden/missing trigger has no real answer either way.
      return evaluateEnableWhenCondition(condition, []);
    }
    const extracted = matchVitalToQuestion(trigger.text, data);
    const freshValues =
      extracted && extracted.toLowerCase() !== BOOLEAN_NOT_MENTIONED
        ? [extracted]
        : null;
    const values =
      freshValues ?? (Array.isArray(trigger.values) ? trigger.values : []);
    return evaluateEnableWhenCondition(condition, values);
  });

  return question.enable_behavior === "any"
    ? results.some(Boolean)
    : results.every(Boolean);
}

/** Every question across every open form, keyed by link_id — enable_when
 *  conditions reference a trigger by link_id, and a trigger can in theory
 *  live in a different (sibling) form than its dependent. */
function buildQuestionIndex(
  forms: ScribeFormSummary[],
): Map<string, ScribeQuestionSummary> {
  const index = new Map<string, ScribeQuestionSummary>();
  for (const form of forms) {
    for (const question of form.questions) {
      index.set(question.link_id, question);
    }
  }
  return index;
}

/** The question's already-saved answer(s), as plain text for comparison
 *  against a freshly extracted value/values — `null` if unanswered. */
function formatExistingAnswer(values: unknown[] | undefined): string | null {
  if (!values?.length) return null;
  const text = values.map((v) => String(v)).join(", ");
  return text.trim() || null;
}

/**
 * Match extracted `data` onto the open session's writable questions.
 * `forms` is `questionnaire.forms.list`'s result. A currently-disabled
 * question is still considered: `isQuestionEnabledForFill` re-checks it
 * using this pass's own extracted data before falling back to the
 * precomputed `enabled` flag, so a dependent field whose trigger was just
 * said in the same sentence isn't skipped just because the trigger hasn't
 * been written to the form yet.
 */
export async function collectFieldsToFill(
  forms: ScribeFormSummary[],
  data: Record<string, unknown>,
): Promise<FieldFill[]> {
  const fieldsToFill: FieldFill[] = [];

  const fillContext: StructuredFillContext = {
    currentUser: await getCurrentUser(),
    facilityId: getFacilityIdFromUrl(),
    encounterId: getEncounterIdFromUrl(),
    complaintText: extractComplaintText(data),
  };

  const structuredCandidates: StructuredCandidate[] = [];
  const questionsByLinkId = buildQuestionIndex(forms);

  for (const form of forms) {
    for (const question of form.questions) {
      if (!isQuestionEnabledForFill(question, questionsByLinkId, data))
        continue;

      if (isSupportedStructuredType(question.structured_type)) {
        const label = findMatchingLabel(question.text, data);
        if (!label) continue;
        const raw = parseStructuredRaw(data[label]);
        if (!raw?.length) continue;

        structuredCandidates.push({
          questionnaireId: form.questionnaire_id,
          linkId: question.link_id,
          label: question.text,
          structuredType: question.structured_type,
          raw,
          existingEntries: Array.isArray(question.values)
            ? question.values
            : [],
        });
        continue;
      }

      if (!WRITABLE_TYPES.has(question.type)) continue;

      if (question.type === "choice" && question.repeats) {
        const rawValues = matchMultiVitalToQuestion(question.text, data);
        const matchedNote = matchNoteToQuestion(question.text, data);
        // "not_mentioned" is a sentinel meaning "no answer was given" —
        // never insert it as if it were a real selection.
        const matchedValues = rawValues?.filter(
          (v) => v.toLowerCase() !== BOOLEAN_NOT_MENTIONED,
        );

        if (!matchedValues?.length) {
          if (matchedNote === null || question.answered) continue;
        }

        const existingValue = formatExistingAnswer(question.values);
        const needsConfirmation =
          !!matchedValues?.length &&
          question.answered &&
          existingValue !== matchedValues.join(", ");

        fieldsToFill.push({
          questionnaireId: form.questionnaire_id,
          linkId: question.link_id,
          questionType: question.type,
          label: question.text,
          matchedValue: null,
          matchedValues: matchedValues?.length ? matchedValues : undefined,
          matchedNote,
          ...(needsConfirmation && {
            needsConfirmation,
            existingValue,
            existingValues: question.values,
          }),
        });
        continue;
      }

      const rawValue = matchVitalToQuestion(question.text, data);
      const matchedNote = matchNoteToQuestion(question.text, data);
      // "not_mentioned" is a sentinel meaning "no answer was given" — never
      // insert it as if it were real data.
      const matchedValue =
        rawValue?.toLowerCase() === BOOLEAN_NOT_MENTIONED
          ? null
          : rawValue && ["date", "dateTime", "time"].includes(question.type)
            ? normalizeTemporalAnswer(question.type, rawValue)
            : rawValue;

      if (matchedValue === null) {
        if (matchedNote === null || question.answered) continue;
      }

      const existingValue = formatExistingAnswer(question.values);
      const needsConfirmation =
        matchedValue !== null &&
        question.answered &&
        existingValue !== String(matchedValue);

      fieldsToFill.push({
        questionnaireId: form.questionnaire_id,
        linkId: question.link_id,
        questionType: question.type,
        label: question.text,
        matchedValue,
        matchedNote,
        ...(needsConfirmation && { needsConfirmation, existingValue }),
      });
    }
  }

  const structuredResults = await Promise.all(
    structuredCandidates.map(async (candidate) => {
      try {
        const {
          data: entries,
          errors,
          supplementalNote,
        } = await deserializeStructuredData(
          candidate.structuredType,
          candidate.raw,
          candidate.existingEntries,
          fillContext,
        );
        if (errors.length) {
          console.warn(
            `[Filly] Structured fill warnings for ${candidate.label}:`,
            errors,
          );
        }
        return { candidate, entries, errors, supplementalNote };
      } catch (err) {
        console.warn(
          `[Filly] Skipping structured field "${candidate.label}":`,
          err,
        );
        return null;
      }
    }),
  );

  for (const result of structuredResults) {
    if (!result) continue;
    const { candidate, entries, errors, supplementalNote } = result;
    const mergedEntries = Array.isArray(entries) ? entries : [];
    const lengthDiff = mergedEntries.length - candidate.existingEntries.length;
    const contentChanged =
      lengthDiff !== 0 ||
      JSON.stringify(mergedEntries) !==
        JSON.stringify(candidate.existingEntries);

    if (!contentChanged && !supplementalNote) {
      fieldsToFill.push({
        questionnaireId: candidate.questionnaireId,
        linkId: candidate.linkId,
        questionType: "structured",
        structuredType: candidate.structuredType,
        label: candidate.label,
        matchedValue: null,
        matchedNote: null,
        error: errors.length ? errors.join("; ") : "Already recorded/exist",
      });
      continue;
    }

    fieldsToFill.push({
      questionnaireId: candidate.questionnaireId,
      linkId: candidate.linkId,
      questionType: "structured",
      label: candidate.label,
      structuredType: candidate.structuredType,
      structuredEntries: mergedEntries,
      structuredNewCount: lengthDiff > 0 ? lengthDiff : contentChanged ? 1 : 0,
      matchedValue: null,
      matchedNote: supplementalNote ? `Also order: ${supplementalNote}` : null,
    });

    if (errors.length) {
      fieldsToFill.push({
        questionnaireId: candidate.questionnaireId,
        linkId: candidate.linkId,
        questionType: "structured",
        structuredType: candidate.structuredType,
        label: candidate.label,
        matchedValue: null,
        matchedNote: null,
        error: errors.join("; "),
        warning: true,
      });
    }

    // A service_request's leftover free-text ("Also order: physio referral")
    // has nowhere structured to go — best-effort route it onto whichever
    // open text question looks like the form's "Other investigation" field.
    if (candidate.structuredType === "service_request") {
      const otherLabel = findOtherInvestigationLabel(data);
      const directOtherValue = otherLabel
        ? extractScalarValue(data[otherLabel])
        : null;
      const otherInvestigationText = [supplementalNote, directOtherValue]
        .filter((value): value is string => !!value?.trim())
        .join("\n");

      if (otherInvestigationText) {
        const fallback = findOtherInvestigationQuestion(
          forms,
          candidate.linkId,
        );
        if (fallback) {
          fieldsToFill.push({
            questionnaireId: fallback.questionnaireId,
            linkId: fallback.linkId,
            questionType: fallback.questionType,
            label: fallback.text,
            matchedValue: otherInvestigationText,
            matchedNote: null,
          });
        }
      }
    }
  }

  return fieldsToFill;
}

/** The `questionnaire.response.set` action's input for one matched
 *  field — scalar or structured. A structured `values` array is the FULL
 *  desired list (`field.structuredEntries` already carries existing rows
 *  merged with the new ones): the action replaces the answer wholesale,
 *  it never appends. */
export function buildSetResponseInput(field: FieldFill): SetResponseInput {
  return {
    questionnaire_id: field.questionnaireId,
    link_id: field.linkId,
    values: field.structuredType
      ? sanitizeStructuredEntries(field.structuredEntries ?? [])
      : field.matchedValues?.length
        ? field.matchedValues
        : field.matchedValue !== null
          ? [field.matchedValue]
          : [],
    ...(field.matchedNote !== null && { note: field.matchedNote }),
  };
}

function sanitizeStructuredEntries(
  entries: unknown[],
): Record<string, unknown>[] {
  return JSON.parse(JSON.stringify(entries));
}

interface StructuredCandidate {
  questionnaireId: string;
  linkId: string;
  label: string;
  structuredType: SupportedStructuredType;
  raw: unknown[];
  existingEntries: unknown[];
}

function extractComplaintText(
  data: Record<string, unknown>,
): string | undefined {
  for (const label of Object.keys(data)) {
    if (!isValueDataKey(label)) continue;
    const normalized = normalizeLabel(label);
    if (
      normalized.includes("presentingcomplaint") ||
      normalized.includes("chiefcomplaint") ||
      normalized.includes("complaint")
    ) {
      const value = extractScalarValue(data[label]);
      if (value) return value;
    }
  }
  return undefined;
}

function findOtherInvestigationLabel(
  data: Record<string, unknown>,
): string | null {
  for (const label of Object.keys(data)) {
    if (!isValueDataKey(label)) continue;
    const normalized = normalizeLabel(label);
    if (
      normalized.includes("other") &&
      (normalized.includes("investigation") || normalized.includes("lab"))
    ) {
      return label;
    }
  }
  return null;
}

interface OtherInvestigationQuestion {
  questionnaireId: string;
  linkId: string;
  questionType: string;
  text: string;
}

function findOtherInvestigationQuestion(
  forms: ScribeFormSummary[],
  excludeLinkId: string,
): OtherInvestigationQuestion | null {
  let best: (OtherInvestigationQuestion & { score: number }) | null = null;

  const score = (question: ScribeQuestionSummary): number => {
    const normalized = normalizeLabel(question.text);
    if (normalized.includes("other") && normalized.includes("investigation"))
      return 100;
    if (normalized.includes("otherinvestigation")) return 95;
    if (normalized.includes("other")) return 90;
    if (normalized.includes("note")) return 50;
    return 0;
  };

  for (const form of forms) {
    for (const question of form.questions) {
      if (question.link_id === excludeLinkId) continue;
      if (question.type !== "text" && question.type !== "string") continue;

      const candidateScore = score(question);
      if (candidateScore > (best?.score ?? 0)) {
        best = {
          questionnaireId: form.questionnaire_id,
          linkId: question.link_id,
          questionType: question.type,
          text: question.text,
          score: candidateScore,
        };
      }
    }
  }

  return best
    ? {
        questionnaireId: best.questionnaireId,
        linkId: best.linkId,
        questionType: best.questionType,
        text: best.text,
      }
    : null;
}

export function getStructuredFieldDescription(
  structuredType: SupportedStructuredType,
  label: string,
): string {
  const base = `"${label}" (${STRUCTURED_TEMPLATE_DESCRIPTIONS[structuredType]})`;
  if (!DATE_BEARING_STRUCTURED_TYPES.has(structuredType)) return base;
  return `${base}. ${buildDateContext()}`;
}

export function getStructuredFieldExample(
  structuredType: SupportedStructuredType,
): unknown {
  return STRUCTURED_TEMPLATE_EXAMPLES[structuredType];
}
