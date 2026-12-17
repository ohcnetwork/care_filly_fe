import { useLocation, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Combine,
  FileText,
  Loader2,
  Mic,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  X,
  XCircle,
} from "lucide-react";
import type {
  ChangeEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  SyntheticEvent,
} from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  FAB_POSITION_RESET_EVENT,
  fabPositionStorageKey,
  loadStoredFabOffset,
  resolveCurrentUserId,
} from "@/lib/fab-position";
import { readPluginConfig } from "@/lib/plugin-config";
import {
  type FieldFill,
  buildSetResponseInput,
  collectFieldsToFill,
} from "@/lib/structured/fill";
import type {
  FillyResult,
  ScribeActionDescriptor,
  ScribeFormSummary,
  ScribeInvoke,
} from "@/lib/types/filly";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import { FillyAvatar } from "@/components/filly/FillyAvatar";
import { FillySettingsMenu } from "@/components/filly/FillySettingsMenu";
import { RecordingHistoryPanel } from "@/components/filly/RecordingHistoryPanel";

import { useFilly } from "@/hooks/useFilly";
import { useFillyLanguage } from "@/hooks/useFillyLanguage";
import { useFillyPreference } from "@/hooks/useFillyPreference";
import { useMicrophoneDevices } from "@/hooks/useMicrophoneDevices";
import { useRecordingHistory } from "@/hooks/useRecordingHistory";
import { useTranslation } from "@/hooks/useTranslation";

interface FillyControllerProps {
  actions?: ScribeActionDescriptor[];
  invoke?: ScribeInvoke;
  /** Which mount of the form page `invoke` belongs to. */
  instance?: number;
  /** Patient / encounter the open form belongs to. */
  subject?: string;
  /** Path and query of the open form. */
  url?: string;
  onActiveChange?: (active: boolean) => void;
}

// Opt-out 3D mascot experience — on by default, replacing the plain
// icon-based widget with the animated character. Resolved at call time
// (never module scope — the plugin config global is assigned by CARE's
// host after mount, see `readPluginConfig`), preferring the host's plugin
// config over the build-time `REACT_ENABLE_FILLY_MASCOT` env var. Set
// either to the literal string "false" to fall back to the plain
// icon-based UI.
function resolveMascotEnabled(): boolean {
  const configured =
    readPluginConfig("ENABLE_FILLY_MASCOT") ??
    (import.meta.env.REACT_ENABLE_FILLY_MASCOT as string | undefined);
  return configured !== "false";
}

const PROCESSING_STEPS = [
  "transcribing_audio",
  "extracting_details",
  "filling_form",
] as const;

const DRAG_THRESHOLD_PX = 4;
const VIEWPORT_MARGIN_PX = 5;
const LONG_PRESS_RESET_MS = 2000;
const LONG_PRESS_OPEN_MENU_MS = 1000;
const DIZZY_DRAG_SPEED_THRESHOLD = 1.0;

function clampRectToViewport(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}) {
  const maxLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    window.innerWidth - rect.width - VIEWPORT_MARGIN_PX,
  );
  const maxTop = Math.max(
    VIEWPORT_MARGIN_PX,
    window.innerHeight - rect.height - VIEWPORT_MARGIN_PX,
  );
  return {
    left: Math.min(Math.max(rect.left, VIEWPORT_MARGIN_PX), maxLeft),
    top: Math.min(Math.max(rect.top, VIEWPORT_MARGIN_PX), maxTop),
  };
}

function LongPressIndicator({
  progress,
  twoStage = false,
}: {
  progress: number;
  twoStage?: boolean;
}) {
  const { t } = useTranslation();
  if (progress <= 0) return null;
  const openingMenu = twoStage && progress < 0.5;
  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <div className="absolute top-0 bottom-0 right-0.5 -left-0.5 overflow-hidden rounded-3xl ring-2 ring-primary-500">
        <div
          className={cn(
            "absolute inset-y-0 left-0",
            openingMenu ? "bg-primary-400/20" : "bg-primary-600/30",
          )}
          style={{ width: `${progress * 100}%` }}
        />
        {twoStage && (
          <div className="absolute inset-y-0 left-1/2 w-px bg-primary-500/60" />
        )}
      </div>
      <span className="absolute top-full bg-transparent left-1/2 mt-1 -translate-x-1/2 truncate px-2 py-0.5 text-[10px] text-gray-500 italic sm:text-xs">
        {openingMenu ? t("hold_to_open_settings") : t("resetting_position")}
      </span>
    </div>
  );
}

/**
 * Lets the user drag the floating filly widget away from its default
 * bottom-right corner — it can otherwise sit on top of a page's own submit
 * button. Position is persisted across sessions (per browser), keyed by
 * the current CARE user id (see `@/lib/fab-position`) so a shared/kiosk
 * device doesn't leak one person's dragged position into another user's
 * session. A plain click/tap still reaches the button underneath;
 * dragging only kicks in once the pointer has moved past a small
 * threshold, and the resulting click is suppressed so Start/Stop etc.
 * don't fire accidentally. Double-click/tap, pressing and holding for
 * ~3s (LONG_PRESS_RESET_MS — a touch-friendly alternative to double-tap;
 * a ring fills in via LongPressIndicator as visual feedback), or the
 * "Reset position" button on the settings page all reset the widget back
 * to its default corner. The widget's on-screen rect is always clamped
 * to the viewport (both while dragging and on window resize) so it can
 * never be dragged fully off-screen and become unreachable.
 */
function useDraggableFab(mascotEnabled: boolean) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [longPressProgress, setLongPressProgress] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const userIdRef = useRef<string | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    rectLeft: number;
    rectTop: number;
    width: number;
    height: number;
    pointerId: number;
  } | null>(null);
  const draggedRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressRafRef = useRef<number | null>(null);
  const longPressStartRef = useRef(0);
  const longPressTriggeredRef = useRef(false);
  // Mascot-only: a ~1s long-press on the idle FAB directly opens the
  // mic/settings menu — only committed on release (see handleUp below), and
  // cancelled if the hold continues on to trigger the full 2s
  // position-reset, so resetting position never also pops the menu open.
  const openMenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOpenMenuRef = useRef(false);
  const openMenuTriggeredRef = useRef(false);
  // Bumped (not held) each time a long-press commits to opening the menu —
  // same signal pattern as dizzySignal (see FillyAvatar).
  const [menuOpenSignal, setMenuOpenSignal] = useState(0);
  // Mascot-only: fast dragging briefly makes Filly dizzy — bumped (not
  // held) so FillyAvatar can own the actual spin duration.
  const [dizzySignal, setDizzySignal] = useState(0);
  const lastDragMoveRef = useRef<{ x: number; y: number; t: number } | null>(
    null,
  );

  // Resolve the current user (async — CARE has no synchronous global for
  // it) and load *their* stored offset, so a shared device never shows a
  // previous user's dragged position. Clamped in case the window has
  // shrunk since that offset was last saved.
  useEffect(() => {
    let cancelled = false;
    resolveCurrentUserId().then((userId) => {
      if (cancelled || draggedRef.current) return;
      userIdRef.current = userId;
      const stored = loadStoredFabOffset(fabPositionStorageKey(userId));
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) {
        setOffset(stored);
        return;
      }
      // `rect` still reflects the un-offset (0,0) position at this point,
      // so it doubles as the "natural" anchor to clamp against.
      const clamped = clampRectToViewport({
        left: rect.left + stored.x,
        top: rect.top + stored.y,
        width: rect.width,
        height: rect.height,
      });
      setOffset({
        x: clamped.left - rect.left,
        y: clamped.top - rect.top,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleReset = () => setOffset({ x: 0, y: 0 });
    window.addEventListener(FAB_POSITION_RESET_EVENT, handleReset);
    return () =>
      window.removeEventListener(FAB_POSITION_RESET_EVENT, handleReset);
  }, []);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (openMenuTimerRef.current) {
      clearTimeout(openMenuTimerRef.current);
      openMenuTimerRef.current = null;
    }
    if (longPressRafRef.current) {
      cancelAnimationFrame(longPressRafRef.current);
      longPressRafRef.current = null;
    }
    setLongPressProgress(0);
  }, []);

  const resetPosition = useCallback(() => {
    setOffset({ x: 0, y: 0 });
    try {
      localStorage.removeItem(fabPositionStorageKey(userIdRef.current));
    } catch {
      // ignore
    }
  }, []);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return; // left mouse / touch / pen only
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        originX: offset.x,
        originY: offset.y,
        rectLeft: rect.left,
        rectTop: rect.top,
        width: rect.width,
        height: rect.height,
        pointerId: e.pointerId,
      };

      // Press-and-hold reset: cancelled the moment the pointer moves past
      // the drag threshold (handleMove below) or is released/leaves early
      // (handleUp below). longPressTriggeredRef suppresses the click that
      // otherwise follows the eventual pointerup/tap.
      longPressTriggeredRef.current = false;
      openMenuTriggeredRef.current = false;
      pendingOpenMenuRef.current = false;
      longPressStartRef.current = performance.now();
      const tick = () => {
        const elapsed = performance.now() - longPressStartRef.current;
        setLongPressProgress(Math.min(1, elapsed / LONG_PRESS_RESET_MS));
        longPressRafRef.current = requestAnimationFrame(tick);
      };
      longPressRafRef.current = requestAnimationFrame(tick);
      longPressTimerRef.current = setTimeout(() => {
        longPressTriggeredRef.current = true;
        pendingOpenMenuRef.current = false;
        clearLongPress();
        resetPosition();
      }, LONG_PRESS_RESET_MS);
      if (mascotEnabled) {
        openMenuTimerRef.current = setTimeout(() => {
          pendingOpenMenuRef.current = true;
        }, LONG_PRESS_OPEN_MENU_MS);
      }
    },
    [offset, clearLongPress, resetPosition],
  );

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!draggedRef.current && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      if (!draggedRef.current) {
        draggedRef.current = true;
        setIsDragging(true);
        clearLongPress(); // dragging supersedes the press-and-hold reset
        pendingOpenMenuRef.current = false;
      }
      // Clamp using the widget's own measured size so it always keeps at
      // least VIEWPORT_MARGIN_PX visible on every edge of the viewport.
      const clamped = clampRectToViewport({
        left: drag.rectLeft + dx,
        top: drag.rectTop + dy,
        width: drag.width,
        height: drag.height,
      });
      setOffset({
        x: drag.originX + (clamped.left - drag.rectLeft),
        y: drag.originY + (clamped.top - drag.rectTop),
      });

      // Mascot-only: whipping the widget around fast (not just any page
      // mouse movement) briefly makes Filly dizzy — fires on the first fast
      // sample so it reliably overrides the hover/drag-start happy bounce.
      if (mascotEnabled) {
        const now = performance.now();
        const lastMove = lastDragMoveRef.current;
        if (lastMove) {
          const dt = Math.max(1, now - lastMove.t);
          const dist = Math.hypot(
            e.clientX - lastMove.x,
            e.clientY - lastMove.y,
          );
          const speed = dist / dt; // px/ms
          if (speed > DIZZY_DRAG_SPEED_THRESHOLD) {
            setDizzySignal((c) => c + 1);
          }
        }
        lastDragMoveRef.current = { x: e.clientX, y: e.clientY, t: now };
      }
    };

    const handleUp = () => {
      dragRef.current = null;
      setIsDragging(false);
      clearLongPress();
      lastDragMoveRef.current = null;
      if (longPressTriggeredRef.current) {
        // clear after this tick so the click event that follows release
        // is still suppressed by onClickCapture below.
        setTimeout(() => {
          longPressTriggeredRef.current = false;
        }, 0);
      }
      if (pendingOpenMenuRef.current) {
        pendingOpenMenuRef.current = false;
        openMenuTriggeredRef.current = true;
        setMenuOpenSignal((c) => c + 1);
        setTimeout(() => {
          openMenuTriggeredRef.current = false;
        }, 0);
      }
      if (draggedRef.current) {
        setOffset((current) => {
          try {
            localStorage.setItem(
              fabPositionStorageKey(userIdRef.current),
              JSON.stringify(current),
            );
          } catch {
            // ignore storage errors (private mode, quota, etc.)
          }
          return current;
        });
        // clear after this tick so the click event that follows a drag
        // (fired right after pointerup) is still recognised as a drag.
        setTimeout(() => {
          draggedRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [clearLongPress]);

  useEffect(() => {
    const reclamp = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const clamped = clampRectToViewport(rect);
      const dLeft = clamped.left - rect.left;
      const dTop = clamped.top - rect.top;
      if (dLeft === 0 && dTop === 0) return;
      setOffset((current) => ({
        x: current.x + dLeft,
        y: current.y + dTop,
      }));
    };

    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, []);

  const onClickCapture = useCallback((e: SyntheticEvent) => {
    if (
      draggedRef.current ||
      longPressTriggeredRef.current ||
      openMenuTriggeredRef.current
    ) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  return {
    offset,
    isDragging,
    longPressProgress,
    menuOpenSignal,
    dizzySignal,
    containerRef,
    onPointerDown,
    onClickCapture,
    resetPosition,
  };
}

export function FillyController(props: FillyControllerProps) {
  return (
    <div className="care-filly-fe-container">
      <FillyControllerInner {...props} />
    </div>
  );
}

function FillyControllerInner({
  actions,
  invoke,
  instance,
  subject,
  url,
  onActiveChange,
}: FillyControllerProps) {
  const { t } = useTranslation();
  // Routes within the app, so a recording in progress survives the jump.
  const router = useRouter({ warn: false });
  const pathname = useLocation({ select: (location) => location.pathname });
  const [expanded, setExpanded] = useState(false);
  const [transcriptMinimized, setTranscriptMinimized] = useState(false);
  const [editingTranscript, setEditingTranscript] = useState(false);
  const [draftTranscript, setDraftTranscript] = useState("");
  const appliedRef = useRef(false);
  const fillTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [filledCount, setFilledCount] = useState(0);
  // The real, post-resolution fields — used for the preview instead of raw
  // extracted data, since a hallucinated/unresolved/disabled value never
  // reaches here even though Medispeak's raw output had something for it.
  const [appliedFields, setAppliedFields] = useState<FieldFill[]>([]);
  const [isResolvingFields, setIsResolvingFields] = useState(false);
  // A result held back because the form it was recorded for is not open.
  const [pendingResult, setPendingResult] = useState<FillyResult | null>(null);
  const startedWithRef = useRef<{
    instance?: number;
    subject?: string;
    url?: string;
    /** Questionnaires that were open when the session started. */
    formIds?: string[];
  }>({});
  // Questionnaires open right now, read while a result is waiting.
  const [openFormIds, setOpenFormIds] = useState<string[] | null>(null);

  // The user's own filly opt-in from the profile page.
  const preference = useFillyPreference();

  const [micMenuOpen, setMicMenuOpen] = useState(false);
  const micMenuRef = useRef<HTMLDivElement>(null);
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const mic = useMicrophoneDevices(micMenuOpen);
  const fillyLanguage = useFillyLanguage();
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useRecordingHistory(micMenuOpen);

  useEffect(() => {
    if (!micMenuOpen) setHistoryOpen(false);
  }, [micMenuOpen]);
  useEffect(() => {
    if (!micMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!micMenuRef.current?.contains(e.target as Node)) {
        setMicMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [micMenuOpen]);

  // Lets the widget be dragged clear of a page's own submit button.
  // Deferred to render (not module scope) so a plugin-config override that
  // loads after mount is still picked up — same pattern as useFillyLanguage.
  const MASCOT_ENABLED = useMemo(resolveMascotEnabled, []);
  const fabDrag = useDraggableFab(MASCOT_ENABLED);
  const fabDragStyle = {
    transform: `translate3d(${fabDrag.offset.x}px, ${fabDrag.offset.y}px, 0)`,
    touchAction: "none",
    cursor: fabDrag.isDragging ? "grabbing" : undefined,
  } as const;

  const [wakeSignal, setWakeSignal] = useState(0);
  useEffect(() => {
    if (MASCOT_ENABLED && fabDrag.isDragging) setWakeSignal((c) => c + 1);
  }, [fabDrag.isDragging]);

  const prevMenuOpenSignalRef = useRef(fabDrag.menuOpenSignal);
  useEffect(() => {
    if (
      MASCOT_ENABLED &&
      fabDrag.menuOpenSignal !== prevMenuOpenSignalRef.current
    ) {
      setMicMenuOpen(true);
    }
    prevMenuOpenSignalRef.current = fabDrag.menuOpenSignal;
  }, [fabDrag.menuOpenSignal]);

  // Mascot-only: hovering the stop button while recording/paused swaps
  // Filly's face to a "surprised" reaction instead of covering it with a
  // dark overlay + icon.
  const [stopHover, setStopHover] = useState(false);

  const clearFillTimeouts = useCallback(() => {
    fillTimeoutsRef.current.forEach(clearTimeout);
    fillTimeoutsRef.current = [];
  }, []);

  const applyResults = useCallback(
    async (result: FillyResult, force = false) => {
      if (!result.structuredData) {
        console.warn("[Filly] No structured data to fill");
        return;
      }
      // The form was closed or reopened since recording started. A reopened
      // form may still be asking about a stored draft, so the clinician
      // chooses when to fill it.
      if (
        !invoke ||
        !actions?.length ||
        (!force && startedWithRef.current.instance !== instance)
      ) {
        setPendingResult(result);
        return;
      }
      if (appliedRef.current) return;
      appliedRef.current = true;
      setIsResolvingFields(true);

      try {
        const formsResult = await invoke("questionnaire.forms.list", {});
        if (!formsResult.ok) {
          console.error(
            "[Filly] Could not read the open form:",
            formsResult.error,
          );
          return;
        }
        const forms = (formsResult.data ?? []) as ScribeFormSummary[];
        const fieldsToFill = await collectFieldsToFill(
          forms,
          result.structuredData,
        );

        if (import.meta.env.DEV) {
          console.log("[Filly] Fields to fill:", fieldsToFill);
        }

        if (!fieldsToFill.length) {
          console.warn(
            "[Filly] No matching fields found for extracted data",
            result.structuredData,
          );
        }

        setFilledCount(0);
        setAppliedFields(fieldsToFill);

        fieldsToFill.forEach((field, index) => {
          // Held back for an explicit clinician confirmation instead —
          // see `handleConfirmReplace`/`handleKeepExisting` below.
          if (field.needsConfirmation) return;

          const fillField = () => {
            if (field.structuredType && field.structuredEntries === undefined) {
              highlightFieldByLabel(field.label, !!field.error);
              setFilledCount((count) => count + 1);
              return;
            }
            void invoke(
              "questionnaire.response.set",
              buildSetResponseInput(field),
            ).then((outcome) => {
              if (!outcome.ok) {
                setAppliedFields((current) =>
                  current.map((f, i) =>
                    i === index ? { ...f, error: outcome.error } : f,
                  ),
                );
              }
              highlightFieldByLabel(field.label, !outcome.ok);
              setFilledCount((count) => count + 1);
              if (outcome.ok && field.structuredType === "service_request") {
                expandServiceRequestRows(field.label, field.structuredEntries);
              }
              if (outcome.ok && field.structuredType === "medication_request") {
                revealMedicationAdvancedFields(
                  field.label,
                  field.structuredEntries,
                );
              }
            });
          };

          if (preference.fieldFillDelayMs === 0) {
            fillField();
            return;
          }

          const timeoutId = setTimeout(
            fillField,
            index * preference.fieldFillDelayMs,
          );
          fillTimeoutsRef.current.push(timeoutId);
        });
      } catch (err) {
        appliedRef.current = false;
        console.error("[Filly] Failed to apply results:", err);
      } finally {
        setIsResolvingFields(false);
      }
    },
    [actions, invoke, instance, preference.fieldFillDelayMs],
  );

  // `useFilly` keeps the callbacks from the render that stopped the
  // recording, which may predate leaving the form.
  const applyResultsRef = useRef(applyResults);
  applyResultsRef.current = applyResults;

  // Writes a field held back by `needsConfirmation`, replacing the
  // question's existing answer — only fires on the clinician's own click.
  const handleConfirmReplace = useCallback(
    (index: number) => {
      if (!invoke) return;
      const field = appliedFields[index];
      if (!field) return;
      void invoke(
        "questionnaire.response.set",
        buildSetResponseInput(field),
      ).then((outcome) => {
        setAppliedFields((current) =>
          current.map((f, i) =>
            i === index
              ? {
                  ...f,
                  needsConfirmation: false,
                  error: outcome.ok ? undefined : outcome.error,
                }
              : f,
          ),
        );
        highlightFieldByLabel(field.label, !outcome.ok);
        setFilledCount((c) => c + 1);
        if (outcome.ok && field.structuredType === "service_request") {
          expandServiceRequestRows(field.label, field.structuredEntries);
        }
        if (outcome.ok && field.structuredType === "medication_request") {
          revealMedicationAdvancedFields(field.label, field.structuredEntries);
        }
      });
    },
    [invoke, appliedFields],
  );

  // Leaves the question's existing answer untouched — nothing is written.
  const handleKeepExisting = useCallback((index: number) => {
    setAppliedFields((current) =>
      current.map((f, i) =>
        i === index
          ? { ...f, needsConfirmation: false, keptExisting: true }
          : f,
      ),
    );
  }, []);

  // Merges the existing answer with the newly extracted one instead of
  // choosing one over the other. For a repeating (multi-select) question
  // this unions the selections; for a free-text question this appends the
  // new text after the existing text. Any other question type can only
  // hold one value, so this option isn't offered there.
  const handleKeepBoth = useCallback(
    (index: number) => {
      if (!invoke) return;
      const field = appliedFields[index];
      if (!field) return;

      let updated: FieldFill;
      if (field.matchedValues?.length) {
        const existing = (field.existingValues ?? []).map(String);
        const merged = Array.from(
          new Set([...existing, ...field.matchedValues]),
        );
        updated = { ...field, matchedValues: merged };
      } else if (
        (field.questionType === "string" || field.questionType === "text") &&
        typeof field.matchedValue === "string"
      ) {
        const merged = [field.existingValue, field.matchedValue]
          .filter((v): v is string => !!v)
          .join(", ");
        updated = { ...field, matchedValue: merged };
      } else {
        return;
      }

      void invoke(
        "questionnaire.response.set",
        buildSetResponseInput(updated),
      ).then((outcome) => {
        setAppliedFields((current) =>
          current.map((f, i) =>
            i === index
              ? {
                  ...f,
                  needsConfirmation: false,
                  matchedValue: updated.matchedValue,
                  matchedValues: updated.matchedValues,
                  error: outcome.ok ? undefined : outcome.error,
                }
              : f,
          ),
        );
        highlightFieldByLabel(field.label, !outcome.ok);
        setFilledCount((c) => c + 1);
      });
    },
    [invoke, appliedFields],
  );

  const [liveTranscript, setLiveTranscript] = useState<string>("");

  const filly = useFilly({
    invoke,
    preloadEnabled: !preference.isLoading && preference.enabled,
    onTranscript: (transcript) => {
      setLiveTranscript(transcript);
    },
    onResult: (result) => {
      console.log("[Filly] Result:", result);
      void applyResultsRef.current(result);
    },
    onError: (error) => {
      console.error("[Filly] Error:", error);
    },
  });

  // Open the results view automatically once transcription/processing
  // finishes, or immediately on failure so the error isn't just a
  // dismissible pill the user has to notice and click "view" on.
  useEffect(() => {
    if (filly.status === "completed" || filly.status === "failed") {
      setExpanded(true);
    }
  }, [filly.status]);

  // Reset the mascot's stop-hover face override once we leave
  // recording/paused (e.g. a click unmounts the button mid-hover, before
  // mouseleave can fire).
  useEffect(() => {
    if (filly.status !== "recording" && filly.status !== "paused") {
      setStopHover(false);
    }
  }, [filly.status]);

  // ── Live audio level visualiser ──────────────────────────────────────────
  // Opens a lightweight Web Audio analyser directly against the mic whenever
  // recording is active. Independent of the SDK's own recording stream.
  const [barHeights, setBarHeights] = useState<number[]>([
    0.3, 0.3, 0.3, 0.3, 0.3,
  ]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const vizStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (filly.status !== "recording") {
      // tear down
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      audioCtxRef.current?.close();
      audioCtxRef.current = null;
      vizStreamRef.current?.getTracks().forEach((t) => t.stop());
      vizStreamRef.current = null;
      setBarHeights([0.3, 0.3, 0.3, 0.3, 0.3]);
      return;
    }

    let cancelled = false;

    navigator.mediaDevices
      .getUserMedia({ audio: true, video: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        vizStreamRef.current = stream;

        const ctx = new AudioContext();
        audioCtxRef.current = ctx;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.75;
        ctx.createMediaStreamSource(stream).connect(analyser);

        const freqData = new Uint8Array(analyser.frequencyBinCount); // 128 bins
        // Sample 5 bins across the 200–3 000 Hz speech band
        // bin index ≈ freq * fftSize / sampleRate
        const sampleRate = ctx.sampleRate;
        const binOf = (hz: number) =>
          Math.round((hz * analyser.fftSize) / sampleRate);
        const bins = [
          binOf(250),
          binOf(500),
          binOf(900),
          binOf(1600),
          binOf(2800),
        ];

        const tick = () => {
          analyser.getByteFrequencyData(freqData);
          setBarHeights(
            bins.map((b) => Math.max(0.12, (freqData[b] ?? 0) / 255)),
          );
          animFrameRef.current = requestAnimationFrame(tick);
        };
        animFrameRef.current = requestAnimationFrame(tick);
      })
      .catch(() => {
        /* mic permission denied – CSS fallback stays */
      });

    return () => {
      cancelled = true;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      audioCtxRef.current?.close();
      audioCtxRef.current = null;
      vizStreamRef.current?.getTracks().forEach((t) => t.stop());
      vizStreamRef.current = null;
    };
  }, [filly.status]);

  const resetResultUi = () => {
    clearFillTimeouts();
    const origin: NonNullable<typeof startedWithRef.current> = {
      instance,
      subject,
      url,
    };
    startedWithRef.current = origin;
    void invoke?.("questionnaire.forms.list", {}).then((result) => {
      if (!result.ok) return;
      origin.formIds = ((result.data ?? []) as ScribeFormSummary[]).map(
        (form) => form.questionnaire_id,
      );
    });
    setPendingResult(null);
    appliedRef.current = false;
    setFilledCount(0);
    setAppliedFields([]);
    setIsResolvingFields(false);
    setTranscriptMinimized(false);
    setEditingTranscript(false);
    setDraftTranscript("");
  };

  const beginRecording = async () => {
    resetResultUi();
    await filly.startRecording({ language: [fillyLanguage.language] });
  };

  const handleAudioFileSelected = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    // Allow re-selecting the same file after a failure.
    event.target.value = "";
    if (!file) return;
    resetResultUi();
    await filly.uploadAudioFile(file, { language: [fillyLanguage.language] });
  };

  const handleStart = async () => {
    await beginRecording();
  };

  const openMenuFromContextMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    setMicMenuOpen(true);
  };

  const handleProcessAgain = async (sessionId: string) => {
    setMicMenuOpen(false);
    resetResultUi();
    await filly.processStoredSession(sessionId, {
      language: [fillyLanguage.language],
    });
  };

  const historyPanel = (
    <RecordingHistoryPanel
      sessions={history.sessions}
      isLoading={history.isLoading}
      loadAudio={history.loadAudio}
      onBack={() => setHistoryOpen(false)}
      onProcess={handleProcessAgain}
      onDelete={history.remove}
      onClear={history.clear}
    />
  );

  const handleStop = async () => {
    await filly.stopRecording();
  };

  const handleDismiss = async () => {
    clearFillTimeouts();
    setPendingResult(null);
    await filly.reset();
    setExpanded(false);
    setTranscriptMinimized(false);
    setEditingTranscript(false);
    setDraftTranscript("");
  };

  const handleEditTranscript = () => {
    setDraftTranscript(filly.result?.transcript ?? "");
    setEditingTranscript(true);
  };

  const handleCancelEditTranscript = () => {
    setEditingTranscript(false);
    setDraftTranscript("");
  };

  const handleRetryWithCorrectedTranscript = async () => {
    const corrected = draftTranscript.trim();
    if (!corrected) return;
    clearFillTimeouts();
    appliedRef.current = false;
    setEditingTranscript(false);
    await filly.retryStructuring(corrected);
  };

  const handleReprocess = async () => {
    clearFillTimeouts();
    appliedRef.current = false;
    setEditingTranscript(false);
    await filly.retryTranscription();
  };

  useEffect(() => clearFillTimeouts, [clearFillTimeouts]);

  // Lets the app-wide mount stay rendered while a session is in progress,
  // even after the form page is gone.
  useEffect(() => {
    onActiveChange?.(filly.status !== "idle");
  }, [filly.status, onActiveChange]);

  useEffect(() => {
    if (!pendingResult || !invoke) {
      setOpenFormIds(null);
      return;
    }
    let cancelled = false;
    const read = async () => {
      const result = await invoke("questionnaire.forms.list", {});
      if (cancelled || !result.ok) return;
      const ids = ((result.data ?? []) as ScribeFormSummary[]).map(
        (form) => form.questionnaire_id,
      );
      setOpenFormIds((current) =>
        current?.join() === ids.join() ? current : ids,
      );
    };
    void read();
    const timer = setInterval(read, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pendingResult, invoke]);

  // "ready" only for the patient, encounter and questionnaires the result
  // was recorded for.
  const startedFormIds = startedWithRef.current.formIds;
  const sameForms =
    !startedFormIds?.length ||
    (openFormIds !== null &&
      startedFormIds.every((id) => openFormIds.includes(id)));
  const pendingState = !pendingResult
    ? null
    : !invoke || !actions?.length
      ? "no_form"
      : startedWithRef.current.subject !== subject || !sameForms
        ? "other_form"
        : "ready";

  const noticeHasOpen = !!pendingState && pendingState !== "ready";
  const formUrl = startedWithRef.current.url;
  // Offered for the whole session, from anywhere except the form itself.
  const canGoBack = !!router && !!formUrl && pathname !== formUrl.split("?")[0];
  const goBackToForm = () => {
    if (router && formUrl) void router.navigate({ href: formUrl });
  };

  const handleApplyPending = () => {
    if (!pendingResult || pendingState !== "ready") return;
    const result = pendingResult;
    setPendingResult(null);
    void applyResults(result, true);
  };

  // Back on the form the result was recorded for: fill it right away.
  useEffect(() => {
    if (pendingState === "ready") handleApplyPending();
  }, [pendingState]);

  const duration = filly.duration;
  const mins = Math.floor(duration / 60);
  const secs = duration % 60;
  const timeStr = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  const avgBarLevel =
    barHeights.reduce((sum, h) => sum + h, 0) / Math.max(1, barHeights.length);

  // Idle state — floating pill FAB (bottom-right)
  if (filly.status === "idle") {
    // Filly is only offered once the user has enabled it from their
    // profile page. Whether they may use it at all is enforced separately
    // by the backend's can_use_filly permission check. Without an open form
    // there is nothing to fill, so the idle widget stays hidden.
    if (preference.isLoading || !preference.enabled || !invoke) {
      return null;
    }

    if (MASCOT_ENABLED) {
      return (
        <div
          ref={fabDrag.containerRef}
          className="filly-pop-in fixed right-4 bottom-2 z-40 flex flex-col items-end gap-3 sm:right-6 sm:bottom-4"
          style={fabDragStyle}
          onPointerDown={fabDrag.onPointerDown}
          onClickCapture={fabDrag.onClickCapture}
          onDoubleClick={fabDrag.resetPosition}
          onContextMenu={openMenuFromContextMenu}
          title={t("ai_filly")}
        >
          <LongPressIndicator progress={fabDrag.longPressProgress} twoStage />
          <div ref={micMenuRef} className="relative flex items-center gap-2">
            {micMenuOpen && (
              <FillySettingsMenu
                mic={mic}
                language={fillyLanguage}
                historyOpen={historyOpen}
                historyPanel={historyPanel}
                historyCount={history.sessions.length}
                onOpenHistory={() => setHistoryOpen(true)}
                onClose={() => setMicMenuOpen(false)}
                onUploadAudio={() => audioFileInputRef.current?.click()}
              />
            )}
            <input
              ref={audioFileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={handleAudioFileSelected}
            />
            {/* same 64px slot as the recording/paused orb below, so the
                character doesn't jump position or size once a session starts */}
            <div className="relative flex h-16 w-16 items-center justify-center">
              <FillyAvatar
                status="idle"
                size={75}
                interactive={!filly.isStarting}
                onClick={filly.isStarting ? undefined : handleStart}
                wakeSignal={wakeSignal}
                dizzySignal={fabDrag.dizzySignal}
                className="drop-shadow-lg"
              />
              {filly.isStarting && (
                <span
                  className="pointer-events-none absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow"
                  title={t("starting")}
                >
                  <Loader2 className="h-3 w-3 animate-spin text-primary-600" />
                </span>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={fabDrag.containerRef}
        className="filly-pop-in fixed right-4 bottom-2 z-40 flex flex-col items-end gap-3 sm:right-6 sm:bottom-4"
        style={fabDragStyle}
        onPointerDown={fabDrag.onPointerDown}
        onClickCapture={fabDrag.onClickCapture}
        onDoubleClick={fabDrag.resetPosition}
        onContextMenu={openMenuFromContextMenu}
        title={t("ai_filly")}
      >
        <LongPressIndicator progress={fabDrag.longPressProgress} />
        <div ref={micMenuRef} className="relative flex items-center gap-2">
          {micMenuOpen && (
            <FillySettingsMenu
              mic={mic}
              language={fillyLanguage}
              historyOpen={historyOpen}
              historyPanel={historyPanel}
              historyCount={history.sessions.length}
              onOpenHistory={() => setHistoryOpen(true)}
              onClose={() => setMicMenuOpen(false)}
              onUploadAudio={() => audioFileInputRef.current?.click()}
            />
          )}
          <button
            onClick={() => setMicMenuOpen((open) => !open)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-gray-500 shadow-lg transition-colors hover:bg-gray-50"
            title={t("microphone")}
            aria-label={t("microphone")}
          >
            <Settings2 className="h-4 w-4" />
          </button>
          <input
            ref={audioFileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={handleAudioFileSelected}
          />
          <button
            onClick={handleStart}
            disabled={filly.isStarting}
            className={cn(
              "group relative flex items-center gap-2 overflow-hidden rounded-full py-3 pr-5 pl-4 text-white shadow-lg transition-all",
              "bg-linear-to-br from-primary-600 via-primary-700 to-primary-800 shadow-primary-700/30",
              filly.isStarting
                ? "opacity-90"
                : "hover:shadow-xl hover:shadow-primary-700/40 hover:brightness-110 active:scale-95",
            )}
            title={filly.isStarting ? t("starting") : t("start_ai_filly")}
          >
            {/* soft rotating glow */}
            <span className="filly-spin-slow pointer-events-none absolute -inset-16 scale-150 rounded-full bg-[conic-gradient(from_0deg,transparent,rgba(255,255,255,0.35),transparent)] opacity-60" />
            <span className="relative flex h-6 w-6 items-center justify-center">
              {filly.isStarting ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Mic className="h-5 w-5" />
              )}
            </span>
            <span className="relative text-sm font-semibold">
              {filly.isStarting ? t("starting") : t("ai_filly")}
            </span>
            <Sparkles className="relative h-4 w-4 opacity-80" />
          </button>
        </div>
      </div>
    );
  }

  const transcript = liveTranscript || filly.result?.transcript || "";
  const showTranscript =
    transcript &&
    (filly.status === "processing" || filly.status === "completed");

  // Real processing progress, derived from actual API signals (not a timer):
  //  0 = transcribing audio  (recording ended, no transcript yet)
  //  1 = extracting details  (transcript received, structuring templates)
  //  2 = filling the form    (structured result received / completed)
  const processingStep = filly.status === "completed" ? 2 : transcript ? 1 : 0;

  // Compact / status views (recording, processing, completed, failed)
  if (!expanded) {
    return (
      <div
        ref={fabDrag.containerRef}
        className="filly-pop-in fixed right-4 bottom-2 z-9999 flex flex-col items-end gap-3 sm:right-6 sm:bottom-4"
        style={fabDragStyle}
        onPointerDown={fabDrag.onPointerDown}
        onClickCapture={fabDrag.onClickCapture}
        onDoubleClick={fabDrag.resetPosition}
      >
        <LongPressIndicator progress={fabDrag.longPressProgress} />
        {canGoBack &&
          (filly.status === "recording" || filly.status === "paused" ? (
            <button
              type="button"
              onClick={goBackToForm}
              title={t("filly_back_to_form")}
              aria-label={t("filly_back_to_form")}
              className="absolute right-full bottom-1 mr-1 flex items-center gap-1 rounded-full border border-primary-100 bg-primary-50 py-1 pr-2.5 pl-1.5 text-[11px] font-semibold text-primary-700 shadow-md transition-colors hover:bg-primary-100"
            >
              <ArrowLeft className="h-3 w-3" />
              {t("filly_form")}
            </button>
          ) : (
            !(showTranscript && !transcriptMinimized) && (
              <button
                type="button"
                onClick={goBackToForm}
                className="flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-primary-700 shadow-lg hover:bg-primary-50"
              >
                <ArrowLeft className="h-3 w-3" />
                {t("filly_back_to_form")}
              </button>
            )
          ))}
        {/* Live transcript — collapsible, shown while processing/completed */}
        {showTranscript && !transcriptMinimized && (
          <div className="w-72 overflow-hidden rounded-2xl border border-gray-100 bg-white/95 shadow-xl backdrop-blur">
            <div className="flex items-center justify-between border-b border-gray-100 bg-linear-to-r from-primary-100 to-transparent px-3 py-2.5">
              <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-gray-500 uppercase">
                <FileText className="h-3 w-3" />
                {t("transcript")}
              </span>
              <div className="flex items-center gap-1">
                {filly.status === "completed" && (
                  <span className="text-[10px] font-semibold text-primary-700">
                    {t("filled_count", { n: filledCount })}
                  </span>
                )}
                <button
                  onClick={() => setTranscriptMinimized(true)}
                  className="rounded-md p-0.5 text-gray-400 hover:bg-gray-100"
                  title={t("minimize_transcript")}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <p className="max-h-28 sm:max-h-[50vh] overflow-y-auto px-3 py-2.5 text-xs leading-relaxed text-gray-600">
              {transcript}
            </p>
            {canGoBack && (
              <button
                type="button"
                onClick={goBackToForm}
                className="flex w-full items-center gap-1.5 border-t border-gray-100 px-3 py-2 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50"
              >
                <ArrowLeft className="h-3 w-3" />
                {t("filly_back_to_form")}
              </button>
            )}
          </div>
        )}

        {/* PROCESSING — text above orb, no card */}
        {filly.status === "processing" && (
          <div className="flex flex-col items-center gap-2">
            <p className="filly-shimmer-text text-xs font-medium">
              {t(PROCESSING_STEPS[processingStep])}
            </p>
            {MASCOT_ENABLED ? (
              <FillyAvatar status="processing" size={75} interactive={false} />
            ) : (
              <AiPulse />
            )}
            {showTranscript && transcriptMinimized && (
              <button
                onClick={() => setTranscriptMinimized(false)}
                className="flex items-center gap-1 text-[10px] font-medium text-primary-600 hover:text-primary-800"
              >
                <FileText className="h-2.5 w-2.5" />
                {t("show_transcript")}
              </button>
            )}
          </div>
        )}

        {/* RECORDING — same size/position as processing orb for seamless transition */}
        {filly.status === "recording" &&
          (MASCOT_ENABLED ? (
            <div className="flex flex-col items-center">
              {/* timer + pause button inline */}
              <div className="flex items-center gap-1.5">
                <span className="filly-shimmer-text text-xs font-medium">
                  {timeStr}
                </span>
                <button
                  onClick={filly.pauseRecording}
                  className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-100 text-gray-500 transition-colors hover:bg-gray-200"
                  title={t("pause")}
                >
                  <Pause className="h-2.5 w-2.5" />
                </button>
              </div>
              <button
                onClick={handleStop}
                onMouseEnter={() => setStopHover(true)}
                onMouseLeave={() => setStopHover(false)}
                title={t("stop_and_process")}
                className="relative flex h-16 w-16 items-center justify-center rounded-full transition-transform active:scale-95"
              >
                <FillyAvatar
                  status={stopHover ? "failed" : "recording"}
                  audioLevel={avgBarLevel}
                  size={75}
                  interactive={false}
                />
                <span className="pointer-events-none absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full bg-red-400 shadow">
                  <Square className="h-3 w-3 text-white" />
                </span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 pr-4">
              {/* timer + pause button inline */}
              <div className="flex items-center gap-1.5">
                <span className="filly-shimmer-text text-xs font-medium">
                  {timeStr}
                </span>
                <button
                  onClick={filly.pauseRecording}
                  className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-100 text-gray-500 transition-colors hover:bg-gray-200"
                  title={t("pause")}
                >
                  <Pause className="h-2.5 w-2.5" />
                </button>
              </div>
              <button
                onClick={handleStop}
                title={t("stop_and_process")}
                className="group relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-linear-to-br from-primary-600 via-primary-700 to-primary-800 shadow-lg shadow-primary-700/40 transition-all active:scale-95 hover:shadow-xl hover:shadow-primary-700/50 opacity-85 hover:opacity-100"
              >
                {/* rotating conic glow */}
                <span className="filly-spin-slow pointer-events-none absolute -inset-10 rounded-full bg-[conic-gradient(from_0deg,transparent,rgba(255,255,255,0.3),transparent)] opacity-50" />
                {/* live audio bars — height driven by Web Audio AnalyserNode */}
                <span className="relative flex h-6 items-center gap-0.5 transition-opacity group-hover:opacity-0">
                  {barHeights.map((h, i) => (
                    <span
                      key={i}
                      className="w-0.5 rounded-full bg-white/90 transition-[height] duration-75"
                      style={{ height: `${h * 100}%` }}
                    />
                  ))}
                </span>
                {/* stop icon on hover */}
                <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
                  <Square className="h-5 w-5 text-white" />
                </span>
              </button>
            </div>
          ))}

        {/* PAUSED — resume near timer; stop on orb hover */}
        {filly.status === "paused" &&
          (MASCOT_ENABLED ? (
            <div className="flex flex-col items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-amber-500">
                  {timeStr}
                </span>
                <button
                  onClick={filly.resumeRecording}
                  className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-600 text-white transition-colors hover:bg-primary-700 opacity-90"
                  title={t("resume")}
                >
                  <Play className="h-2.5 w-2.5" />
                </button>
              </div>
              <button
                onClick={handleStop}
                onMouseEnter={() => setStopHover(true)}
                onMouseLeave={() => setStopHover(false)}
                title={t("stop_and_process")}
                className="relative flex h-16 w-16 items-center justify-center rounded-full transition-transform active:scale-95"
              >
                <FillyAvatar
                  status={stopHover ? "failed" : "paused"}
                  size={75}
                  interactive={false}
                />
                <span className="pointer-events-none absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full bg-red-400 shadow">
                  <Square className="h-3 w-3 text-white" />
                </span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 pr-4">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-amber-500">
                  {timeStr}
                </span>
                <button
                  onClick={filly.resumeRecording}
                  className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-600 text-white transition-colors hover:bg-primary-700 opacity-90"
                  title={t("resume")}
                >
                  <Play className="h-2.5 w-2.5" />
                </button>
              </div>
              <button
                onClick={handleStop}
                title={t("stop_and_process")}
                className="group relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-linear-to-br from-primary-600 via-primary-700 to-primary-800 opacity-85 shadow-lg shadow-primary-700/30 transition-all hover:opacity-100 active:scale-95"
              >
                <Pause className="relative h-6 w-6 text-white transition-opacity group-hover:opacity-0" />
                <Square className="absolute h-5 w-5 text-white opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            </div>
          ))}

        {/* COMPLETED — success pill */}
        {filly.status === "completed" &&
          (MASCOT_ENABLED ? (
            <div className="flex flex-col items-start">
              <FillyAvatar
                status="completed"
                size={55}
                interactive={false}
                className="-mb-3 ml-1 drop-shadow-lg"
              />
              <div className="flex items-center gap-2 rounded-full border border-primary-100 bg-white py-2 pr-2 pl-4 shadow-xl">
                <span className="text-sm font-semibold text-primary-800">
                  {t("filled_count", { n: filledCount })}
                </span>
                <button
                  onClick={() => setExpanded(true)}
                  className="rounded-full px-3 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100"
                >
                  {t("view")}
                </button>
                <button
                  onClick={handleDismiss}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100"
                  title={t("dismiss")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-full border border-primary-100 bg-white py-2 pr-2 pl-3 shadow-xl">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-600 text-white">
                <CheckCircle2 className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold text-primary-800">
                {t("filled_count", { n: filledCount })}
              </span>
              <button
                onClick={() => setExpanded(true)}
                className="rounded-full px-3 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100"
              >
                {t("view")}
              </button>
              <button
                onClick={handleDismiss}
                className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100"
                title={t("dismiss")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}

        {/* FAILED — error pill */}
        {filly.status === "failed" &&
          (MASCOT_ENABLED ? (
            <div className="flex flex-col items-start">
              <FillyAvatar
                status="failed"
                size={55}
                interactive={false}
                className="-mb-3 ml-1 drop-shadow-lg"
              />
              <div className="flex items-center gap-2 rounded-full border border-red-100 bg-white py-2 pr-2 pl-4 shadow-xl">
                <span className="text-sm font-medium text-red-600">
                  {t("failed")}
                </span>
                <button
                  onClick={() => setExpanded(true)}
                  className="rounded-full px-3 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100"
                >
                  {t("view")}
                </button>
                <button
                  onClick={handleDismiss}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100"
                  title={t("dismiss")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-full border border-red-100 bg-white py-2 pr-2 pl-3 shadow-xl">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-500" />
              <span className="text-sm font-medium text-red-600">
                {t("failed")}
              </span>
              <button
                onClick={() => setExpanded(true)}
                className="rounded-full px-3 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100"
              >
                {t("view")}
              </button>
              <button
                onClick={handleDismiss}
                className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100"
                title={t("dismiss")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
      </div>
    );
  }

  // Expanded view — show transcript & results
  return (
    <>
      <div
        ref={fabDrag.containerRef}
        className="filly-pop-in fixed right-4 bottom-2 z-9999 w-80 sm:right-6 sm:bottom-4"
        style={fabDragStyle}
      >
        {MASCOT_ENABLED && (
          <LongPressIndicator progress={fabDrag.longPressProgress} />
        )}
        {/* Filly peeks over the top edge of the card, box layered in front */}
        {MASCOT_ENABLED && (
          <div className="relative z-10 flex justify-end">
            <FillyAvatar
              status={filly.status}
              size={64}
              interactive={false}
              className="-mb-5 drop-shadow-lg"
            />
          </div>
        )}
        <div className="relative overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl">
          {!MASCOT_ENABLED && (
            <LongPressIndicator progress={fabDrag.longPressProgress} />
          )}
          {/* Header */}
          <div
            className={cn(
              "flex items-center justify-between border-b border-gray-100 bg-linear-to-r from-primary-100 to-transparent px-3 py-2.5",
              MASCOT_ENABLED && "pt-5",
            )}
            onPointerDown={fabDrag.onPointerDown}
            onClickCapture={fabDrag.onClickCapture}
            onDoubleClick={fabDrag.resetPosition}
          >
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full text-white",
                  filly.status === "failed" ? "bg-red-600" : "bg-primary-600",
                )}
              >
                {filly.status === "failed" ? (
                  <XCircle className="h-3.5 w-3.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
              </span>
              <span
                className={cn(
                  "text-xs font-semibold",
                  filly.status === "failed" ? "text-red-600" : "text-gray-700",
                )}
              >
                {filly.status === "failed"
                  ? t("failed")
                  : t("fields_filled", { n: filledCount })}
              </span>
              {!editingTranscript && filly.status !== "processing" && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={handleReprocess}
                    className="flex items-center gap-1 text-[10px] font-medium text-gray-500 hover:text-gray-700"
                    title={t("reprocess")}
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                    {t("reprocess")}
                  </Button>
                </div>
              )}
            </div>
            <button
              onClick={() => {
                setExpanded(false);
                setTranscriptMinimized(true);
              }}
              className="rounded p-1 text-gray-400 hover:bg-gray-100"
              title={t("minimize")}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Transcript */}
          <div className="max-h-60 overflow-y-auto p-3">
            {filly.result?.transcript && (
              <div className="mb-3">
                <div className="flex items-center justify-between">
                  <span className="flex gap-3 text-[10px] font-medium text-gray-400 uppercase">
                    {t("transcript")}
                  </span>
                  {!editingTranscript && filly.status !== "processing" && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleEditTranscript}
                        className="flex items-center gap-1 text-[10px] font-medium text-gray-500 hover:text-gray-700"
                        title={t("edit_transcript")}
                      >
                        <Pencil className="h-2.5 w-2.5" />
                        {t("edit")}
                      </button>
                    </div>
                  )}
                </div>
                {filly.status === "processing" ? (
                  <div className="mt-1 flex items-center gap-2 text-xs text-gray-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t("retrying")}
                  </div>
                ) : (
                  <p className="mt-1 text-xs leading-relaxed text-gray-600">
                    {filly.result.transcript}
                  </p>
                )}
              </div>
            )}

            {noticeHasOpen && (
              <div className="mb-3 rounded-lg bg-amber-50 px-2.5 py-2">
                <p className="text-xs text-amber-800">
                  {pendingState === "no_form"
                    ? t("filly_open_form_to_fill")
                    : t("filly_other_form_notice")}
                </p>
                {startedWithRef.current.url && (
                  <button
                    type="button"
                    onClick={goBackToForm}
                    className="mt-1.5 flex items-center gap-1 rounded-full bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-700"
                  >
                    <ArrowRight className="h-2.5 w-2.5" />
                    {t("filly_open_form")}
                  </button>
                )}
              </div>
            )}

            {filly.result?.structuredData && !pendingState && (
              <div>
                <span className="text-[10px] font-medium text-gray-400 uppercase">
                  {t("extracted_values")}
                </span>
                <div className="mt-1 space-y-1">
                  {isResolvingFields ? (
                    <div className="flex items-center justify-center py-2">
                      <p className="text-xs text-gray-400">
                        {t("filly_is_resolving_fields")}
                      </p>
                      <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
                    </div>
                  ) : appliedFields.length === 0 ? (
                    <p className="text-xs text-gray-400">
                      {t("no_matching_fields")}
                    </p>
                  ) : (
                    appliedFields.map((field, i) =>
                      field.needsConfirmation ? (
                        <div
                          key={`${field.linkId}-${i}`}
                          className="rounded bg-amber-50 px-2 py-1.5"
                        >
                          <p className="text-xs font-medium text-gray-700">
                            {field.label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-gray-500">
                            {t("already_answered")}:{" "}
                            <span className="font-medium text-gray-700">
                              {field.existingValue}
                            </span>
                          </p>
                          <p className="text-[11px] text-gray-500">
                            {t("new_value")}:{" "}
                            <span className="font-medium text-gray-900">
                              {field.matchedValues?.length
                                ? field.matchedValues.join(", ")
                                : field.matchedValue}
                            </span>
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleConfirmReplace(i)}
                              className="flex items-center gap-1 rounded-full bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-700"
                            >
                              <ArrowRightLeft className="h-2.5 w-2.5" />
                              {t("replace")}
                            </button>
                            {(!!field.matchedValues?.length ||
                              ((field.questionType === "string" ||
                                field.questionType === "text") &&
                                typeof field.matchedValue === "string")) && (
                              <button
                                type="button"
                                onClick={() => handleKeepBoth(i)}
                                className="flex items-center gap-1 rounded-full bg-primary-100 px-2.5 py-1 text-[11px] font-semibold text-primary-700 hover:bg-primary-200"
                              >
                                <Combine className="h-2.5 w-2.5" />
                                {t("keep_both")}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleKeepExisting(i)}
                              className="flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:bg-gray-200"
                            >
                              <Check className="h-2.5 w-2.5" />
                              {t("keep_existing")}
                            </button>
                          </div>
                        </div>
                      ) : field.keptExisting ? (
                        <div
                          key={`${field.linkId}-${i}`}
                          className="flex items-center justify-between rounded bg-gray-50 px-2 py-1"
                        >
                          <span className="text-xs text-gray-500 mr-5">
                            {field.label}
                          </span>
                          <span className="text-xs text-gray-400 italic">
                            {t("kept_existing_answer")}
                          </span>
                        </div>
                      ) : (
                        <button
                          key={`${field.linkId}-${i}`}
                          type="button"
                          onClick={() =>
                            highlightFieldByLabel(field.label, !!field.error)
                          }
                          title={t("go_to_field")}
                          className={cn(
                            "flex w-full items-center justify-between rounded px-2 py-1 text-left transition-colors",
                            field.error
                              ? "bg-amber-50 hover:bg-amber-100"
                              : "bg-gray-50 hover:bg-gray-100",
                          )}
                        >
                          <span className="text-xs text-gray-500 mr-5">
                            {field.label}
                          </span>
                          {field.error ? (
                            <span className="text-xs font-medium text-amber-700">
                              {field.error}
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-gray-900">
                              {field.structuredEntries
                                ? t("n_filled", {
                                    n: field.structuredNewCount ?? 0,
                                  })
                                : field.matchedValues?.length
                                  ? field.matchedValues.join(", ")
                                  : (field.matchedValue ??
                                    t("n_filled", { n: 1 }))}
                              {field.matchedNote && (
                                <span className="ml-1 font-normal text-gray-500">
                                  ({field.matchedNote})
                                </span>
                              )}
                            </span>
                          )}
                        </button>
                      ),
                    )
                  )}
                </div>
              </div>
            )}

            {filly.error && (
              <p className="text-xs text-red-500 mt-1.5">{filly.error}</p>
            )}
          </div>

          {/* Footer */}
          <div className="space-y-1.5 border-t border-gray-100 px-3 py-2">
            {canGoBack && !noticeHasOpen && (
              <button
                type="button"
                onClick={goBackToForm}
                className="flex w-full items-center justify-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"
              >
                <ArrowLeft className="h-3 w-3" />
                {t("filly_back_to_form")}
              </button>
            )}
            <button
              onClick={handleDismiss}
              className="w-full rounded-md bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200"
            >
              {filly.status === "failed" ? t("close") : t("done")}
            </button>
          </div>
        </div>
      </div>

      {editingTranscript && (
        <div className="fixed inset-0 z-10000 flex items-center justify-center bg-black/40 p-4">
          <div className="flex w-full max-w-[32rem] min-w-0 flex-col rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 bg-linear-to-r from-primary-100 to-transparent rounded-t-2xl">
              <span className="text-sm font-semibold text-gray-700">
                {t("edit_transcript")}
              </span>
              <button
                onClick={handleCancelEditTranscript}
                className="rounded p-1 text-gray-400 hover:bg-gray-100"
                title={t("cancel")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              value={draftTranscript}
              onChange={(e) => setDraftTranscript(e.target.value)}
              rows={10}
              autoFocus
              className="m-4 min-w-0 resize-y rounded-md border border-gray-200 p-3 text-base md:text-sm leading-relaxed text-gray-700 ring-primary-400 focus:border-primary-400 focus:outline-hidden"
            />
            <div className="flex justify-end gap-2 border-t border-gray-100 px-4 py-3">
              <button
                onClick={handleCancelEditTranscript}
                className="rounded-md px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100"
              >
                {t("cancel")}
              </button>
              <button
                onClick={handleRetryWithCorrectedTranscript}
                disabled={!draftTranscript.trim()}
                className="flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                {t("retry")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// --- AI animation sub-components ---

/** Premium AI processing indicator — two counter-rotating gradient arc
 *  "comets" around a glowing core. No dependencies, care green palette. */
function AiPulse() {
  return (
    <div className="relative flex h-20 w-20 items-center justify-center">
      {/* ambient glow */}
      <span className="filly-glow absolute h-14 w-14 rounded-full bg-primary-400/40 blur-xl" />

      {/* outer arc — slow clockwise comet */}
      <svg
        className="filly-spin-slow absolute inset-0 h-full w-full"
        viewBox="0 0 80 80"
        fill="none"
      >
        <defs>
          <linearGradient
            id="filly-arc-outer"
            gradientUnits="userSpaceOnUse"
            x1="4"
            y1="40"
            x2="76"
            y2="40"
          >
            <stop offset="0%" stopColor="#31c48d" stopOpacity="0" />
            <stop offset="100%" stopColor="#0d9f6e" stopOpacity="0.9" />
          </linearGradient>
        </defs>
        <circle
          cx="40"
          cy="40"
          r="36"
          stroke="url(#filly-arc-outer)"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray="158 68"
        />
      </svg>

      {/* inner arc — faster counter-clockwise comet */}
      <svg
        className="absolute inset-2 h-[calc(100%-1rem)] w-[calc(100%-1rem)]"
        style={{ animation: "filly-spin 2.6s linear infinite reverse" }}
        viewBox="0 0 64 64"
        fill="none"
      >
        <defs>
          <linearGradient
            id="filly-arc-inner"
            gradientUnits="userSpaceOnUse"
            x1="4"
            y1="32"
            x2="60"
            y2="32"
          >
            <stop offset="0%" stopColor="#84e1bc" stopOpacity="0" />
            <stop offset="100%" stopColor="#84e1bc" stopOpacity="0.85" />
          </linearGradient>
        </defs>
        <circle
          cx="32"
          cy="32"
          r="28"
          stroke="url(#filly-arc-inner)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="110 66"
        />
      </svg>

      {/* blinking blurry star core */}
      <div className="relative z-10 flex h-8 w-8 items-center justify-center">
        {/* soft glow behind the star */}
        <span className="filly-orb absolute h-8 w-8 rounded-full bg-primary-400/50 blur-md" />
        <Sparkles className="filly-star-blink relative h-5 w-5 text-white drop-shadow-[0_0_6px_#31c48d]" />
      </div>
    </div>
  );
}

// --- Form fill utilities ---

function findQuestionContainerByLabel(label: string): HTMLElement | null {
  const trimmed = label.trim();
  if (!trimmed) return null;

  const nodes = document.querySelectorAll<HTMLElement>("[data-question-id]");
  let target: HTMLElement | null = null;
  for (const node of nodes) {
    const text = node.textContent;
    if (!text?.includes(trimmed)) continue;
    if (!target || text.length < (target.textContent?.length ?? Infinity)) {
      target = node;
    }
  }
  return target;
}

function highlightFieldByLabel(label: string, isError = false): void {
  const target = findQuestionContainerByLabel(label);
  if (!target) return;

  const HIGHLIGHT_CLASS = isError ? "filly-highlight-error" : "filly-highlight";
  target.classList.remove("filly-highlight", "filly-highlight-error");
  void target.offsetWidth;
  target.classList.add(HIGHLIGHT_CLASS);
  target.scrollIntoView({ behavior: "smooth", block: "center" });

  setTimeout(() => target.classList.remove(HIGHLIGHT_CLASS), 2000);
}

function expandServiceRequestRows(
  label: string,
  structuredValue: unknown,
): void {
  if (!Array.isArray(structuredValue) || !structuredValue.length) return;

  setTimeout(() => {
    const container = findQuestionContainerByLabel(label);
    if (!container) return;

    for (const item of structuredValue) {
      const sr = (item as Record<string, unknown> | null)?.service_request as
        Record<string, unknown> | undefined;
      const title = typeof sr?.title === "string" ? sr.title : undefined;
      const hasExtraDetails = !!(
        sr?.body_site ||
        (typeof sr?.patient_instruction === "string" &&
          sr.patient_instruction.trim()) ||
        (typeof sr?.note === "string" && sr.note.trim())
      );
      if (!title || !hasExtraDetails) continue;

      const trigger = Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          '[data-slot="collapsible-trigger"][data-state="closed"]',
        ),
      ).find((btn) => btn.textContent?.includes(title));
      trigger?.click();
    }
  }, 100);
}

// expand the medication request advanced fields if any of the dosage instructions have additional instructions,
// site, route, or method specified
function revealMedicationAdvancedFields(
  label: string,
  structuredValue: unknown,
): void {
  if (!Array.isArray(structuredValue) || !structuredValue.length) return;

  const hasAdvancedData = structuredValue.some((medication) => {
    const dosageInstruction = (medication as Record<string, unknown> | null)
      ?.dosage_instruction;
    if (!Array.isArray(dosageInstruction)) return false;
    return dosageInstruction.some((di: Record<string, unknown>) => {
      const additionalInstruction = di?.additional_instruction;
      return (
        (Array.isArray(additionalInstruction) &&
          additionalInstruction.length > 0) ||
        !!di?.site ||
        !!di?.route ||
        !!di?.method
      );
    });
  });
  if (!hasAdvancedData) return;

  setTimeout(() => {
    const container = findQuestionContainerByLabel(label);
    const toggle = (container ?? document).querySelector<HTMLElement>(
      '[title="Show Advanced Fields"]',
    );
    toggle?.click();
  }, 100);
}

export default FillyController;
