import { useSyncExternalStore } from "react";

import type { ScribeActionDescriptor, ScribeInvoke } from "@/lib/types/filly";

/**
 * The open form's Scribe props, handed from the page-scoped `Scribe` slot to
 * the app-wide `GlobalMount` slot. Both slots load from this one remote, so a
 * module-level store is shared between them.
 */
export interface ScribeBridgeState {
  actions: ScribeActionDescriptor[];
  invoke: ScribeInvoke;
  /** Changes on every mount of the form page. */
  instance: number;
  /** Patient / encounter / location the form belongs to. */
  subject: string;
  /** Path and query of the form page. */
  url: string;
}

let current: ScribeBridgeState | null = null;
let nextInstance = 0;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function createScribeBridgeInstance(): number {
  return ++nextInstance;
}

export function publishScribeBridge(state: ScribeBridgeState) {
  current = state;
  notify();
}

/** Clears the bridge only if `instance` still owns it. */
export function clearScribeBridge(instance: number) {
  if (current?.instance !== instance) return;
  current = null;
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useScribeBridge(): ScribeBridgeState | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

/** Identifies the record a form page is for, from the URL. */
export function resolveSubjectFromPath(): string {
  const segments = window.location.pathname.split("/");
  const parts: string[] = [];
  for (const key of ["patient", "encounter", "locations"]) {
    const index = segments.indexOf(key);
    const id = index === -1 ? undefined : segments[index + 1];
    if (id) parts.push(`${key}:${id}`);
  }
  return parts.join("|");
}
