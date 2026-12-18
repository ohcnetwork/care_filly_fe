import { MedispeakApiError, planAgentStep } from "@/lib/medispeak-api";

import { agentActions } from "./actions";
import { FILLY_INSTRUCTIONS } from "./instructions";
import { describeScreen } from "./screen";
import { getAgentSession, resetAgentSession } from "./session";
import type { AgentContext, AgentResult } from "./types";

const MAX_ROUNDS = 8;
/** Lets the page react to a click before it is looked at again. */
export const SETTLE_MS = 700;
/** Typing and scrolling rarely change the page, so they need less time. */
const QUICK_SETTLE_MS = 250;
const QUICK_STEPS = new Set(["type", "scroll", "say"]);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface PlannedStep {
  command: string;
  target?: number | null;
  text?: string | null;
}

/** Only in-app paths: a plan can never send the user to another site. */
const isInAppPath = (path: string) => /^\/(?!\/)/.test(path);

/** The same step twice in a row means the model is going round in circles. */
function isStuck(
  history: { command: string; name?: string; text?: string; result: string }[],
) {
  const [last, before] = history.slice(-2).reverse();
  return (
    !!before &&
    (last.command === "click" || last.command === "type") &&
    last.command === before.command &&
    last.name === before.name &&
    last.text === before.text &&
    last.result === before.result
  );
}

export async function runStep(
  step: PlannedStep,
  context: AgentContext,
): Promise<AgentResult> {
  const run = (action: string, input: Record<string, string>) =>
    agentActions
      .find((candidate) => candidate.id === action)!
      .run(input, context);
  const id = step.target ? String(step.target) : "";

  switch (step.command) {
    case "click":
      return run("ui.click", { id });
    case "type":
      return run("ui.type", { id, text: step.text ?? "" });
    case "scroll":
      return run("ui.scroll", {
        direction: step.text === "up" ? "up" : "down",
      });
    case "back":
      return run("ui.back", {});
    case "open": {
      const path = step.text ?? "";
      if (!isInAppPath(path)) {
        return { ok: false, message: { key: "agent_unknown" } };
      }
      await context.navigate(path);
      return { ok: true, message: { key: "agent_opening_page" } };
    }
    case "wait":
      await sleep(SETTLE_MS);
      return { ok: true, message: { key: "agent_scrolled" } };
    default:
      return { ok: true, message: { key: "agent_scrolled" } };
  }
}

/**
 * Looks at the screen, asks the model for the next steps, does them, and looks
 * again, until the model says it is done.
 */
export async function runModelAgent(
  utterance: string,
  context: AgentContext,
  language: string,
): Promise<AgentResult> {
  let handle = await getAgentSession(language);
  if (!handle) return { ok: false, message: { key: "agent_needs_facility" } };

  const history: {
    command: string;
    target?: number;
    name?: string;
    text?: string;
    result: string;
  }[] = [];
  let said = "";

  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (context.cancelled()) {
      return { ok: false, message: { key: "agent_cancelled" } };
    }
    const request = {
      utterance,
      instructions: FILLY_INSTRUCTIONS,
      screen: describeScreen(),
      history,
    };
    let plan;
    try {
      plan = await planAgentStep(handle, request);
    } catch (err) {
      const expired =
        err instanceof MedispeakApiError &&
        (err.status === 404 || err.status === 410);
      if (!expired) throw err;
      resetAgentSession();
      handle = (await getAgentSession(language)) ?? handle;
      plan = await planAgentStep(handle, request);
    }
    if (plan.say) said = plan.say;

    for (const step of plan.steps) {
      const result = await runStep(step, context);
      const name = result.message.params?.name;
      history.push({
        command: step.command,
        ...(step.target ? { target: step.target } : {}),
        ...(typeof name === "string" ? { name } : {}),
        ...(step.text ? { text: step.text } : {}),
        result: result.ok ? "ok" : result.message.key,
      });
      if (!result.ok) break;
    }

    if (isStuck(history)) {
      return { ok: false, message: { key: "agent_gave_up" } };
    }

    if (plan.done || !plan.steps.length) {
      return said
        ? { ok: true, message: { key: "agent_say", params: { text: said } } }
        : { ok: true, message: { key: "agent_done" } };
    }
    await sleep(
      plan.steps.every((step) => QUICK_STEPS.has(step.command))
        ? QUICK_SETTLE_MS
        : SETTLE_MS,
    );
  }
  return { ok: false, message: { key: "agent_gave_up" } };
}
