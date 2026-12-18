import { agentActions } from "../actions";
import { SETTLE_MS, runStep } from "../model-agent";
import { describeScreen } from "../screen";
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
        description: "Scroll the page.",
        parameters: {
          type: "OBJECT",
          properties: {
            direction: { type: "STRING", enum: ["up", "down"] },
          },
          required: ["direction"],
        },
      },
      { name: "back", description: "Go back to the previous page." },
      {
        name: "end_conversation",
        description:
          "Call when the clinician says goodbye or that they are done. Say a brief goodbye after calling it; the conversation then ends.",
      },
      {
        name: "open",
        description:
          "Go to a page of the application by its path, such as /facility/<id>/patients or a path from find_patient.",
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

/** The page the model last saw. Element numbers mean nothing on another one. */
let seenPath = "";

function lookAtScreen() {
  const screen = describeScreen();
  seenPath = screen.url;
  return screen;
}

function summarize(result: AgentResult) {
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
  if (name === "look") return { screen: lookAtScreen() };

  const id = Number(args.id);
  if (
    (name === "click" || name === "type") &&
    window.location.pathname !== seenPath
  ) {
    return {
      ok: false,
      result: "page_changed",
      hint: "The page is not the one you last saw. Call look first.",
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
        { command: "scroll", text: args.direction === "up" ? "up" : "down" },
        context,
      );
      break;
    case "back":
      result = await runStep({ command: "back" }, context);
      break;
    case "open":
      result = await runStep(
        { command: "open", text: String(args.path ?? "") },
        context,
      );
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
  const output = { ...summarize(result), screen: lookAtScreen() };
  console.debug("[Filly live]", name, args, output.result);
  return output;
}
