import { ensureFacilityId } from "@/lib/facility";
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
    const facilityId = await ensureFacilityId();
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
    const facilityId = await ensureFacilityId();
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
    const facilityId = await ensureFacilityId();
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
  description: "Scroll the page, or the list an element sits in, up or down.",
  run: async ({ direction, id }): Promise<AgentResult> => {
    const box = id
      ? elementById(Number(id))?.element.getBoundingClientRect()
      : null;
    const area = box
      ? scrollAreaAt(box.left + box.width / 2, box.top + box.height / 2)
      : scrollAreaAt(window.innerWidth / 2, window.innerHeight / 2);
    const step = (direction === "up" ? -1 : 1) * area.clientHeight * 0.8;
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

const LAYERS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';
const CLOSE_NAME = /^(cancel|close|dismiss|no|not now)$/i;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isShown = (element: HTMLElement) =>
  element.isConnected && element.getClientRects().length > 0;

/** Closes the top popover, menu, sheet or dialog the way a person would:
 *  its Cancel or Close button, else Esc, else a click outside. */
const closeAction: AgentAction = {
  id: "ui.close",
  description: "Close the open popover, menu, sheet or dialog.",
  run: async (): Promise<AgentResult> => {
    const layer = Array.from(document.querySelectorAll<HTMLElement>(LAYERS))
      .filter(isShown)
      .at(-1);
    if (!layer) {
      return { ok: true, message: { key: "agent_nothing_to_close" } };
    }
    const closed = async () => {
      await wait(300);
      return !isShown(layer);
    };

    const button = observeScreen().find(
      (entry) => layer.contains(entry.element) && CLOSE_NAME.test(entry.name),
    );
    if (button) {
      pressElement(button.element);
      if (await closed()) return { ok: true, message: { key: "agent_done" } };
    }

    const focused = document.activeElement as HTMLElement | null;
    for (const type of ["keydown", "keyup"]) {
      (focused ?? document.body).dispatchEvent(
        new KeyboardEvent(type, {
          key: "Escape",
          code: "Escape",
          keyCode: 27,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    if (await closed()) return { ok: true, message: { key: "agent_done" } };

    const overlay = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-slot$="overlay"], [data-radix-dialog-overlay]',
      ),
    ).find(isShown);
    const outside =
      overlay ?? (document.elementFromPoint(4, 4) as HTMLElement | null);
    if (outside && !layer.contains(outside)) pressElement(outside);
    if (await closed()) return { ok: true, message: { key: "agent_done" } };

    return { ok: false, message: { key: "agent_failed" } };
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
  closeAction,
];
