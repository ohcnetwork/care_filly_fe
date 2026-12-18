import { resolveFacilityIdOrLast } from "@/lib/facility";
import { HttpMethod, type PaginatedResponse, request } from "@/lib/request";

import {
  type MatchResult,
  elementById,
  findByName,
  isSensitive,
  observeScreen,
  pressElement,
  scrollAreaAt,
  setFieldValue,
} from "./screen";
import type { AgentAction, AgentResult } from "./types";

const RESULT_LIMIT = 5;

interface EncounterListItem {
  id: string;
  patient: { id: string; name: string };
  current_location?: { name: string } | null;
}

interface PatientListItem {
  id: string;
  name: string;
  phone_number?: string;
}

const NEEDS_FACILITY: AgentResult = {
  ok: false,
  message: { key: "agent_needs_facility" },
};

function encounterHref(
  facilityId: string,
  patientId: string,
  encounterId: string,
) {
  return `/facility/${facilityId}/patient/${patientId}/encounter/${encounterId}/updates`;
}

const navigateAction: AgentAction = {
  id: "navigate",
  description: "Go to the patients list, the encounters list or the home page.",
  run: async ({ page }, { navigate }) => {
    const facilityId = resolveFacilityIdOrLast();
    if (page === "home") {
      await navigate("/");
    } else if (!facilityId) {
      return NEEDS_FACILITY;
    } else if (page === "patients") {
      await navigate(`/facility/${facilityId}/patients`);
    } else if (page === "encounters") {
      await navigate(`/facility/${facilityId}/encounters`);
    } else {
      return { ok: false, message: { key: "agent_unknown" } };
    }
    return { ok: true, message: { key: `agent_opening_${page}` } };
  },
};

const patientSearchAction: AgentAction = {
  id: "patient.search",
  description: "Find patients by name.",
  run: async ({ name }, { navigate }): Promise<AgentResult> => {
    const facilityId = resolveFacilityIdOrLast();
    const { results } = await request(
      {
        path: "/api/v1/patient/",
        method: HttpMethod.GET,
        TResponse: {} as PaginatedResponse<PatientListItem>,
      },
      { queryParams: { name, limit: RESULT_LIMIT } },
    );
    if (!results.length) {
      return {
        ok: false,
        message: { key: "agent_no_patient", params: { name } },
      };
    }
    const hrefFor = (patient: PatientListItem) =>
      facilityId
        ? `/facility/${facilityId}/patient/${patient.id}`
        : `/patient/${patient.id}`;
    if (results.length === 1) {
      await navigate(hrefFor(results[0]));
      return {
        ok: true,
        message: {
          key: "agent_opening_patient",
          params: { name: results[0].name },
        },
      };
    }
    return {
      ok: true,
      message: { key: "agent_pick_patient", params: { n: results.length } },
      options: results.map((patient) => ({
        label: patient.name,
        description: patient.phone_number,
        href: hrefFor(patient),
      })),
    };
  },
};

const encounterOpenAction: AgentAction = {
  id: "encounter.open",
  description: "Open the active encounter of a patient, found by name.",
  run: async ({ name }, { navigate }): Promise<AgentResult> => {
    const facilityId = resolveFacilityIdOrLast();
    if (!facilityId) return NEEDS_FACILITY;
    const { results } = await request(
      {
        path: "/api/v1/encounter/",
        method: HttpMethod.GET,
        TResponse: {} as PaginatedResponse<EncounterListItem>,
      },
      {
        queryParams: {
          facility: facilityId,
          name,
          status: "in_progress",
          limit: RESULT_LIMIT,
        },
      },
    );
    if (!results.length) {
      return {
        ok: false,
        message: { key: "agent_no_encounter", params: { name } },
      };
    }
    if (results.length === 1) {
      const [encounter] = results;
      await navigate(
        encounterHref(facilityId, encounter.patient.id, encounter.id),
      );
      return {
        ok: true,
        message: {
          key: "agent_opening_encounter",
          params: { name: encounter.patient.name },
        },
      };
    }
    return {
      ok: true,
      message: { key: "agent_pick_encounter", params: { n: results.length } },
      options: results.map((encounter) => ({
        label: encounter.patient.name,
        description: encounter.current_location?.name,
        href: encounterHref(facilityId, encounter.patient.id, encounter.id),
      })),
    };
  },
};

/** A plan names an element by its number; a spoken command, by its name. */
function resolveTarget(
  input: Record<string, string>,
  accept?: Parameters<typeof findByName>[2],
): MatchResult {
  if (input.id) {
    const entry = elementById(Number(input.id));
    return entry ? { kind: "match", target: entry } : { kind: "none" };
  }
  return findByName(input.target, observeScreen(), accept);
}

const clickAction: AgentAction = {
  id: "ui.click",
  description:
    "Click a button, link or tab on the page, by its name or number.",
  run: async (input, context): Promise<AgentResult> => {
    const target = input.target || `#${input.id}`;
    const found = resolveTarget(input);
    if (found.kind === "none") {
      return {
        ok: false,
        message: { key: "agent_no_element", params: { name: target } },
      };
    }
    if (found.kind === "ambiguous") {
      return {
        ok: false,
        message: { key: "agent_ambiguous", params: { name: target } },
      };
    }
    const { name, element } = found.target;
    if (context.cancelled()) {
      return { ok: false, message: { key: "agent_cancelled" } };
    }
    await context.point(element);
    if (isSensitive(name) && !(await context.confirm(name))) {
      return { ok: false, message: { key: "agent_cancelled" } };
    }
    if (context.cancelled()) {
      return { ok: false, message: { key: "agent_cancelled" } };
    }
    pressElement(element);
    return { ok: true, message: { key: "agent_clicked", params: { name } } };
  },
};

const typeAction: AgentAction = {
  id: "ui.type",
  description: "Type text into a field on the page, by its label or number.",
  run: async (input, context): Promise<AgentResult> => {
    const { text } = input;
    const target = input.target || `#${input.id}`;
    const found = resolveTarget(
      input,
      ({ element }) =>
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement,
    );
    if (
      found.kind === "match" &&
      !(
        found.target.element instanceof HTMLInputElement ||
        found.target.element instanceof HTMLTextAreaElement
      )
    ) {
      return { ok: false, message: { key: "agent_wont_type" } };
    }
    if (found.kind === "none") {
      return {
        ok: false,
        message: { key: "agent_no_element", params: { name: target } },
      };
    }
    if (found.kind === "ambiguous") {
      return {
        ok: false,
        message: { key: "agent_ambiguous", params: { name: target } },
      };
    }
    const { name, element } = found.target;
    const field = element as HTMLInputElement | HTMLTextAreaElement;
    // Secrets are never typed or read by Filly.
    if (
      field instanceof HTMLInputElement &&
      ["password", "file", "checkbox", "radio"].includes(field.type)
    ) {
      return { ok: false, message: { key: "agent_wont_type" } };
    }
    if (context.cancelled()) {
      return { ok: false, message: { key: "agent_cancelled" } };
    }
    await context.point(field);
    field.focus();
    setFieldValue(field, text);
    return { ok: true, message: { key: "agent_typed", params: { name } } };
  },
};

const scrollAction: AgentAction = {
  id: "ui.scroll",
  description: "Scroll the page up or down.",
  run: async ({ direction }): Promise<AgentResult> => {
    const area = scrollAreaAt(window.innerWidth / 2, window.innerHeight / 2);
    const step = (direction === "up" ? -1 : 1) * window.innerHeight * 0.8;
    area.scrollBy({ top: step, behavior: "smooth" });
    return { ok: true, message: { key: "agent_scrolled" } };
  },
};

const backAction: AgentAction = {
  id: "ui.back",
  description: "Go back to the previous page.",
  run: async (_input, { back }): Promise<AgentResult> => {
    back();
    return { ok: true, message: { key: "agent_went_back" } };
  },
};

const endAction: AgentAction = {
  id: "agent.end",
  description: "Stop listening, when the user says goodbye.",
  run: async (_input, { end }): Promise<AgentResult> => {
    end();
    return { ok: true, message: { key: "agent_goodbye" } };
  },
};

export const agentActions: AgentAction[] = [
  navigateAction,
  endAction,
  patientSearchAction,
  encounterOpenAction,
  clickAction,
  typeAction,
  scrollAction,
  backAction,
];
