import { agentActions } from "../actions";
import { SETTLE_MS, runStep } from "../model-agent";
import { allowPath } from "../routes";
import {
  describeScreen,
  elementById,
  isLoading,
  observeScreen,
  pressElement,
  readPageText,
} from "../screen";
import type { AgentContext, AgentResult } from "../types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ID = {
  type: "INTEGER",
  description: "The number of the element on the latest screen.",
};

/** What the live model may do. The same actions the planner has, as tools. */
export const LIVE_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "look",
        description:
          "See the page now: its title and its numbered buttons, links and fields.",
      },
      {
        name: "click",
        description: "Click a button, link or tab.",
        parameters: {
          type: "OBJECT",
          properties: { id: ID },
          required: ["id"],
        },
      },
      {
        name: "type",
        description: "Type text into a field, replacing what is in it.",
        parameters: {
          type: "OBJECT",
          properties: {
            id: ID,
            text: { type: "STRING", description: "The text to type." },
          },
          required: ["id", "text"],
        },
      },
      {
        name: "scroll",
        description:
          "Scroll the page, or a list or column inside it. For a list such as a column of cards, give the number of an element in it; without one the middle of the page scrolls.",
        parameters: {
          type: "OBJECT",
          properties: {
            direction: { type: "STRING", enum: ["up", "down"] },
            id: {
              type: "INTEGER",
              description: "An element inside the list to scroll.",
            },
          },
          required: ["direction"],
        },
      },
      { name: "back", description: "Go back to the previous page." },
      {
        name: "close",
        description:
          "Close the open popover, menu, sheet or dialog. It presses Cancel or Close if there is one, else Esc, else clicks outside, so use it instead of hunting for a way out.",
      },
      {
        name: "move_filly",
        description:
          "Move yourself, Filly, to another place on the screen when asked, such as to the left or to the top.",
        parameters: {
          type: "OBJECT",
          properties: {
            horizontal: { type: "STRING", enum: ["left", "center", "right"] },
            vertical: { type: "STRING", enum: ["top", "middle", "bottom"] },
          },
        },
      },
      {
        name: "point_out",
        description:
          "Show the clinician something without clicking: points at a control and types a short note beside it. Use it to explain where something is, to suggest an idea, or to answer a question about the page. Say nothing more after it.",
        parameters: {
          type: "OBJECT",
          properties: {
            text: { type: "STRING", description: "The note, a few words." },
            id: {
              type: "INTEGER",
              description:
                "The control the note is about, if any. Leave out for a general note.",
            },
          },
          required: ["text"],
        },
      },
      {
        name: "open",
        description:
          "Go to a page of the application by its path. Only a path that find_page, find_patient or open_encounter returned, or that a link on the page leads to, can be opened; any other is refused.",
        parameters: {
          type: "OBJECT",
          properties: { path: { type: "STRING" } },
          required: ["path"],
        },
      },
      {
        name: "find_patient",
        description:
          "Look up patients by name. Nothing opens: the matches come back with a path, and you open one with open only if the clinician asked to go to that patient. To search or filter a list on the current page, type into the page's own search field instead.",
        parameters: {
          type: "OBJECT",
          properties: { name: { type: "STRING" } },
          required: ["name"],
        },
      },
      {
        name: "read_page",
        description:
          "Read the text of the page, or of the block around an element, to summarize or brief the clinician on it. Call it only when the clinician has asked for a summary, a brief or details that the numbered controls do not show; never on your own, and never to describe a page you just opened.",
        parameters: {
          type: "OBJECT",
          properties: {
            id: {
              type: "INTEGER",
              description:
                "An element inside the block to read; leave out to read the whole page.",
            },
          },
        },
      },
      {
        name: "read_tabs",
        description:
          "Open every tab of the page in turn, read each, and return all their text, then put the first tab back. Call it once, instead of opening the tabs yourself, only when the clinician asks you to look through all the tabs or the whole history; never for an ordinary brief.",
      },
      {
        name: "find_page",
        description:
          "Find the address of a page of the application by what it is called, such as appointments, queues or patients. Returns paths to open. Never guess a page address: click its link in the navigation if you can see it, else find it here.",
        parameters: {
          type: "OBJECT",
          properties: { query: { type: "STRING" } },
          required: ["query"],
        },
      },
      {
        name: "open_encounter",
        description:
          "Open the active encounter of a patient, found by name. Several matches come back for the clinician to choose.",
        parameters: {
          type: "OBJECT",
          properties: { name: { type: "STRING" } },
          required: ["name"],
        },
      },
    ],
  },
];

/** The page's own change shows what these did, so they need no words. */
const SILENT_TOOLS = new Set([
  "click",
  "type",
  "scroll",
  "back",
  "close",
  "open",
  "open_encounter",
  "move_filly",
]);

/** The text of the tab that is showing: its panel when it has one, else the page. */
function visibleTabText(): string {
  const panel = Array.from(
    document.querySelectorAll<HTMLElement>('[role="tabpanel"]'),
  ).find((element) => element.getClientRects().length > 0);
  return (panel ? panel.innerText.trim() : readPageText()).slice(0, 3000);
}

/** Opens every tab in turn, reads each, and puts the first-open tab back. */
async function readTabs(context: AgentContext) {
  const tabsNow = () => observeScreen().filter((entry) => entry.role === "tab");
  const names = tabsNow().map((entry) => entry.name);
  if (names.length < 2) return { ok: false, result: "no_tabs" };
  const original = tabsNow().find(
    (entry) => entry.element.getAttribute("aria-selected") === "true",
  )?.name;

  const tabs: { tab: string; text: string }[] = [];
  for (const name of names.slice(0, 12)) {
    const tab = tabsNow().find((entry) => entry.name === name);
    if (!tab) continue;
    await context.point(tab.element);
    pressElement(tab.element);
    await sleep(SETTLE_MS);
    await untilLoaded();
    tabs.push({ tab: name, text: visibleTabText() });
  }
  const back = tabsNow().find((entry) => entry.name === original);
  if (back) pressElement(back.element);
  return { ok: true, result: "tabs", tabs };
}

/** The page the model last saw. Element numbers mean nothing on another one. */
let seenPath = "";

/** Waits, up to a few seconds, for spinners and skeletons to go. */
async function untilLoaded() {
  for (let waited = 0; isLoading() && waited < 3000; waited += 250) {
    await sleep(250);
  }
}

function lookAtScreen() {
  const screen = describeScreen();
  seenPath = screen.url;
  return screen;
}

function summarize(result: AgentResult) {
  if (result.ok)
    for (const option of result.options ?? []) allowPath(option.href);
  return {
    ok: result.ok,
    result: result.message.key.replace(/^agent_/, ""),
    ...result.message.params,
    ...(result.ok && result.options
      ? {
          choices: result.options.map(
            ({ label, description, href }, index) => ({
              n: index + 1,
              label,
              description,
              path: href,
            }),
          ),
        }
      : {}),
  };
}

/** Runs one tool call. A tool that acts answers with the page as it is after. */
export async function runLiveTool(
  name: string,
  args: Record<string, unknown>,
  context: AgentContext,
): Promise<Record<string, unknown>> {
  if (name === "look") {
    await untilLoaded();
    return { screen: lookAtScreen() };
  }

  const id = Number(args.id);
  const usesElement =
    name === "click" ||
    name === "type" ||
    ((name === "point_out" || name === "scroll" || name === "read_page") && id);
  if (usesElement && window.location.pathname !== seenPath) {
    await untilLoaded();
    return {
      ok: false,
      result: "page_changed",
      hint: "The clinician changed the page themselves, so those numbers are out of date. This is the page now: use its numbers and try again.",
      screen: lookAtScreen(),
    };
  }

  let result: AgentResult;
  switch (name) {
    case "click":
      result = await runStep({ command: "click", target: id }, context);
      break;
    case "type":
      result = await runStep(
        { command: "type", target: id, text: String(args.text ?? "") },
        context,
      );
      break;
    case "scroll":
      result = await runStep(
        {
          command: "scroll",
          target: id || null,
          text: args.direction === "up" ? "up" : "down",
        },
        context,
      );
      break;
    case "back":
      result = await runStep({ command: "back" }, context);
      break;
    case "close":
      result = await runStep({ command: "close" }, context);
      break;
    case "move_filly":
      result = await runStep(
        {
          command: "move",
          text: `${String(args.vertical ?? "")} ${String(args.horizontal ?? "")}`,
        },
        context,
      );
      break;
    case "point_out": {
      const text = String(args.text ?? "").trim();
      if (!text) return { ok: false, result: "no_text" };
      const entry = id ? elementById(id) : null;
      if (id && !entry) return { ok: false, result: "no_element" };
      await context.annotate(entry?.element ?? null, text);
      return { ok: true, result: "shown" };
    }
    case "read_tabs":
      await untilLoaded();
      return { ...(await readTabs(context)), screen: lookAtScreen() };
    case "read_page":
      await untilLoaded();
      return {
        ok: true,
        result: "page_text",
        page: window.location.pathname,
        text: readPageText(id || undefined),
      };
    case "find_page":
      return {
        ok: true,
        result: "pages",
        pages: await context.findPages(String(args.query ?? "")),
      };
    case "open":
      result = await runStep(
        { command: "open", text: String(args.path ?? "") },
        context,
      );
      if (!result.ok && result.message.key === "agent_unknown_page") {
        return {
          ok: false,
          result: "unknown_page",
          hint: "That is not a page you may open. Click its link in the navigation, or call find_page and open a path it returns.",
          pages: await context.findPages(String(args.path ?? "")),
        };
      }
      break;
    case "find_patient":
    case "open_encounter": {
      const action = agentActions.find(
        (candidate) =>
          candidate.id ===
          (name === "find_patient" ? "patient.search" : "encounter.open"),
      );
      const patientName = String(args.name ?? "");
      if (name === "open_encounter") {
        result = await action!.run({ name: patientName }, context);
        break;
      }
      // A lookup only: the action's own navigation to a single match is held back.
      const opened: string[] = [];
      result = await action!.run(
        { name: patientName },
        { ...context, navigate: (href) => void opened.push(href) },
      );
      if (result.ok && opened.length) {
        result = {
          ok: true,
          message: { key: "agent_found_one", params: { name: patientName } },
          options: [{ label: patientName, href: opened[0] }],
        };
      }
      break;
    }
    default:
      return { ok: false, result: "unknown_tool" };
  }

  await sleep(SETTLE_MS);
  await untilLoaded();
  const output: Record<string, unknown> = {
    ...summarize(result),
    screen: lookAtScreen(),
  };
  // The model narrates what it did unless the tool result tells it not to.
  if (result.ok && SILENT_TOOLS.has(name) && !result.options?.length) {
    output.note =
      "Done, and the clinician can see it. Do not say anything about it.";
  }
  console.debug("[Filly live]", name, args, output.result);
  return output;
}
