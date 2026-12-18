import { agentActions } from "./actions";
import { runModelAgent } from "./model-agent";
import type {
  AgentContext,
  AgentMessage,
  AgentPlan,
  AgentPlanner,
  AgentResult,
} from "./types";

const PAGE =
  /^(?:open|go to|show|view)\s+(?:the\s+)?(?:all\s+)?(patients?|encounters?|home)(?:\s+(?:page|list))?$/i;
const OPEN_ENCOUNTER_OF =
  /^(?:open|go to|show|view)\s+(?:the\s+)?(?:encounter|visit|consultation)s?\s+(?:for|of)\s+(.+)$/i;
const OPEN_PATIENTS_ENCOUNTER =
  /^(?:open|go to|show|view)\s+(.+?)(?:'s|\u2019s)\s+(?:encounter|visit|consultation)$/i;
const FIND_PATIENT =
  /^(?:find|search(?:\s+for)?|look up)\s+(?:the\s+)?patient\s+(.+)$/i;
const SCROLL = /^scroll\s+(up|down)(?:\s+a\s+(?:bit|little))?$/i;
const BACK = /^(?:go\s+)?back$/i;
const GOODBYE =
  /^(?:(?:ok(?:ay)?|alright|thanks?(?: you)?)[,.]?\s+)?(?:good\s?bye|bye(?:[- ]bye)?|see you(?: later)?|that'?s all|that is all|stop listening|i'?m done|we'?re done)$/i;
const TYPE_INTO =
  /^(?:type|enter|write)\s+(.+?)\s+(?:in|into)\s+(?:the\s+)?(.+?)(?:\s+(?:field|box|input))?$/i;
const CLICK =
  /^(?:click|press|tap|hit|select|choose|open)\s+(?:on\s+)?(?:the\s+)?(.+?)(?:\s+(?:button|link|tab|menu))?$/i;

/** Matches a few fixed phrasings. A model-backed planner replaces this. */
export const rulePlanner: AgentPlanner = async (text) => {
  const input = text.trim().replace(/[.!?]+$/, "");

  const page = PAGE.exec(input);
  if (page) {
    const name = page[1].toLowerCase();
    return {
      steps: [
        {
          action: "navigate",
          input: {
            page: name.endsWith("s") || name === "home" ? name : `${name}s`,
          },
        },
      ],
    };
  }
  const encounter =
    OPEN_ENCOUNTER_OF.exec(input) ?? OPEN_PATIENTS_ENCOUNTER.exec(input);
  if (encounter) {
    return {
      steps: [
        { action: "encounter.open", input: { name: encounter[1].trim() } },
      ],
    };
  }
  const find = FIND_PATIENT.exec(input);
  if (find) {
    return {
      steps: [{ action: "patient.search", input: { name: find[1].trim() } }],
    };
  }
  const scroll = SCROLL.exec(input);
  if (scroll) {
    return {
      steps: [
        { action: "ui.scroll", input: { direction: scroll[1].toLowerCase() } },
      ],
    };
  }
  if (BACK.test(input)) return { steps: [{ action: "ui.back", input: {} }] };
  if (GOODBYE.test(input)) {
    return { steps: [{ action: "agent.end", input: {} }] };
  }
  const type = TYPE_INTO.exec(input);
  if (type) {
    return {
      steps: [
        {
          action: "ui.type",
          input: { text: type[1].trim(), target: type[2].trim() },
        },
      ],
    };
  }
  const click = CLICK.exec(input);
  if (click) {
    return {
      steps: [{ action: "ui.click", input: { target: click[1].trim() } }],
    };
  }
  return { reply: { key: "agent_unknown" } };
};

export async function runAgent(
  text: string,
  context: AgentContext,
  language: string,
  planner: AgentPlanner = rulePlanner,
): Promise<AgentResult> {
  const plan: AgentPlan = await planner(text, agentActions);
  if ("reply" in plan) return askModel(text, context, language, plan.reply);

  let result: AgentResult = { ok: false, message: { key: "agent_unknown" } };
  for (const step of plan.steps) {
    if (context.cancelled()) {
      return { ok: false, message: { key: "agent_cancelled" } };
    }
    const action = agentActions.find(
      (candidate) => candidate.id === step.action,
    );
    if (!action) return { ok: false, message: { key: "agent_unknown" } };
    result = await action.run(step.input, context);
    if (!result.ok) break;
  }
  // A name that is not on screen may still be something the model can work out.
  if (!result.ok && RETRY_WITH_MODEL.has(result.message.key)) {
    return askModel(text, context, language, result.message);
  }
  return result;
}

const RETRY_WITH_MODEL = new Set(["agent_no_element", "agent_ambiguous"]);

async function askModel(
  text: string,
  context: AgentContext,
  language: string,
  fallback: AgentMessage,
): Promise<AgentResult> {
  try {
    return await runModelAgent(text, context, language);
  } catch {
    return {
      ok: false,
      message:
        fallback.key === "agent_unknown"
          ? { key: "agent_planner_unavailable" }
          : fallback,
    };
  }
}
