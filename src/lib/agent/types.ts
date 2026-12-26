/** A message the UI translates: `key` is an i18n key, `params` its values. */
export interface AgentMessage {
  key: string;
  params?: Record<string, string | number>;
}

export interface AgentOption {
  label: string;
  description?: string;
  href: string;
}

export type AgentResult =
  | { ok: true; message: AgentMessage; options?: AgentOption[] }
  | { ok: false; message: AgentMessage };

export interface AgentContext {
  navigate: (href: string) => Promise<void> | void;
  /** Flies Filly to an element, ready to act on it. */
  point: (element: HTMLElement) => Promise<void>;
  /** Counts down before something that can't be undone; false if stopped. */
  confirm: (name: string) => Promise<boolean>;
  back: () => void;
  /** Stops listening, after a goodbye. */
  end: () => void;
  /** Points at an element, if given, and types a note beside it. */
  annotate: (element: HTMLElement | null, text: string) => Promise<void>;
  /** Moves Filly to a side of the screen. */
  moveSelf: (place: {
    horizontal?: "left" | "center" | "right";
    vertical?: "top" | "middle" | "bottom";
  }) => void;
  /** The user stopped everything. */
  cancelled: () => boolean;
  /** The path to open for one a model gave: it, a repaired one, or null. */
  resolvePage: (path: string) => string | null;
  /** Pages of the application matching some words. */
  findPages: (query: string) => Promise<{ path: string; needs?: string[] }[]>;
}

export interface AgentAction {
  id: string;
  /** What the action does, for a planner that picks actions from a list. */
  description: string;
  run: (
    input: Record<string, string>,
    context: AgentContext,
  ) => Promise<AgentResult>;
}

export type AgentPlan =
  | { steps: { action: string; input: Record<string, string> }[] }
  | { reply: AgentMessage };

/** Turns what the user said into actions. Swap in a model-backed one later. */
export type AgentPlanner = (
  text: string,
  actions: AgentAction[],
) => Promise<AgentPlan>;
