import { useEffect, useRef } from "react";

import {
  clearScribeBridge,
  createScribeBridgeInstance,
  publishScribeBridge,
  resolveSubjectFromPath,
} from "@/lib/scribe-bridge";
import type { ScribeActionDescriptor, ScribeInvoke } from "@/lib/types/filly";

interface FillyScribeBridgeProps {
  actions?: ScribeActionDescriptor[];
  invoke?: ScribeInvoke;
}

/** Renders nothing: passes the open form to the app-wide Filly widget. */
export default function FillyScribeBridge({
  actions,
  invoke,
}: FillyScribeBridgeProps) {
  const instanceRef = useRef(0);
  if (!instanceRef.current) instanceRef.current = createScribeBridgeInstance();

  useEffect(() => {
    if (!actions || !invoke) return;
    publishScribeBridge({
      actions,
      invoke,
      instance: instanceRef.current,
      subject: resolveSubjectFromPath(),
      url: window.location.pathname + window.location.search,
    });
  }, [actions, invoke]);

  useEffect(() => {
    const instance = instanceRef.current;
    return () => clearScribeBridge(instance);
  }, []);

  return null;
}
