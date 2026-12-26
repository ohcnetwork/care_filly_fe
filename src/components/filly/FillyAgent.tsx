import { useLocation, useRouter } from "@tanstack/react-router";
import { Keyboard, Mic, MicOff, Square, TriangleAlert, X } from "lucide-react";
import {
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { markAgentAction } from "@/lib/agent/activity";
import { runAgent } from "@/lib/agent/planner";
import { findVisibleLink } from "@/lib/agent/pointer";
import { findPages, resolvePage } from "@/lib/agent/routes";
import { getAgentSession } from "@/lib/agent/session";
import type { AgentContext, AgentResult } from "@/lib/agent/types";
import { ensureFacilityId } from "@/lib/facility";
import type { FillyStatus } from "@/lib/types/filly";
import { cn } from "@/lib/utils";

import { FillyAvatar } from "@/components/filly/FillyAvatar";
import { FillyContextMenu } from "@/components/filly/FillyContextMenu";
import { SummaryCard } from "@/components/filly/SummaryCard";

import { useDraggableFab } from "@/hooks/useDraggableFab";
import { useFillyLanguage } from "@/hooks/useFillyLanguage";
import { useFillyPreference } from "@/hooks/useFillyPreference";
import { useLiveAgent } from "@/hooks/useLiveAgent";
import { useMicrophoneDevices } from "@/hooks/useMicrophoneDevices";
import { useTranslation } from "@/hooks/useTranslation";
import { useVoiceCommands } from "@/hooks/useVoiceCommands";

const SIZE = 75;
/** Opening a patient from a practitioner's queue starts the brief. */
const QUEUE_PAGE = /\/queues\//;
const ENCOUNTER_PAGE = /\/patient\/[^/]+\/encounter\/[^/]+\/updates\/?$/;
const BRIEF_REQUEST =
  "The clinician just opened this patient's encounter from the queue. Give the brief now, from the Overview tab.";
const BRIEF_DELAY_MS = 300;
/** Dev aid: `localStorage.setItem("filly-debug", "1")` shows what Filly heard. */
const showsHeard = () => localStorage.getItem("filly-debug") === "1";
const FLIGHT_MS = 500;
/** Moving the arrow from one control to the next. */
const HOP_MS = 220;
const CONFIRM_MS = 3000;
/** Confirmations of what the clinician just watched happen: not worth a reply. */
const QUIET_RESULTS = new Set([
  "agent_done",
  "agent_scrolled",
  "agent_clicked",
  "agent_typed",
  "agent_went_back",
  "agent_opening_page",
  "agent_opening_patient",
  "agent_opening_patients",
  "agent_opening_encounter",
  "agent_opening_encounters",
  "agent_opening_home",
]);
/** Moving the mouse this far while Filly waits to click takes control back. */
const TAKE_OVER_PX = 24;

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
};
const SPOKEN_NUMBER =
  /^(?:the\s+)?(\d|one|two|three|four|five|first|second|third|fourth|fifth)(?:\s+one)?[.!]?$/i;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const boxOf = (element: Element): Box => {
  const { top, left, width, height } = element.getBoundingClientRect();
  return { top, left, width, height };
};

const center = (box: Box) => ({
  x: box.left + box.width / 2,
  y: box.top + box.height / 2,
});

/** Splits text at **key terms**, which the model wraps to be highlighted. */
function pieces(text: string) {
  return text
    .split(/\*\*(.+?)\*\*/gs)
    .map((part, index) => ({ text: part, strong: index % 2 === 1 }))
    .filter((piece) => piece.text);
}

/** The first `count` characters of the pieces, key terms highlighted. */
function Highlighted({
  parts,
  count,
}: {
  parts: ReturnType<typeof pieces>;
  count: number;
}) {
  let left = count;
  return (
    <>
      {parts.map((part, index) => {
        if (left <= 0) return null;
        const shown = part.text.slice(0, left);
        left -= part.text.length;
        return part.strong ? (
          <strong
            key={index}
            className="rounded-sm bg-emerald-200/60 px-1 font-semibold text-emerald-950 not-italic box-decoration-clone"
          >
            {shown}
          </strong>
        ) : (
          <span key={index}>{shown}</span>
        );
      })}
    </>
  );
}

/** Types the text out letter by letter. Screen readers get it whole, and the
 *  full text reserves the space so the bubble does not grow as it types. */
function TypedText({ text }: { text: string }) {
  const parts = useMemo(() => pieces(text), [text]);
  const length = parts.reduce((sum, part) => sum + part.text.length, 0);
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [count, setCount] = useState(reducedMotion ? length : 0);

  useEffect(() => {
    setCount(reducedMotion ? length : 0);
  }, [text, length, reducedMotion]);

  useEffect(() => {
    if (count >= length) return;
    const delay = Math.min(30, Math.max(12, 1800 / length));
    const timer = setTimeout(() => setCount(count + 1), delay);
    return () => clearTimeout(timer);
  }, [count, length]);

  return (
    <span className="relative block whitespace-pre-line">
      <span className="sr-only">{parts.map((part) => part.text).join("")}</span>
      <span className="invisible" aria-hidden>
        <Highlighted parts={parts} count={length} />
      </span>
      <span className="absolute inset-0" aria-hidden>
        <Highlighted parts={parts} count={count} />
        {count < length && (
          <span className="ml-px inline-block h-[1em] w-0.5 translate-y-0.5 animate-pulse bg-current" />
        )}
      </span>
    </span>
  );
}

/** Filly's own column is as wide as the avatar, so what is wider than that
 *  centers on it; this slides it back when that would leave the screen. */
function KeepOnScreen({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.transform = "";
    const { left, right } = element.getBoundingClientRect();
    const margin = 12;
    const shift =
      right > window.innerWidth - margin
        ? window.innerWidth - margin - right
        : left < margin
          ? margin - left
          : 0;
    if (shift) element.style.transform = `translateX(${shift}px)`;
  });
  return (
    <div
      ref={ref}
      className="flex w-max flex-col items-center gap-2 empty:hidden"
    >
      {children}
    </div>
  );
}

/** A note typed on the page itself, beside what Filly is talking about. With
 *  nothing to sit beside, it sits above Filly. */
function ScreenNote({
  text,
  element,
  warning,
  className,
  closeLabel,
  onClose,
  onLost,
}: {
  text: string;
  element: HTMLElement | null;
  warning: boolean;
  className: string;
  closeLabel: string;
  onClose: () => void;
  onLost: () => void;
}) {
  const [box, setBox] = useState<Box | null>(null);

  useEffect(() => {
    if (!element?.isConnected) {
      setBox(null);
      onLost();
      return;
    }
    const place = () => {
      if (!element.isConnected) {
        setBox(null);
        onLost();
        return;
      }
      setBox(boxOf(element));
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [element, onLost]);

  const width = 288;
  const style: CSSProperties = box
    ? {
        left: Math.min(
          Math.max(box.left, 12),
          Math.max(12, window.innerWidth - width - 12),
        ),
        ...(box.top + box.height > window.innerHeight * 0.6
          ? { bottom: window.innerHeight - box.top + 10 }
          : { top: box.top + box.height + 10 }),
      }
    : { right: 24, bottom: 120 };

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "filly-pop-in group fixed z-9999 w-72 rounded-2xl px-3.5 py-2.5 text-sm leading-snug font-medium",
        warning ? "text-amber-800" : "text-emerald-900 italic",
        className,
      )}
      style={style}
    >
      <span className="flex items-start gap-2">
        {warning && (
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
        )}
        <TypedText text={text} />
      </span>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="absolute -top-2 -left-2 hidden size-5 items-center justify-center rounded-full bg-gray-900 text-white group-focus-within:flex group-hover:flex"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

function pickedNumber(spoken: string): number | null {
  const match = SPOKEN_NUMBER.exec(spoken.trim());
  if (!match) return null;
  const word = match[1].toLowerCase();
  return NUMBER_WORDS[word] ?? Number(word);
}

/** The word shown by the arrow: what Filly is about to do to `element`. */
function actionLabel(element: HTMLElement) {
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  ) {
    return "typing";
  }
  return element instanceof HTMLAnchorElement ? "opening" : "clicking";
}

/** What Filly said back, so the user's next words can answer it. */
interface Conversation {
  request: string;
  asked: string;
}

interface FillyAgentProps {
  /** The recorder shows its own Filly; the agent works from that one. */
  recorderVisible: boolean;
  /** A recording is in progress, so voice commands stay off. */
  recorderBusy: boolean;
}

/**
 * Voice and typed commands. Filly stays in its corner, where its notes appear,
 * and works the page with a green arrow that lands on what it acts on, with a
 * one-word label. Before a click that changes records, a small loader on the
 * arrow counts down so the user can stop it.
 */
export default function FillyAgent({
  recorderVisible,
  recorderBusy,
}: FillyAgentProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const preference = useFillyPreference();
  const fillyLanguage = useFillyLanguage();
  const fabDrag = useDraggableFab(false);

  const [heard, setHeard] = useState("");
  const [result, setResult] = useState<AgentResult | null>(null);
  const [running, setRunning] = useState(false);
  const [mood, setMood] = useState<"happy" | "failed" | null>(null);
  const [target, setTarget] = useState<Box | null>(null);
  const [arrow, setArrow] = useState<{ x: number; y: number } | null>(null);
  const [flightMs, setFlightMs] = useState(FLIGHT_MS);
  const arrowOutRef = useRef(false);
  const [arrowLabel, setArrowLabel] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [badges, setBadges] = useState<Box[]>([]);
  const [anchor, setAnchor] = useState<{
    right: number;
    bottom: number;
  } | null>(null);
  const [typing, setTyping] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** The controls above Filly show while the pointer is over it, but not
   *  straight after a click on it, until the pointer has left once. */
  const [peek, setPeek] = useState(false);
  const peekBlockedRef = useRef(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  const mic = useMicrophoneDevices(!!menu);
  const [text, setText] = useState("");

  const confirmResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const cancelledRef = useRef(false);
  const lastEscapeRef = useRef(0);
  const avatarRef = useRef<HTMLDivElement>(null);
  const moodTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingInput = useRef<HTMLInputElement>(null);
  const conversationRef = useRef<Conversation | null>(null);
  const [inConversation, setInConversation] = useState(false);
  const targetElementRef = useRef<HTMLElement | null>(null);
  /** The control the current answer is about, when it is about one. */
  const [noteElement, setNoteElement] = useState<HTMLElement | null>(null);
  const loseNote = useCallback(() => setNoteElement(null), []);

  /** The Filly on screen: the recorder's while it shows, else this one. */
  const fillyElement = () =>
    recorderVisible
      ? document.querySelector<HTMLElement>("[data-filly-fab]")
      : avatarRef.current;

  const avatarHome = () => {
    const box = fillyElement()?.getBoundingClientRect();
    if (!box) return null;
    return {
      x: box.left + box.width / 2,
      y: box.top + box.height / 2,
    };
  };

  /** Filly stays put; its arrow flies out from it and lands on `element`. */
  const point = async (element: HTMLElement) => {
    markAgentAction();
    const home = avatarHome();
    if (!home) return;
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    const box = boxOf(element);
    targetElementRef.current = element;
    // A text field already draws its own focus ring; a second one doubles it.
    const hasOwnRing =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement;
    setTarget(hasOwnRing ? null : box);
    setArrowLabel(actionLabel(element));
    const duration = arrowOutRef.current ? HOP_MS : FLIGHT_MS;
    arrowOutRef.current = true;
    setFlightMs(duration);
    setArrow((current) => current ?? home);
    requestAnimationFrame(() => setArrow(center(box)));
    await sleep(duration);
  };

  /** The arrow flies back into Filly, then hides. */
  const goHome = () => {
    setTarget(null);
    setArrowLabel(null);
    arrowOutRef.current = false;
    setFlightMs(FLIGHT_MS);
    const home = avatarHome();
    if (!home) {
      setArrow(null);
      return;
    }
    setArrow((current) => (current ? home : null));
    setTimeout(() => setArrow(null), FLIGHT_MS);
  };

  const go = async (href: string) => {
    markAgentAction();
    const link = findVisibleLink(href);
    if (!link) {
      void router.navigate({ href });
      return;
    }
    await point(link);
    link.click();
  };

  const answerConfirmation = (ok: boolean) => {
    confirmResolveRef.current?.(ok);
    confirmResolveRef.current = null;
    setConfirming(null);
  };

  /** Waits a few seconds on the arrow; clicks unless the user stops it. */
  const confirm = (name: string) =>
    new Promise<boolean>((resolve) => {
      confirmResolveRef.current = resolve;
      setConfirming(name);
    });

  const flash = (next: "happy" | "failed") => {
    if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
    setMood(next);
    moodTimerRef.current = setTimeout(() => setMood(null), 2500);
  };

  const setConversation = (next: Conversation | null) => {
    conversationRef.current = next;
    setInConversation(!!next);
  };

  const agentContext = (): AgentContext => ({
    navigate: go,
    point,
    confirm,
    back: () => router.history.back(),
    end: () => voice.stop(),
    annotate: async (element, text) => {
      if (element) await point(element);
      setNoteElement(element);
      setResult({ ok: true, message: { key: "agent_say", params: { text } } });
    },
    cancelled: () => cancelledRef.current,
    moveSelf: fabDrag.moveTo,
    resolvePage: (path) =>
      resolvePage(router, path, (target) => !!findVisibleLink(target)),
    findPages: async (query) =>
      findPages(router, query, { facilityId: await ensureFacilityId() }),
  });

  const execute = async (command: string) => {
    cancelledRef.current = false;
    setRunning(true);
    setResult(null);
    // The planner keeps no memory, so an answer to Filly goes with what it
    // answers: the original request and Filly's question.
    const previous = conversationRef.current;
    const request = previous
      ? `${previous.request}\nFilly asked: "${previous.asked}"\nThe user answered: ${command}`
      : command;
    try {
      const outcome = await runAgent(
        request,
        agentContext(),
        fillyLanguage.language,
      );
      setResult(
        outcome.ok && QUIET_RESULTS.has(outcome.message.key) ? null : outcome,
      );
      flash(outcome.ok ? "happy" : "failed");
      // Filly said something back, often a question: the next thing the
      // user says or types answers it.
      const asked =
        outcome.ok && outcome.message.key === "agent_say"
          ? String(outcome.message.params?.text ?? "")
          : "";
      setConversation(asked ? { request, asked } : null);
      if (asked && voice.state === "off") setTyping(true);
    } catch {
      setConversation(null);
      setResult({ ok: false, message: { key: "agent_failed" } });
      flash("failed");
    } finally {
      setRunning(false);
      setTimeout(goHome, 1200);
    }
  };

  const pick = (href: string) => {
    setConversation(null);
    setHeard("");
    setResult(null);
    void go(href).finally(() => setTimeout(goHome, 1200));
  };

  const options = result?.ok ? (result.options ?? []) : [];

  // Keys come through as they are; anything else is already a sentence, such
  // as the microphone message from describeRecordingError.
  const reportError = (message: string) => {
    setResult({
      ok: false,
      message: message.startsWith("agent_")
        ? { key: message }
        : { key: "agent_say", params: { text: message } },
    });
    flash("failed");
    setTyping(true);
  };

  const voice = useVoiceCommands({
    language: fillyLanguage.language,
    onHeard: async (spoken) => {
      const number = pickedNumber(spoken);
      if (number && options[number - 1]) {
        pick(options[number - 1].href);
        return;
      }
      setHeard(spoken);
      await execute(spoken);
    },
    onError: reportError,
  });

  const live = useLiveAgent({
    language: fillyLanguage.language,
    speak: preference.speakEnabled,
    voice: preference.voice,
    getContext: agentContext,
    onHeard: (spoken) => {
      setHeard(spoken);
      setResult(null);
    },
    onSaid: (said) => {
      setResult({
        ok: true,
        message: { key: "agent_say", params: { text: said } },
      });
      flash("happy");
    },
    onError: reportError,
  });
  const liveUnavailableRef = useRef(false);
  const previousPathRef = useRef(pathname);
  const briefPendingRef = useRef(false);
  const liveListeningRef = useRef(false);
  liveListeningRef.current = live.state === "listening";
  useEffect(() => {
    const from = previousPathRef.current;
    previousPathRef.current = pathname;
    briefPendingRef.current =
      liveListeningRef.current &&
      QUEUE_PAGE.test(from) &&
      ENCOUNTER_PAGE.test(pathname);
  }, [pathname]);
  const { ask: askLive, working: liveWorking, state: liveStateNow } = live;
  useEffect(() => {
    if (!briefPendingRef.current || liveStateNow !== "listening") return;
    if (liveWorking) return;
    const timer = setTimeout(() => {
      if (askLive(BRIEF_REQUEST)) briefPendingRef.current = false;
    }, BRIEF_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pathname, askLive, liveWorking, liveStateNow]);
  // Switching live off in settings ends a conversation already under way.
  const { state: liveState, stop: stopLive } = live;
  useEffect(() => {
    if (!preference.liveEnabled && liveState !== "off") stopLive();
  }, [preference.liveEnabled, liveState, stopLive]);
  const listening = voice.state === "listening" || live.state === "listening";
  const voiceOff = voice.state === "off" && live.state === "off";
  const micMuted = live.state !== "off" ? live.micMuted : voice.micMuted;
  const toggleMic = () =>
    live.state !== "off"
      ? live.setMicMuted(!live.micMuted)
      : voice.setMicMuted(!voice.micMuted);

  /** Live voice first; the per-command recorder when live is not set up. */
  const startListening = async () => {
    cancelledRef.current = false;
    if (preference.liveEnabled && !liveUnavailableRef.current) {
      const outcome = await live.start();
      if (outcome !== "unavailable") return;
      liveUnavailableRef.current = true;
    }
    void voice.start();
  };

  const toggle = () => {
    if (recorderBusy) return;
    setPeek(false);
    peekBlockedRef.current = true;
    if (voice.state !== "off") voice.stop();
    else if (live.state !== "off") live.stop();
    else void startListening();
  };

  const stopAll = () => {
    cancelledRef.current = true;
    setConversation(null);
    answerConfirmation(false);
    voice.stop();
    live.stop();
    setHeard("");
    setResult(null);
    setText("");
    setTyping(false);
    goHome();
  };

  /** A new microphone or language applies to the next listening session. */
  const restartListening = () => {
    if (voiceOff) return;
    voice.stop();
    live.stop();
    setTimeout(() => void startListening(), 400);
  };

  // The recorder takes the microphone, so the commands listener lets go of it.
  const stopListeningRef = useRef(() => {});
  stopListeningRef.current = () => {
    voice.stop();
    live.stop();
  };
  useEffect(() => {
    if (recorderBusy) stopListeningRef.current();
  }, [recorderBusy]);

  const busy = voice.thinking || running || live.working;
  const debug = showsHeard();
  // Choices and suggestions are buttons, so they stay with Filly; every other
  // answer is typed on the page.
  const onScreen =
    !!result &&
    !confirming &&
    options.length === 0 &&
    !(!result.ok && result.message.key === "agent_unknown");
  // A long answer (a summary, a list) gets a panel of its own, not the pill's card.
  const answerText =
    result && onScreen ? t(result.message.key, result.message.params) : "";
  const longAnswer =
    /^\s*(#\s|[-*+!•]\s|\d+[.)]\s)/m.test(answerText) ||
    answerText.length > 140 ||
    answerText.includes("\n");
  const showNote =
    (debug && !!heard) || (!!result && !onScreen) || !!confirming;
  const active = !voiceOff || busy || typing || showNote || !!result || !!mood;

  // Esc only reaches Filly while it is doing something. Once cancels the
  // current step, twice ends Filly.
  /** True when Filly used the key, so the page's own Esc does not run too. */
  const onEscape = () => {
    if (menu) {
      setMenu(null);
      return true;
    }
    if (!active) return false;
    const now = Date.now();
    if (now - lastEscapeRef.current < 1000) stopAll();
    else if (confirmResolveRef.current) answerConfirmation(false);
    else if (typing) setTyping(false);
    else {
      setHeard("");
      setResult(null);
    }
    lastEscapeRef.current = now;
    return true;
  };
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  // Capture phase, so Filly sees Esc before care_fe's shortcuts, which skip a
  // key that is already handled (event.defaultPrevented).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Filly's own synthetic Esc (closing a dialog) is not the user's.
      if (!event.isTrusted) return;
      if (event.key === "Escape" && onEscapeRef.current()) {
        event.preventDefault();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Control + Option (Control + Alt on Windows) pressed together and let go,
  // with no other key between, starts or stops Filly; chords such as
  // Ctrl+Alt+I stay the page's own.
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  // Opening the session ahead of the start (on hover, or on the first key of
  // the chord) takes its round trips out of the wait.
  const prewarm = () => {
    if (preference.liveEnabled) {
      void getAgentSession(fillyLanguage.language).catch(() => undefined);
    }
  };
  const prewarmRef = useRef(prewarm);
  prewarmRef.current = prewarm;
  useEffect(() => {
    let armed = false;
    const isChordKey = (event: KeyboardEvent) =>
      event.key === "Control" || event.key === "Alt";
    const onKeyDown = (event: KeyboardEvent) => {
      if (isChordKey(event)) prewarmRef.current();
      armed = isChordKey(event) && event.ctrlKey && event.altKey;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!armed || !isChordKey(event)) return;
      armed = false;
      toggleRef.current();
    };
    const disarm = () => {
      armed = false;
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", disarm);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", disarm);
    };
  }, []);

  // The countdown clicks when it ends; moving the mouse hands control back.
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => answerConfirmation(true), CONFIRM_MS);
    let start: { x: number; y: number } | null = null;
    const onMove = (event: PointerEvent) => {
      start ??= { x: event.clientX, y: event.clientY };
      const moved = Math.hypot(
        event.clientX - start.x,
        event.clientY - start.y,
      );
      if (moved > TAKE_OVER_PX) answerConfirmation(false);
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
    };
  }, [confirming]);

  useEffect(() => {
    if (!result) setNoteElement(null);
  }, [result]);

  useEffect(() => {
    if (!heard && !result) return;
    const timer = setTimeout(
      () => {
        setHeard("");
        setResult(null);
        setConversation(null);
      },
      options.length || inConversation ? 25_000 : longAnswer ? 60_000 : 8000,
    );
    return () => clearTimeout(timer);
  }, [heard, result, options.length, inConversation, longAnswer]);

  // The ring and label only mark what Filly is about to act on: they go as
  // soon as the click lands, or the page changes.
  useEffect(() => {
    if (!target) return;
    const onClick = (event: MouseEvent) => {
      const element = targetElementRef.current;
      if (
        element &&
        event.target instanceof Node &&
        element.contains(event.target)
      ) {
        setTarget(null);
        setArrowLabel(null);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [target]);

  useEffect(() => {
    setTarget(null);
    setArrowLabel(null);
    setBadges([]);
  }, [pathname]);

  // The arrow goes home a moment after a live task's steps end.
  const wasWorkingRef = useRef(false);
  const goHomeRef = useRef(goHome);
  goHomeRef.current = goHome;
  useEffect(() => {
    const was = wasWorkingRef.current;
    wasWorkingRef.current = live.working;
    if (!was || live.working) return;
    const timer = setTimeout(() => goHomeRef.current(), 1200);
    return () => clearTimeout(timer);
  }, [live.working]);

  // Number the matching links that are already on the page.
  useEffect(() => {
    const list = result?.ok ? (result.options ?? []) : [];
    const boxes: Box[] = [];
    for (const option of list) {
      const link = findVisibleLink(option.href);
      if (!link) break;
      boxes.push(boxOf(link.closest("[data-slot=card], li, tr") ?? link));
    }
    setBadges(boxes.length === list.length ? boxes : []);
  }, [result]);

  useEffect(() => {
    if (typing) typingInput.current?.focus();
  }, [typing]);

  // A command that opens a form hands over to the form's own Filly: once the
  // run is over, the agent closes and frees the microphone for the recorder.
  const stopAllRef = useRef(stopAll);
  stopAllRef.current = stopAll;
  const handOffRef = useRef(false);
  useEffect(() => {
    if (!recorderVisible) {
      handOffRef.current = false;
      return;
    }
    if (handOffRef.current) return;
    if (busy || confirming) return;
    handOffRef.current = true;
    if (active) stopAllRef.current();
  }, [recorderVisible, busy, confirming, active]);

  // With the recorder on screen, sit the notes and pill above its Filly.
  useEffect(() => {
    if (!recorderVisible || !active) {
      setAnchor(null);
      return;
    }
    const fab = document.querySelector<HTMLElement>("[data-filly-fab]");
    if (!fab) return;
    const place = () => {
      const box = fab.getBoundingClientRect();
      setAnchor({
        right: window.innerWidth - box.right,
        bottom: window.innerHeight - box.top + 8,
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(fab);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [recorderVisible, active]);

  if (preference.isLoading || !preference.enabled) return null;
  if (recorderVisible && !active) return null;

  const starting = voice.state === "starting" || live.state === "starting";
  const status: FillyStatus = confirming
    ? "paused"
    : busy
      ? "processing"
      : mood === "happy"
        ? "completed"
        : mood === "failed"
          ? "failed"
          : (listening && !micMuted) || starting
            ? "recording"
            : "idle";
  const pill =
    voice.state === "asking" || live.state === "asking"
      ? "allow_the_microphone_in_your_browser"
      : starting && !busy
        ? "agent_starting"
        : busy
          ? "agent_working"
          : null;

  const submitText = (event: FormEvent) => {
    event.preventDefault();
    const command = text.trim();
    if (!command || running) return;
    const number = pickedNumber(command);
    setText("");
    setTyping(false);
    if (number && options[number - 1]) {
      pick(options[number - 1].href);
      return;
    }
    setHeard(command);
    void execute(command);
  };

  const glass =
    "bg-white/80 shadow-[0_10px_30px_rgba(15,23,42,0.14)] ring-1 ring-black/10 backdrop-blur-xl backdrop-saturate-150";

  // An answer about no control in particular sits in the pill, where Filly
  // already is; one about a control is typed beside that control.
  const dockText =
    onScreen && result && !noteElement && !longAnswer ? answerText : null;
  const panelText =
    onScreen && result && !noteElement && longAnswer ? answerText : null;
  const dockWarn = !!result && !result.ok;
  const dockBubble = dockText && (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-start gap-2 text-xs leading-snug font-medium",
        dockWarn ? "text-amber-800" : "text-emerald-900 italic",
      )}
    >
      {dockWarn && (
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
      )}
      <TypedText text={dockText} />
    </p>
  );
  const answerCard = dockBubble && (
    <div
      className={cn(
        "group relative w-fit max-w-72 rounded-2xl px-3.5 py-2.5",
        glass,
      )}
    >
      {dockBubble}
      <button
        type="button"
        onClick={() => setResult(null)}
        aria-label={t("dismiss")}
        className="absolute -top-2 -left-2 hidden size-5 items-center justify-center rounded-full bg-gray-900 text-white group-focus-within:flex group-hover:flex"
      >
        <X className="size-3" />
      </button>
    </div>
  );

  const note = showNote && (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "filly-pop-in w-72 space-y-2 rounded-2xl px-3.5 py-3 text-gray-900",
        glass,
      )}
    >
      {debug && heard && <p className="text-xs text-gray-600">“{heard}”</p>}
      {confirming ? (
        <>
          <p className="text-sm leading-snug font-medium text-emerald-900 italic">
            {t("clicking_name_in_seconds", {
              name: confirming,
              seconds: CONFIRM_MS / 1000,
            })}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => answerConfirmation(false)}
              className="h-8 rounded-full bg-gray-900 px-3 text-xs font-semibold text-white hover:bg-gray-700"
            >
              {t("stop")}
            </button>
            <span className="text-xs text-gray-600">
              {t("or_move_your_mouse")}
            </span>
          </div>
        </>
      ) : (
        result &&
        !onScreen && (
          <>
            <p
              className={cn(
                "flex items-start gap-2 text-sm leading-snug font-medium",
                result.ok ? "text-emerald-900 italic" : "text-amber-800",
              )}
            >
              {!result.ok && (
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
              )}
              <TypedText text={t(result.message.key, result.message.params)} />
            </p>
            {badges.length > 0 && (
              <p className="text-xs text-gray-600">
                {t("say_a_number_or_click_one")}
              </p>
            )}
            {badges.length === 0 &&
              options.map((option, index) => (
                <button
                  key={option.href}
                  type="button"
                  onClick={() => pick(option.href)}
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-xl bg-white/70 px-2.5 py-1.5 text-left ring-1 ring-black/5 hover:bg-primary-50"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-600 text-xs font-bold text-white">
                    {index + 1}
                  </span>
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">{option.label}</span>
                    {option.description && (
                      <span className="text-xs text-gray-600">
                        {option.description}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            {!result.ok && result.message.key === "agent_unknown" && (
              <div className="flex flex-wrap gap-1.5">
                {["go_to_patients", "go_to_encounters"].map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setHeard(t(key));
                      void execute(t(key));
                    }}
                    className="h-8 rounded-full bg-white px-3 text-xs font-medium text-gray-900 ring-1 ring-black/10 hover:bg-gray-50"
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            )}
          </>
        )
      )}
    </div>
  );

  return (
    <>
      {panelText && (
        <SummaryCard text={panelText} onClose={() => setResult(null)} />
      )}
      {menu && (
        <FillyContextMenu
          x={menu.x}
          y={menu.y}
          active={!voiceOff || busy}
          listening={listening}
          micMuted={micMuted}
          mic={mic}
          language={fillyLanguage}
          onClose={closeMenu}
          onStart={() => void startListening()}
          onStop={stopAll}
          onToggleMic={toggleMic}
          onType={() => setTyping(true)}
          onSettingsChanged={restartListening}
        />
      )}
      {onScreen && result && noteElement && (
        <ScreenNote
          text={t(result.message.key, result.message.params)}
          element={noteElement}
          warning={!result.ok}
          className={glass}
          closeLabel={t("dismiss")}
          onClose={() => setResult(null)}
          onLost={loseNote}
        />
      )}

      {target && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-9998 rounded-xl border-2 border-primary-500 shadow-[0_0_0_6px_rgba(16,185,129,0.16)]"
          style={{
            top: target.top - 4,
            left: target.left - 4,
            width: target.width + 8,
            height: target.height + 8,
          }}
        />
      )}

      {badges.map((box, index) => (
        <div key={index} aria-hidden="true">
          <div
            className="pointer-events-none fixed z-9998 rounded-2xl border-2 border-primary-500 shadow-[0_0_0_6px_rgba(16,185,129,0.16)]"
            style={{
              top: box.top - 4,
              left: box.left - 4,
              width: box.width + 8,
              height: box.height + 8,
            }}
          />
          <span
            className="pointer-events-none fixed z-9999 flex size-7 items-center justify-center rounded-full bg-primary-600 text-sm font-bold text-white shadow-md"
            style={{ top: box.top - 14, left: box.left - 14 }}
          >
            {index + 1}
          </span>
        </div>
      ))}

      {arrow && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-10000 motion-safe:transition-transform"
          style={{
            transform: `translate3d(${arrow.x - 2}px, ${arrow.y - 2}px, 0)`,
            transitionDuration: `${flightMs}ms`,
            transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            className="drop-shadow-[0_3px_4px_rgba(6,78,59,0.35)]"
          >
            <defs>
              <linearGradient id="filly-arrow" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#6ee7b7" />
                <stop offset="1" stopColor="#059669" />
              </linearGradient>
            </defs>
            <path
              d="M2 2 21 9.5 12 12 9.5 21Z"
              fill="url(#filly-arrow)"
              stroke="#fff"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
          {arrowLabel && (
            <span className="absolute top-5 left-5 rounded-full bg-primary-700 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow-md ring-2 ring-white">
              {t(arrowLabel)}
            </span>
          )}
          {confirming && (
            <svg
              width="18"
              height="18"
              className="absolute -top-4 left-1 -rotate-90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
            >
              <circle
                cx="9"
                cy="9"
                r="7"
                fill="none"
                stroke="rgba(255,255,255,0.4)"
                strokeWidth="2.2"
              />
              <circle
                cx="9"
                cy="9"
                r="7"
                fill="none"
                stroke="#fff"
                strokeWidth="2.2"
                strokeDasharray="44"
                strokeLinecap="round"
                className="filly-countdown"
                style={{ animationDuration: `${CONFIRM_MS}ms` }}
              />
            </svg>
          )}
        </div>
      )}

      <div
        ref={recorderVisible ? undefined : fabDrag.containerRef}
        className={cn(
          "group/filly fixed z-9999 flex flex-col items-center gap-2",
          !recorderVisible && "right-4 bottom-3 sm:right-6",
        )}
        onPointerEnter={() => {
          prewarm();
          if (!peekBlockedRef.current) setPeek(true);
        }}
        onPointerLeave={() => {
          peekBlockedRef.current = false;
          setPeek(false);
        }}
        style={
          recorderVisible
            ? (anchor ?? { right: 24, bottom: 96 })
            : {
                width: SIZE,
                transform: `translate3d(${fabDrag.offset.x}px, ${fabDrag.offset.y}px, 0)`,
              }
        }
      >
        <KeepOnScreen>
          {note}
          {(pill || listening) && (
            <div
              className={cn(
                "pointer-events-none -mb-3 flex items-center gap-1.5 rounded-full bg-white/70 py-1 pr-1 pl-3 opacity-0 shadow-sm ring-1 ring-black/5 backdrop-blur-md transition-opacity group-has-focus-visible/filly:pointer-events-auto group-has-focus-visible/filly:opacity-100",
                (peek || micMuted) && "pointer-events-auto opacity-100",
              )}
            >
              <span
                role="status"
                className={cn(
                  "text-xs font-medium",
                  micMuted ? "text-amber-600" : "filly-shimmer-text",
                )}
              >
                {t(micMuted ? "microphone_muted" : (pill ?? "agent_listening"))}
              </span>
              {listening && (
                <button
                  type="button"
                  onClick={toggleMic}
                  title={t(micMuted ? "unmute_microphone" : "mute_microphone")}
                  aria-label={t(
                    micMuted ? "unmute_microphone" : "mute_microphone",
                  )}
                  aria-pressed={micMuted}
                  className="flex size-6 items-center justify-center rounded-full bg-black/5 text-gray-600 transition-colors hover:bg-black/10"
                >
                  {micMuted ? (
                    <MicOff className="size-3.5 text-red-600" />
                  ) : (
                    <Mic className="size-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setTyping(!typing)}
                title={t(typing ? "close" : "type_a_command")}
                aria-label={t(typing ? "close" : "type_a_command")}
                aria-pressed={typing}
                className={cn(
                  "flex size-6 items-center justify-center rounded-full bg-black/5 text-gray-600 transition-colors hover:bg-black/10",
                  typing && "bg-black/10",
                )}
              >
                <Keyboard className="size-3.5" />
              </button>
            </div>
          )}
        </KeepOnScreen>

        {/* Drag Filly to move it, with its notes; double-click puts it back. */}
        {!recorderVisible && (
          <div
            ref={avatarRef}
            className={cn(
              "relative flex touch-none justify-center",
              fabDrag.isDragging ? "cursor-grabbing" : "cursor-grab",
            )}
            title={t(voiceOff ? "agent_ask_filly" : "stop_filly")}
            onPointerDown={fabDrag.onPointerDown}
            onClickCapture={fabDrag.onClickCapture}
            onDoubleClick={fabDrag.resetPosition}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY });
            }}
          >
            <FillyAvatar
              status={status}
              size={SIZE}
              interactive
              onClick={toggle}
              dizzySignal={fabDrag.dizzySignal}
            />
            {!voiceOff && (
              <span className="pointer-events-none absolute right-1 bottom-1 flex size-5 items-center justify-center rounded-full bg-white/70 opacity-70 shadow-sm ring-1 ring-black/10 transition-colors group-hover/filly:bg-red-400 group-hover/filly:opacity-100 group-hover/filly:ring-0">
                <Square className="size-2.5 text-gray-500 group-hover/filly:text-white" />
              </span>
            )}
          </div>
        )}

        <KeepOnScreen>
          {typing ? (
            <>
              <form
                onSubmit={submitText}
                className={cn(
                  "flex h-10 w-80 items-center gap-1.5 rounded-full pr-1 pl-3.5 focus-within:ring-2 focus-within:ring-primary-500/40",
                  glass,
                )}
              >
                <label htmlFor="filly-command" className="sr-only">
                  {t("type_a_command")}
                </label>
                <input
                  id="filly-command"
                  ref={typingInput}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={t(
                    inConversation ? "reply_to_filly" : "agent_placeholder",
                  )}
                  className="min-w-0 flex-1 border-0! bg-transparent p-0! text-base text-gray-900 shadow-none! ring-0! outline-none! placeholder:text-gray-500 sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setTyping(false)}
                  title={t("close")}
                  aria-label={t("close")}
                  className="flex size-6 shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-black/5 hover:text-gray-700"
                >
                  <X className="size-3.5" />
                </button>
                <button
                  type="submit"
                  aria-label={t("run_command")}
                  className="flex size-8 items-center justify-center rounded-full bg-primary-600 text-white hover:bg-primary-700"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M12 19V5M5 12l7-7 7 7" />
                  </svg>
                </button>
              </form>
              {answerCard}
            </>
          ) : (
            answerCard
          )}
        </KeepOnScreen>
      </div>
    </>
  );
}
