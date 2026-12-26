import { useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { agentActedWithin } from "@/lib/agent/activity";
import { useScribeBridge } from "@/lib/scribe-bridge";

import FillyAgent from "@/components/filly/FillyAgent";
import { FillyController } from "@/components/filly/FillyController";

/**
 * Mounted once by the host on every page, so a recording survives leaving the
 * form and commands work from anywhere. The recorder only renders while a form
 * is open or a session is in progress; the command bar needs a signed-in staff
 * user, which keeps both off the sign-in and patient portal pages.
 */
export default function FillyGlobal() {
  const bridge = useScribeBridge();
  const [sessionActive, setSessionActive] = useState(false);
  // The host gives no sign-in signal, so check again after each navigation.
  const pathname = useLocation({ select: (location) => location.pathname });
  // An expired session keeps its token until the clinician signs in again.
  const signedIn =
    !!localStorage.getItem("care_access_token") &&
    !pathname.startsWith("/session-expired");
  const recorderVisible = !!bridge || sessionActive;

  // A form opened by Filly's own clicks starts the recorder, so the clinician can go on talking.
  const formOpen = !!bridge;
  const [autoStart, setAutoStart] = useState(0);
  useEffect(() => {
    if (formOpen && agentActedWithin(15_000))
      setAutoStart((count) => count + 1);
  }, [formOpen]);

  return (
    <>
      {recorderVisible && (
        <FillyController
          actions={bridge?.actions}
          invoke={bridge?.invoke}
          instance={bridge?.instance}
          subject={bridge?.subject}
          url={bridge?.url}
          onActiveChange={setSessionActive}
          autoStart={autoStart}
        />
      )}
      {signedIn && (
        <div className="care-filly-fe-container">
          <FillyAgent
            recorderVisible={recorderVisible}
            recorderBusy={sessionActive}
          />
        </div>
      )}
    </>
  );
}
