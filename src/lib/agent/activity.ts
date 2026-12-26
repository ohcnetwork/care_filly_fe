let lastActionAt = 0;

/** Filly clicked or navigated just now. */
export const markAgentAction = () => {
  lastActionAt = Date.now();
};

export const agentActedWithin = (ms: number) => Date.now() - lastActionAt < ms;
