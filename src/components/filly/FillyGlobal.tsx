import { useState } from "react";

import { useScribeBridge } from "@/lib/scribe-bridge";

import { FillyController } from "@/components/filly/FillyController";

/**
 * Mounted once by the host on every page, so a recording survives leaving the
 * form. It only renders while a form is open or a session is in progress, which
 * also keeps it off the sign-in and patient portal pages.
 */
export default function FillyGlobal() {
  const bridge = useScribeBridge();
  const [sessionActive, setSessionActive] = useState(false);

  if (!bridge && !sessionActive) return null;

  return (
    <FillyController
      actions={bridge?.actions}
      invoke={bridge?.invoke}
      instance={bridge?.instance}
      subject={bridge?.subject}
      url={bridge?.url}
      onActiveChange={setSessionActive}
    />
  );
}
