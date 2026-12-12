const FAILED_KEY = "care_filly_webgl_failed";
const FAILED_EVENT = "care-filly-webgl-failed";

/** False when WebGL is missing, or the 3D mascot already failed this session. */
export function isWebglUsable(): boolean {
  try {
    if (sessionStorage.getItem(FAILED_KEY) === "1") return false;
  } catch {
    // storage unavailable: fall through to the live check
  }
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Called when creating the 3D scene throws; remembered for this session. */
export function reportWebglFailure(): void {
  try {
    sessionStorage.setItem(FAILED_KEY, "1");
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new Event(FAILED_EVENT));
}

export function onWebglFailure(listener: () => void): () => void {
  window.addEventListener(FAILED_EVENT, listener);
  return () => window.removeEventListener(FAILED_EVENT, listener);
}
