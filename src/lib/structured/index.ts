import { deserializeAppointment } from "./appointment";
import type { CareUserMinimal } from "./care-api";
import {
  deserializeAllergies,
  deserializeDiagnosis,
  deserializeMedicationStatements,
  deserializeSymptoms,
  deserializeTimeOfDeath,
} from "./deserializers";
import { deserializeMedicationRequests } from "./medication-request";
import { deserializeProcedures } from "./procedure";
import { deserializeServiceRequests } from "./service-request";
import { formatDateQueryString } from "./time";
import type { SupportedStructuredType } from "./types";

export interface StructuredFillContext {
  currentUser?: CareUserMinimal | null;
  facilityId?: string | null;
  encounterId?: string | null;
  complaintText?: string;
}

function onsetExampleDate(daysAgo: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return formatDateQueryString(date);
}

const SNOMED_INFO_EXAMPLE = {
  code: "",
  display_names: ["Fever", "Fever (finding)"],
};

export const STRUCTURED_TEMPLATE_EXAMPLES: Record<
  SupportedStructuredType,
  unknown
> = {
  symptom: [
    {
      snomed_info: SNOMED_INFO_EXAMPLE,
      clinical_status: "active",
      verification_status: "confirmed",
      severity: "moderate",
      onset_datetime: onsetExampleDate(14),
      note: "for the past two weeks",
    },
  ],
  diagnosis: [
    {
      snomed_info: SNOMED_INFO_EXAMPLE,
      clinical_status: "active",
      verification_status: "confirmed",
      severity: "moderate",
      onset_datetime: onsetExampleDate(14),
      note: "for the past two weeks",
    },
  ],
  allergy_intolerance: [
    {
      snomed_info: {
        code: "",
        display_names: ["citrus fruit", "bitter orange"],
      },
      clinical_status: "active",
      category: "food",
      criticality: "low",
      verification_status: "confirmed",
      last_occurrence: onsetExampleDate(14),
      note: null,
    },
  ],
  medication_statement: [
    {
      medication: {
        code: "376771007",
        display_names: ["Zinc 25 mg oral capsule"],
      },
      dosage_instructions: "Take 1 tablet daily",
      information_source: "patient",
      take_from: null,
      take_until: null,
      reason: null,
      note: null,
    },
    {
      medication: {
        code: "",
        display_names: ["Metformin 500mg", "Metformin 500 mg oral tablet"],
      },
      dosage_instructions: "1 tablet twice daily",
      information_source: "related_person",
      take_from: onsetExampleDate(365 * 3),
      take_until: null,
      reason: "Diabetes",
      note: null,
    },
  ],
  medication_request: [
    {
      medicine: {
        code: "",
        display_names: ["Dolo 650", "Paracetamol 650 mg oral tablet"],
      },
      intent: "order",
      category: "outpatient",
      priority: "routine",
      dosage_frequency: "QD",
      dosage_duration: { value: 5, unit: "d" },
      dosage_dose_and_rate: {
        type: "ordered",
        dose_quantity: { value: 1, unit: "Tablet" },
      },

      dosage_additional_instruction: {
        code: "",
        display_names: ["Take with food"],
      },
      dosage_as_needed_for: null,
      dosage_route: { code: "", display_names: ["Oral"] },
      dosage_site: null,
      dosage_method: null,
      authored_on: null,
      note: null,
    },
    {
      medicine: {
        code: "",
        display_names: ["Pantoprazole 40mg", "Pantoprazole 40 mg oral tablet"],
      },
      intent: "order",
      category: "outpatient",
      priority: "routine",
      dosage_frequency: "1-0-0",
      dosage_duration: { value: 7, unit: "d" },
      dosage_dose_and_rate: {
        type: "ordered",
        dose_quantity: { value: 1, unit: "Tablet" },
      },
      dosage_additional_instruction: null,
      dosage_as_needed_for: { code: "", display_names: ["Nausea"] },
      dosage_route: { code: "", display_names: ["Oral"] },
      dosage_site: null,
      dosage_method: null,
      authored_on: null,
      note: null,
    },
    {
      // Route/site/method example: "Give ceftriaxone 1 gram IM into the
      // left gluteal region, once daily for 5 days".
      medicine: {
        code: "",
        display_names: ["Ceftriaxone 1g injection"],
      },
      intent: "order",
      category: "inpatient",
      priority: "routine",
      dosage_frequency: "QD",
      dosage_duration: { value: 5, unit: "d" },
      dosage_dose_and_rate: {
        type: "ordered",
        dose_quantity: { value: 1, unit: "g" },
      },
      dosage_additional_instruction: null,
      dosage_as_needed_for: null,
      dosage_route: { code: "", display_names: ["Intramuscular"] },
      dosage_site: { code: "", display_names: ["Gluteal region"] },
      dosage_method: { code: "", display_names: ["Injection"] },
      authored_on: null,
      note: null,
    },
    {
      // Taper/step regimen example: "1 tablet daily for 2 weeks, then 2
      // tablets daily for 4 weeks" — use dosage_phases instead of the flat
      // dosage_frequency/dosage_duration/dosage_dose_and_rate fields.
      medicine: {
        code: "",
        display_names: ["Dolo 650", "Paracetamol 650 mg oral tablet"],
      },
      intent: "order",
      category: "outpatient",
      priority: "routine",
      dosage_phases: [
        {
          dosage_frequency: "QD",
          dosage_duration: { value: 2, unit: "wk" },
          dosage_dose_and_rate: {
            type: "ordered",
            dose_quantity: { value: 1, unit: "Tablet" },
          },
        },
        {
          dosage_frequency: "QD",
          dosage_duration: { value: 4, unit: "wk" },
          dosage_dose_and_rate: {
            type: "ordered",
            dose_quantity: { value: 2, unit: "Tablet" },
          },
        },
      ],
      dosage_additional_instruction: null,
      dosage_as_needed_for: null,
      dosage_route: null,
      dosage_site: null,
      dosage_method: null,
      authored_on: null,
      note: null,
    },
  ],
  service_request: [
    {
      activity_definition: {
        title: "Lipid Panel",
        display_names: ["Lipid Panel", "lipid profile"],
      },
      intent: "order",
      priority: "routine",
      body_site: null,
      patient_instruction: null,
      note: null,
    },
    {
      activity_definition: {
        title: "Complete Blood Count",
        display_names: ["CBC", "Complete Blood Count"],
      },
      intent: "order",
      priority: "asap",
      body_site: null,
      patient_instruction:
        "Fast (no food or drink) for 12 hours before the test",
      note: null,
    },
  ],
  time_of_death: "2026-08-18T15:45:00.000Z",
  appointment: {
    resource_type: "practitioner",
    resource_name: "Dr. Smith",
    date: "2026-09-16",
    time: "15:00",
    note: "Follow-up for hypertension",
  },
  procedure: [
    {
      snomed_info: {
        code: "",
        display_names: ["Appendectomy", "Appendicectomy"],
      },
      status: "completed",
      status_reason: null,
      outcome: "successful",
      occurrence_datetime: onsetExampleDate(365),
      occurrence_string: null,
      body_site: null,
      reason: [{ code: "", display_names: ["Acute appendicitis"] }],
      note: null,
    },
  ],
};

export const STRUCTURED_TEMPLATE_DESCRIPTIONS: Record<
  SupportedStructuredType,
  string
> = {
  symptom:
    "array of symptoms; snomed_info required (code must always be left as an empty string — never guess or fabricate a SNOMED code, matching is done from display_names); onset_datetime as date only YYYY-MM-DD (if patient says '2 weeks ago', subtract from today; if no onset timing is mentioned at all, use today's date — the date of examination — do NOT guess or fabricate a date)",
  diagnosis:
    "array of diagnoses; snomed_info required (code must always be left as an empty string — never guess or fabricate a SNOMED code, matching is done from display_names); onset_datetime as date only YYYY-MM-DD (compute from relative phrases like '3 days ago'; if no onset timing is mentioned at all, use today's date — the date of examination — do NOT guess or fabricate a date)",
  allergy_intolerance:
    "array of allergies/intolerances; snomed_info from substance hierarchy (code must always be left as an empty string); criticality is exactly one of low | high | unable_to_assess (map 'mild'/'moderate' to low, 'severe'/'anaphylaxis' to high, use unable_to_assess if not stated or unclear — never use any other word); last_occurrence is the date (YYYY-MM-DD) of the most recent reaction, only if explicitly mentioned (e.g. 'last reaction was 2 weeks ago', 'happened last month', since 2020) — compute relative phrases from today's date, omit entirely if not mentioned, never guess",
  medication_statement:
    "array of medications the patient is ALREADY taking (not new prescriptions — those go under medication_request instead); take_from is when they started taking it, as date only YYYY-MM-DD — compute from relative phrases like 'for the past 3 years', 'since last month' (subtract from today); do NOT fabricate it if no duration/start is mentioned at all, leave null; take_until is when they stopped — only set it if the patient says they no longer take it, otherwise null (still taking it now); reason is why they take it, e.g. 'for diabetes', 'for high blood pressure' — capture it whenever stated, do not leave it null when a reason was given; information_source is who reported this medication to the clinician: 'patient' (default — the patient themselves reports it), 'practitioner' (another clinician's report/referral), or 'related_person' (a caregiver/family member reporting on the patient's behalf, e.g. 'her son says she takes...', 'the attendant mentioned') — default to patient when the source isn't stated",
  medication_request:
    "array of NEW prescriptions; ONLY include a medicine if the clinician explicitly said they are prescribing/starting it by name — never invent, infer, suggest, or auto-prescribe a medication that was not explicitly stated, even if it would be a routine/likely choice for the diagnosis; if no medication was explicitly prescribed, return an empty array []; medicine.display_names must include brand + strength (e.g. Dolo 650, Pantoprazole 40mg); always include dosage_frequency (QD, BID, 1-0-1, etc.) and dosage_duration when stated; for a taper/step regimen where the dose or frequency explicitly changes partway through (e.g. '1 tablet daily for 2 weeks, then 2 tablets daily for 4 weeks'), use dosage_phases (an array of {dosage_frequency, dosage_duration, dosage_dose_and_rate}) instead of the flat fields — one entry per phase, in the order stated; omit dosage_phases entirely for an ordinary single-phase prescription. ALWAYS include these six keys on every item, set to null when not mentioned — never just drop the key: dosage_additional_instruction ({code: '', display_names: [...]}) — capture this whenever the clinician gives an instruction like 'take with food', 'avoid alcohol', 'on an empty stomach', it's easy to miss but very common, do not leave it null when one was said; dosage_as_needed_for ({code: '', display_names: [...]}) for a PRN reason like 'as needed for pain'; dosage_route ({code: '', display_names: [...]}) e.g. oral/IV/IM/topical, whenever the route is stated (even just 'by mouth' or 'IM'); dosage_site ({code: '', display_names: [...]}) body site, e.g. for injections ('into the left arm', 'gluteal region'); dosage_method ({code: '', display_names: [...]}) e.g. swallow/inject/apply/inhale; authored_on (ISO datetime, only if the clinician gave an explicit prescribing date/time, e.g. 'starting Monday' — never fabricate, null defaults to now)",
  service_request:
    "array of investigations/lab tests/imaging ordered; each needs activity_definition with title or display_names (e.g. Lipid Panel, CBC, Chest X-Ray); put catalog items here; put anything NOT in the facility catalog under the separate 'Other Investigation' field key or in the free-text note; priority is exactly one of routine | urgent | asap | stat — 'as soon as possible'/'ASAP' maps to asap (NOT urgent), 'urgent' is for urgent-but-not-immediate, 'stat' is for immediate/emergency, default routine when unstated; patient_instruction is any instruction spoken TO THE PATIENT about that specific test (fasting/food restriction, hydration, stopping a medication beforehand, etc.) — capture it whenever mentioned, even briefly, it is a very common field, do not leave it null when the clinician gives such an instruction; body_site is only for a test/imaging targeting a specific anatomical location (e.g. chest X-ray, knee MRI), as snomed_info { code, display_names }, omit if not mentioned",
  time_of_death:
    "the exact date/time the clinician pronounced death, as a plain ISO datetime string (e.g. '2026-05-02T02:00:00'); only include if a death pronouncement was explicitly stated (e.g. 'died around 2 AM', 'time of death 14:20', 'died/dead on 24 may 2025'); leave this out entirely otherwise — never infer or guess a time",
  appointment:
    "a single follow-up/appointment booking request, as one object (not an array) — only include this if the clinician explicitly asked to schedule/book a follow-up or appointment, never infer one just because a review date was mentioned in passing; resource_name is who/what to book with, only if explicitly named (a person's name, e.g. 'Dr. Smith'; a location, e.g. 'X-ray room', 'OPD 3'; or a named clinical service, e.g. 'Physiotherapy') — omit entirely if they just say 'book a follow-up' with nothing named, it then defaults to whoever is running this consultation; resource_type must be set whenever resource_name is set — exactly one of practitioner (a person) | location (a room/ward/physical place) | healthcare_service (a named clinical service, not a person or place) — infer it from what kind of thing resource_name refers to, omit both together if nothing was named; date is the day requested (this IS a future date being scheduled, not a past onset — resolve relative phrases like 'next Tuesday', 'in two weeks', 'next month' against today) as YYYY-MM-DD; time is the requested time, as 24-hour HH:mm if a specific time was stated, or 'morning'/'afternoon'/'evening' if only a loose time of day was given — omit entirely if no time was mentioned at all; note is any free-text reason/instruction for the visit, if stated",
  procedure:
    "array of procedures ALREADY performed (or explicitly not done/stopped) on the patient — surgeries, interventions, biopsies, etc. in the past or just now; NOT investigations/tests to be ordered (those go under service_request) and NOT future plans; snomed_info required (code must always be left as an empty string — never guess or fabricate a SNOMED code, matching is done from display_names); status is exactly one of completed | not_done | stopped | unknown, default completed when it was performed; status_reason ({code: '', display_names: [...]}) only when status is not_done or stopped and a reason was given; outcome is exactly one of successful | partially_successful | unsuccessful, omit/null if not stated; occurrence_datetime is the date performed as YYYY-MM-DD (resolve relative phrases like 'last year', '3 months ago' against today, never a future date) — if the timing is too vague to compute a date (e.g. 'in childhood', 'as a teenager') leave it null and put the phrase in occurrence_string instead; never fabricate a date; body_site and reason are arrays of {code: '', display_names: [...]} — only when explicitly stated; note is any free-text comment about the procedure",
};

export async function deserializeStructuredData(
  structuredType: SupportedStructuredType,
  raw: unknown,
  current: unknown,
  context?: StructuredFillContext,
): Promise<{ data: unknown; errors: string[]; supplementalNote?: string }> {
  const onsetOptions = context?.complaintText
    ? { complaintText: context.complaintText }
    : undefined;

  switch (structuredType) {
    case "symptom":
      return deserializeSymptoms(
        raw,
        current as unknown[] | null,
        onsetOptions,
      );
    case "diagnosis":
      return deserializeDiagnosis(
        raw,
        current as unknown[] | null,
        onsetOptions,
      );
    case "allergy_intolerance":
      return deserializeAllergies(raw, current as unknown[] | null);
    case "medication_statement":
      return deserializeMedicationStatements(raw, current as unknown[] | null);
    case "medication_request":
      return deserializeMedicationRequests(
        raw,
        current as unknown[] | null,
        context,
      );
    case "service_request": {
      const result = await deserializeServiceRequests(
        raw,
        current as unknown[] | null,
        context,
      );
      return {
        data: result.data,
        errors: result.errors,
        supplementalNote: result.supplementalNote,
      };
    }
    case "time_of_death":
      return deserializeTimeOfDeath(raw, current as unknown[] | null);
    case "appointment":
      return deserializeAppointment(raw, current as unknown[] | null);
    case "procedure":
      return deserializeProcedures(raw, current as unknown[] | null);
    default:
      return { data: current, errors: [] };
  }
}
