/**
 * Little wrapped gifts that Filly tosses onto the page. They arc out, land,
 * and can be played with: brushing the mouse into one shoves it along the
 * ground, and pressing one lets you carry it and throw it. Untouched gifts
 * fade after a while.
 *
 * Gifts live in their own fixed layer on <body>: Filly's root is moved with a
 * CSS transform, which would make it the containing block for fixed children.
 */
import { GIFT_CURSOR_ATTR, GIFT_LAYER_ATTR } from "@/global/globalStyles";

const GIFT_SIZE = 28;
const GRAVITY = 1500; // px / s²
const MAX_GIFTS = 14;
const REST_MS = 6000;
const FADE_MS = 600;
const EDGE_PX = 4;
/** How far a press has to travel before it counts as a drag, not a click. */
const DRAG_PX = 6;
/** Pointer speed (px/ms) needed to shove a gift, and how hard it is shoved. */
const PUSH_SPEED = 0.1;
const PUSH_GAIN = 900;
const PUSH_HOP = 160;
const MAX_SPEED = 2200; // px / s
/** How long the mitten cursor stays after the last touch of a gift. */
const MITTEN_LINGER_MS = 3000;
/** Ground friction (per second, exponential) and bounce energy kept. */
const FRICTION = 5;
const BOUNCE = 0.35;
const WALL_BOUNCE = 0.6;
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

/** Where gifts come to rest: the bottom of the window. */
function floorY() {
  return window.innerHeight - GIFT_SIZE - 6;
}

function clampSpeed(v: number) {
  return Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v));
}

interface Gift {
  el: HTMLDivElement;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  /** False while the toss animation still owns the transform. */
  live: boolean;
  held: { id: number; dx: number; dy: number; x: number; y: number } | null;
  dragged: boolean;
  lastPush: number;
  fade: ReturnType<typeof setTimeout> | null;
}

export interface GiftLayer {
  /** Toss up to `count` gifts from `from` (Filly's box); returns how many. */
  toss(from: DOMRect, count: number): number;
  /** Remove every gift at once (e.g. when Filly hides). */
  clear(): void;
  destroy(): void;
}

export function createGiftLayer(): GiftLayer {
  const layer = document.createElement("div");
  layer.setAttribute(GIFT_LAYER_ATTR, "");
  document.body.appendChild(layer);

  const gifts = new Map<HTMLElement, Gift>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  };

  // ── mitten cursor ─────────────────────────────────────────────────────────
  const root = document.documentElement;
  let mittenTimer: ReturnType<typeof setTimeout> | null = null;
  const holding = () => [...gifts.values()].some((g) => g.held);
  const dropMitten = () => {
    if (mittenTimer) clearTimeout(mittenTimer);
    mittenTimer = null;
    root.removeAttribute(GIFT_CURSOR_ATTR);
  };
  const touchMitten = () => {
    if (!holding()) root.setAttribute(GIFT_CURSOR_ATTR, "open");
    if (mittenTimer) clearTimeout(mittenTimer);
    mittenTimer = setTimeout(() => {
      if (!holding()) dropMitten();
    }, MITTEN_LINGER_MS);
  };

  const place = (g: Gift) => {
    g.el.style.transform = `translate(${g.x}px, ${g.y}px) rotate(${g.angle}deg)`;
  };

  const fadeOut = (g: Gift) => {
    gifts.delete(g.el);
    g.el.style.pointerEvents = "none";
    g.el
      .animate(
        [
          { opacity: 1 },
          { opacity: 0, transform: `${g.el.style.transform} scale(0.6)` },
        ],
        { duration: FADE_MS, easing: "ease-in" },
      )
      .finished.then(
        () => g.el.remove(),
        () => g.el.remove(),
      );
  };

  const restartFade = (g: Gift, extraMs = 0) => {
    if (g.fade) {
      clearTimeout(g.fade);
      timers.delete(g.fade);
    }
    g.fade = later(() => {
      if (g.held) restartFade(g);
      else fadeOut(g);
    }, REST_MS + extraMs);
  };

  /** Take the gift over from its toss animation, wherever it is right now. */
  const goLive = (g: Gift) => {
    if (g.live) return;
    const at = new DOMMatrixReadOnly(getComputedStyle(g.el).transform);
    for (const animation of g.el.getAnimations()) animation.cancel();
    g.x = at.m41;
    g.y = at.m42;
    g.angle = (Math.atan2(at.m12, at.m11) * 180) / Math.PI;
    g.vx = g.vy = 0;
    g.live = true;
  };

  // ── physics loop: runs only while some gift is moving or held ────────────
  let frame = 0;
  let last = 0;

  /** Advance one gift; returns whether it is still moving. */
  const step = (g: Gift, dt: number): boolean => {
    if (g.held) return true;
    const maxX = window.innerWidth - GIFT_SIZE - EDGE_PX;
    const ground = floorY();
    g.vy += GRAVITY * dt;
    g.x += g.vx * dt;
    g.y += g.vy * dt;
    if (g.x < EDGE_PX || g.x > maxX) {
      g.x = Math.max(EDGE_PX, Math.min(maxX, g.x));
      g.vx = -g.vx * WALL_BOUNCE;
    }
    if (g.y < EDGE_PX) {
      g.y = EDGE_PX;
      g.vy = Math.abs(g.vy) * WALL_BOUNCE;
    }
    const onGround = g.y >= ground;
    if (onGround) {
      g.y = ground;
      g.vy = g.vy > 220 ? -g.vy * BOUNCE : 0;
      g.vx *= Math.exp(-FRICTION * dt);
    }
    // Tumble with the motion; settle flat on a side once it slows down.
    g.angle += g.vx * dt * 2;
    const settled = onGround && g.vy === 0 && Math.abs(g.vx) < 12;
    if (settled) {
      g.vx = 0;
      g.angle = Math.round(g.angle / 90) * 90;
    }
    return !settled;
  };

  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    let moving = false;
    for (const g of gifts.values()) {
      if (!g.live) continue;
      if (step(g, dt)) moving = true;
      place(g);
    }
    frame = moving ? requestAnimationFrame(tick) : 0;
  };

  const wakeLoop = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };

  // ── pointer: shove on contact, carry while held ──────────────────────────
  const pointer = { x: 0, y: 0, t: 0, vx: 0, vy: 0 };

  const onPointerMove = (e: PointerEvent) => {
    const dt = e.timeStamp - pointer.t;
    const fresh = dt > 0 && dt < 100;
    pointer.vx = fresh ? (e.clientX - pointer.x) / dt : 0;
    pointer.vy = fresh ? (e.clientY - pointer.y) / dt : 0;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.t = e.timeStamp;
    const speed = Math.hypot(pointer.vx, pointer.vy);

    for (const g of gifts.values()) {
      if (g.held?.id === e.pointerId) {
        g.x = e.clientX - g.held.dx;
        g.y = e.clientY - g.held.dy;
        if (Math.hypot(e.clientX - g.held.x, e.clientY - g.held.y) > DRAG_PX)
          g.dragged = true;
        place(g);
        continue;
      }
      if (g.held || speed < PUSH_SPEED || e.timeStamp - g.lastPush < 60)
        continue;
      const rect = g.el.getBoundingClientRect();
      const near =
        Math.hypot(
          e.clientX - (rect.left + rect.width / 2),
          e.clientY - (rect.top + rect.height / 2),
        ) <
        GIFT_SIZE * 0.75;
      if (!near) continue;
      touchMitten();
      goLive(g);
      g.lastPush = e.timeStamp;
      g.vx = clampSpeed(pointer.vx * PUSH_GAIN);
      g.vy = Math.min(g.vy, clampSpeed(pointer.vy * PUSH_GAIN) - PUSH_HOP);
      restartFade(g);
      wakeLoop();
    }
  };
  window.addEventListener("pointermove", onPointerMove, { passive: true });

  // Resting gifts are outside the loop: wake them so they follow the floor
  // and the side walls to the new window size.
  const onResize = () => {
    for (const g of gifts.values()) goLive(g);
    wakeLoop();
  };
  window.addEventListener("resize", onResize);

  const makePlayable = (g: Gift) => {
    g.el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !gifts.has(g.el)) return;
      goLive(g);
      g.held = {
        id: e.pointerId,
        dx: e.clientX - g.x,
        dy: e.clientY - g.y,
        x: e.clientX,
        y: e.clientY,
      };
      g.dragged = false;
      root.setAttribute(GIFT_CURSOR_ATTR, "grab");
      restartFade(g);
      wakeLoop();
      g.el.setPointerCapture(e.pointerId);
    });
    const release = (e: PointerEvent) => {
      if (g.held?.id !== e.pointerId) return;
      g.held = null;
      if (!gifts.has(g.el)) return;
      touchMitten();
      // Throw with the pointer's speed, unless it had stopped before release.
      if (g.dragged && e.timeStamp - pointer.t < 100) {
        g.vx = clampSpeed(pointer.vx * 1000);
        g.vy = clampSpeed(pointer.vy * 1000);
      }
      wakeLoop();
    };
    g.el.addEventListener("pointerup", release);
    g.el.addEventListener("pointercancel", release);
    g.el.addEventListener("lostpointercapture", release);
    g.el.addEventListener("pointerenter", touchMitten);
  };

  const tossOne = (from: DOMRect, index: number) => {
    const [box, ribbon] = COLOURS[Math.floor(Math.random() * COLOURS.length)];
    const el = document.createElement("div");
    el.className = "gf-gift";
    el.setAttribute("aria-hidden", "true");
    el.style.setProperty("--gf-box", box);
    el.style.setProperty("--gf-ribbon", ribbon);

    // Start at Filly's hands, throw toward the roomier side of the screen.
    const x0 = from.left + from.width / 2 - GIFT_SIZE / 2;
    const y0 = from.top + from.height * 0.45 - GIFT_SIZE / 2;
    const towardLeft = from.left + from.width / 2 > window.innerWidth / 2;
    const vx = (towardLeft ? -1 : 1) * rand(110, 340) + rand(-60, 60);
    const vy = -rand(420, 640);
    // Never above the throw point, or the landing equation has no solution.
    const ground = Math.max(y0, floorY());
    // Time to land: y0 + vy t + g t²/2 = ground.
    const a = GRAVITY / 2;
    const c = y0 - ground;
    const tLand = (-vy + Math.sqrt(vy * vy - 4 * a * c)) / (2 * a);
    const spin = rand(-540, 540);

    const xAt = (t: number) =>
      Math.min(
        Math.max(EDGE_PX, x0 + vx * t),
        window.innerWidth - GIFT_SIZE - EDGE_PX,
      );
    const frames: Keyframe[] = [];
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const t = (tLand * i) / steps;
      frames.push({
        transform: `translate(${xAt(t)}px, ${y0 + vy * t + a * t * t}px) rotate(${(spin * i) / steps}deg)`,
        offset: (i / steps) * 0.82,
      });
    }
    const g: Gift = {
      el,
      x: xAt(tLand),
      y: ground,
      vx: 0,
      vy: 0,
      angle: Math.round(spin / 90) * 90 + rand(-12, 12),
      live: false,
      held: null,
      dragged: false,
      lastPush: 0,
      fade: null,
    };
    frames.push({
      transform: `translate(${g.x}px, ${ground - 14}px) rotate(${g.angle}deg)`,
      offset: 0.91,
    });
    place(g);
    frames.push({ transform: el.style.transform, offset: 1 });

    gifts.set(el, g);
    makePlayable(g);
    layer.appendChild(el);
    el.animate(frames, {
      duration: (tLand / 0.82) * 1000,
      delay: index * 120,
      easing: "linear",
      fill: "backwards",
    });
    restartFade(g, index * 120 + tLand * 1000);
  };

  return {
    toss(from, count) {
      const tossed = Math.max(0, Math.min(count, MAX_GIFTS - gifts.size));
      for (let i = 0; i < tossed; i++) tossOne(from, i);
      return tossed;
    },
    clear() {
      dropMitten();
      cancelAnimationFrame(frame);
      frame = 0;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      gifts.clear();
      layer.replaceChildren();
    },
    destroy() {
      dropMitten();
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      for (const id of timers) clearTimeout(id);
      timers.clear();
      gifts.clear();
      layer.remove();
    },
  };
}
