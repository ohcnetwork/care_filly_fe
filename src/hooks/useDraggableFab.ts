import {
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  FAB_POSITION_RESET_EVENT,
  fabPositionStorageKey,
  loadStoredFabOffset,
  resolveCurrentUserId,
} from "@/lib/fab-position";

const DRAG_THRESHOLD_PX = 4;
const VIEWPORT_MARGIN_PX = 5;
const LONG_PRESS_RESET_MS = 2000;
const LONG_PRESS_OPEN_MENU_MS = 1000;
const DIZZY_DRAG_SPEED_THRESHOLD = 1.0;

export interface FabPlace {
  horizontal?: "left" | "center" | "right";
  vertical?: "top" | "middle" | "bottom";
}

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
export function useDraggableFab(mascotEnabled: boolean) {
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

  /** Moves the widget to a side of the screen, as if it had been dragged there. */
  const moveTo = useCallback((place: FabPlace) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setOffset((current) => {
      const margin = 24;
      let left = rect.left;
      let top = rect.top;
      if (place.horizontal === "left") left = margin;
      if (place.horizontal === "right") {
        left = window.innerWidth - rect.width - margin;
      }
      if (place.horizontal === "center") {
        left = (window.innerWidth - rect.width) / 2;
      }
      if (place.vertical === "top") top = margin;
      if (place.vertical === "bottom") {
        top = window.innerHeight - rect.height - margin;
      }
      if (place.vertical === "middle") {
        top = (window.innerHeight - rect.height) / 2;
      }
      const clamped = clampRectToViewport({
        left,
        top,
        width: rect.width,
        height: rect.height,
      });
      const next = {
        x: current.x + (clamped.left - rect.left),
        y: current.y + (clamped.top - rect.top),
      };
      try {
        localStorage.setItem(
          fabPositionStorageKey(userIdRef.current),
          JSON.stringify(next),
        );
      } catch {
        // ignore storage errors (private mode, quota, etc.)
      }
      return next;
    });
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
    moveTo,
  };
}
