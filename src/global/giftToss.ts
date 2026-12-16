/**
 * Little wrapped gifts that Filly tosses onto the page. They arc out, bounce
 * where they land, wait a while to be clicked, then fade. Clicking one pops
 * it open with a short message.
 *
 * Gifts live in their own fixed layer on <body>: Filly's root is moved with a
 * CSS transform, which would make it the containing block for fixed children.
 */
import { GIFT_LAYER_ATTR } from "@/global/globalStyles";

const GIFT_SIZE = 28;
const GRAVITY = 1500; // px / s²
const MAX_GIFTS = 14;
const REST_MS = 6000;
const FADE_MS = 600;
const NOTE_MS = 2600;
const COLOURS = [
  ["#c62828", "#fde68a"],
  ["#15803d", "#fecaca"],
  ["#d97706", "#fef3c7"],
  ["#1d4ed8", "#fde68a"],
  ["#be185d", "#f0fdf4"],
] as const;

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export interface GiftLayer {
  /** Toss `count` gifts from `from` (Filly's on-screen box). */
  toss(from: DOMRect, count: number): void;
  /** Remove every gift at once (e.g. when Filly hides). */
  clear(): void;
  destroy(): void;
}

/**
 * `noteFor` gives the text shown when a gift is opened; `label` names a gift
 * for screen readers.
 */
export function createGiftLayer(
  noteFor: () => string,
  label: () => string,
): GiftLayer {
  const layer = document.createElement("div");
  layer.setAttribute(GIFT_LAYER_ATTR, "");
  document.body.appendChild(layer);

  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  };

  const remove = (gift: HTMLElement) => {
    if (!gift.isConnected || gift.dataset.leaving) return;
    gift.dataset.leaving = "1";
    gift
      .animate(
        [
          { opacity: 1 },
          { opacity: 0, transform: `${gift.style.transform} scale(0.6)` },
        ],
        {
          duration: FADE_MS,
          easing: "ease-in",
        },
      )
      .finished.then(
        () => gift.remove(),
        () => gift.remove(),
      );
  };

  const open = (gift: HTMLElement) => {
    if (gift.dataset.leaving) return;
    gift.dataset.leaving = "1";
    const rect = gift.getBoundingClientRect();
    const note = document.createElement("div");
    note.className = "gf-gift-note";
    note.textContent = noteFor();
    const centred = rect.left + rect.width / 2 - 110;
    note.style.left = `${Math.max(8, Math.min(centred, window.innerWidth - 228))}px`;
    note.style.top = `${Math.max(8, rect.top - 64)}px`;
    layer.appendChild(note);
    gift
      .animate(
        [
          { transform: gift.style.transform, opacity: 1 },
          {
            transform: `${gift.style.transform} scale(1.6) rotate(18deg)`,
            opacity: 0,
          },
        ],
        { duration: 380, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      )
      .finished.then(
        () => gift.remove(),
        () => gift.remove(),
      );
    later(() => note.remove(), NOTE_MS);
  };

  const tossOne = (from: DOMRect, index: number) => {
    const [box, ribbon] = COLOURS[Math.floor(Math.random() * COLOURS.length)];
    const gift = document.createElement("button");
    gift.type = "button";
    gift.className = "gf-gift";
    gift.setAttribute("aria-label", label());
    gift.style.setProperty("--gf-box", box);
    gift.style.setProperty("--gf-ribbon", ribbon);

    // Start at Filly's hands, throw toward the roomier side of the screen.
    const x0 = from.left + from.width / 2 - GIFT_SIZE / 2;
    const y0 = from.top + from.height * 0.45 - GIFT_SIZE / 2;
    const towardLeft = from.left + from.width / 2 > window.innerWidth / 2;
    const vx = (towardLeft ? -1 : 1) * rand(110, 340) + rand(-60, 60);
    const vy = -rand(420, 640);
    // Never above the throw point, or the landing equation has no solution.
    const ground = Math.max(
      y0,
      Math.min(
        window.innerHeight - GIFT_SIZE - 6,
        from.bottom - GIFT_SIZE + rand(-6, 36),
      ),
    );
    // Time to land: y0 + vy t + g t²/2 = ground.
    const a = GRAVITY / 2;
    const c = y0 - ground;
    const tLand = (-vy + Math.sqrt(vy * vy - 4 * a * c)) / (2 * a);
    const spin = rand(-540, 540);

    const xAt = (t: number) =>
      Math.min(Math.max(4, x0 + vx * t), window.innerWidth - GIFT_SIZE - 4);
    const frames: Keyframe[] = [];
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const t = (tLand * i) / steps;
      const x = xAt(t);
      const y = y0 + vy * t + a * t * t;
      frames.push({
        transform: `translate(${x}px, ${y}px) rotate(${(spin * i) / steps}deg)`,
        offset: (i / steps) * 0.82,
      });
    }
    const landX = xAt(tLand);
    const restAngle = Math.round(spin / 90) * 90 + rand(-12, 12);
    const rest = `translate(${landX}px, ${ground}px) rotate(${restAngle}deg)`;
    frames.push({
      transform: `translate(${landX}px, ${ground - 14}px) rotate(${restAngle}deg)`,
      offset: 0.91,
    });
    frames.push({ transform: rest, offset: 1 });

    gift.style.transform = rest;
    gift.addEventListener("click", () => open(gift));
    layer.appendChild(gift);
    gift.animate(frames, {
      duration: (tLand / 0.82) * 1000,
      delay: index * 120,
      easing: "linear",
      fill: "backwards",
    });
    later(() => remove(gift), REST_MS + index * 120 + tLand * 1000);
  };

  return {
    toss(from, count) {
      const room = MAX_GIFTS - layer.querySelectorAll(".gf-gift").length;
      for (let i = 0; i < Math.min(count, room); i++) tossOne(from, i);
    },
    clear() {
      layer.replaceChildren();
    },
    destroy() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      layer.remove();
    },
  };
}
