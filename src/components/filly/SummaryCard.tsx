import { X } from "lucide-react";
import { type PointerEvent, useRef, useState } from "react";

import { RichAnswer } from "@/components/filly/RichAnswer";

import { useTranslation } from "@/hooks/useTranslation";

const MARGIN = 8;
/** Where the card was last put, so the next one opens there. */
let remembered: { x: number; y: number } | null = null;

/**
 * An answer card of its own on the page, not tied to Filly: it opens at the top
 * right and is moved by its grip, and the next card opens where it was left.
 */
export function SummaryCard({
  text,
  onClose,
}: {
  text: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const card = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(remembered);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    drag.current = {
      dx: event.clientX - box.left,
      dy: event.clientY - box.top,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    const box = card.current?.getBoundingClientRect();
    if (!start || !box) return;
    setPosition({
      x: Math.min(
        Math.max(event.clientX - start.dx, MARGIN),
        window.innerWidth - box.width - MARGIN,
      ),
      y: Math.min(
        Math.max(event.clientY - start.dy, MARGIN),
        window.innerHeight - 48,
      ),
    });
  };

  const onUp = () => {
    drag.current = null;
    remembered = position;
  };

  return (
    <div
      ref={card}
      className="filly-pop-in group fixed z-9999 w-[22rem] max-w-[calc(100vw-2rem)]"
      style={
        position
          ? { left: position.x, top: position.y }
          : { right: 24, top: 80 }
      }
    >
      <div className="rounded-3xl bg-white shadow-[0_20px_50px_rgba(15,23,42,0.2)] ring-1 ring-black/5">
        <div
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          className="flex h-5 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
        >
          <span className="h-1 w-8 rounded-full bg-gray-200" />
        </div>
        <div
          role="status"
          aria-live="polite"
          className="max-h-[65vh] overflow-y-auto px-4 pb-4"
        >
          <RichAnswer text={text} />
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("dismiss")}
        className="absolute -top-2 -left-2 hidden size-5 items-center justify-center rounded-full bg-gray-900 text-white group-focus-within:flex group-hover:flex"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
