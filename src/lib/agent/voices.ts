/** Voices the live models can speak with; the relay accepts only these. */
export const GPT_VOICES = [
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
  "marin",
  "cedar",
] as const;

export const GEMINI_VOICES = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
] as const;

export const capitalize = (name: string) =>
  name.charAt(0).toUpperCase() + name.slice(1);
