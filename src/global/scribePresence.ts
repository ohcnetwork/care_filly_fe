/**
 * Whether the scribe Filly (the questionnaire fill page's FillyController) is
 * on screen. The global Filly lives outside React, so the two share this
 * module-level count.
 */
let shownCount = 0;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Call while the scribe Filly is visible; the returned function undoes it. */
export function markScribeShown(): () => void {
  shownCount += 1;
  notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    shownCount -= 1;
    notify();
  };
}

export function isScribeShown(): boolean {
  return shownCount > 0;
}

export function subscribeScribeShown(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
