/**
 * The global Filly: a floating, draggable mascot on every signed-in staff
 * page. It tosses gifts and then shares a fact about CARE in a speech bubble.
 *
 * care_fe has no plugin slot rendered on every page, and a second React root
 * can't be made from here: `react-dom/client` isn't shared by the host, and a
 * bundled copy refuses to run against the host's React version. So this is
 * plain DOM plus the character's React-free FillyModel/FillyAnimator API,
 * driven the same way FillyAvatar drives it.
 */
import { getI18n } from "react-i18next";

import {
  FAB_POSITION_RESET_EVENT,
  fabPositionStorageKey,
  loadStoredFabOffset,
  resolveCurrentUserId,
} from "@/lib/fab-position";
import {
  FLOATING_FILLY_PX,
  addLights,
  createFillyCamera,
  loadAvatarLibs,
} from "@/lib/filly-scene";
import { readFillyHat, readPluginConfig } from "@/lib/plugin-config";

import { type FillyLine, chatterLine, giftLine } from "@/global/fillyLines";
import { createGiftLayer } from "@/global/giftToss";
import {
  GLOBAL_FILLY_ATTR,
  GLOBAL_FILLY_CSS,
  XMAS_PANEL_CSS,
} from "@/global/globalStyles";
import { isScribeShown, subscribeScribeShown } from "@/global/scribePresence";

type FillyState = import("@ohcnetwork/care-filly-character").FillyState;

const ACCESS_TOKEN_KEY = "care_access_token";
/** Signed-out pages: staff are redirected away from the rest of `_public`. */
const HIDDEN_PATH_PREFIXES = [
  "/login",
  "/session-expired",
  "/forgot-password",
  "/password_reset",
  "/invalid-reset",
  "/2fa",
];
const VISIBILITY_POLL_MS = 1000;
const DRAG_THRESHOLD_PX = 4;
const VIEWPORT_MARGIN_PX = 5;
/** Pointer speed (px/ms) above which a drag makes Filly dizzy. */
const DIZZY_SPEED = 1.0;
const HAPPY_MS = 1600;
const DIZZY_MS = 1800;
/** Filly speaks a moment after the gifts leave, for this long. */
const SAY_DELAY_MS = 700;
const SAY_MS = 5000;
/** Without gifts, Filly shares a fact or a wish every 30–75 s. */
const CHATTER_MIN_MS = 30_000;
const CHATTER_MAX_MS = 75_000;
const IDLE_SLEEP_MS = 8000;
/** Every Nth click spins Filly round instead of a plain bounce. */
const SPIN_EVERY_CLICKS = 5;
/** Gifts tossed per click, and on a spin click. */
const CLICK_GIFTS = 2;
const SPIN_GIFTS = 5;
/** Filly tosses gifts on its own every 45–90 s while on screen. */
const AUTO_TOSS_MIN_MS = 45_000;
const AUTO_TOSS_MAX_MS = 90_000;
const AUTO_GIFTS = 4;

function t(key: string): string {
  const i18n = getI18n();
  return i18n ? i18n.t(key, { ns: "care_filly_fe" }) : key;
}

function isGloballyEnabled(): boolean {
  return readPluginConfig("GLOBAL_FILLY") === "true";
}

function shouldShow(): boolean {
  let signedIn = false;
  try {
    signedIn = !!localStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    signedIn = false;
  }
  const path = window.location.pathname;
  return (
    isGloballyEnabled() &&
    signedIn &&
    !HIDDEN_PATH_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
    !isScribeShown()
  );
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

const LABEL_KEYS: Record<FillyLine["kind"], string> = {
  fact: "did_you_know",
  wish: "season_s_greetings",
  gift: "special_delivery",
};

interface Override {
  state: FillyState | null;
  until: number;
}

/** Mount the global Filly; returns a function that removes it again. */
export function mountGlobalFilly(): () => void {
  const style = el("style");
  style.setAttribute(GLOBAL_FILLY_ATTR, "");
  style.textContent = GLOBAL_FILLY_CSS + XMAS_PANEL_CSS;

  const root = el("div");
  root.setAttribute(GLOBAL_FILLY_ATTR, "");
  root.hidden = true;

  // ── avatar ───────────────────────────────────────────────────────────────
  const avatar = el("div", "gf-avatar");
  const canvas = el("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Filly");
  avatar.append(canvas);
  const speech = el("div", "gf-say");
  speech.hidden = true;
  const speechLabel = el("span", "gf-say-label");
  const speechText = el("p", "gf-say-text");
  speech.append(speechLabel, speechText);
  root.append(speech, avatar);

  document.head.appendChild(style);
  document.body.appendChild(root);

  // ── behaviour state ──────────────────────────────────────────────────────
  let visible = false;
  let override: Override = { state: null, until: 0 };
  let talking: Override = { state: null, until: 0 };
  let lastActivity = performance.now();
  let clicks = 0;
  let chatter = Math.floor(Math.random() * 100);
  let giftBatches = Math.floor(Math.random() * 100);
  let destroyed = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!destroyed) fn();
    }, ms);
    timers.add(id);
  };

  const wake = () => {
    lastActivity = performance.now();
  };
  const react = (state: FillyState, ms: number) => {
    wake();
    override = { state, until: performance.now() + ms };
  };

  // ── position (shared with the scribe Filly, per user) ────────────────────
  let offset = { x: 0, y: 0 };
  let storageKey = fabPositionStorageKey(null);
  const applyOffset = () => {
    root.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0)`;
  };
  const clampOffset = () => {
    const prev = root.style.transform;
    root.style.transform = "none";
    const base = root.getBoundingClientRect();
    root.style.transform = prev;
    const minX = VIEWPORT_MARGIN_PX - base.left;
    const maxX = window.innerWidth - VIEWPORT_MARGIN_PX - base.right;
    const minY = VIEWPORT_MARGIN_PX - base.top;
    const maxY = window.innerHeight - VIEWPORT_MARGIN_PX - base.bottom;
    offset = {
      x: Math.min(Math.max(offset.x, minX), Math.max(minX, maxX)),
      y: Math.min(Math.max(offset.y, minY), Math.max(minY, maxY)),
    };
    applyOffset();
  };
  const saveOffset = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(offset));
    } catch {
      // storage unavailable: the position just won't persist
    }
  };
  // Resolved once per sign-in, so the key follows whoever is signed in.
  let positionFor: string | null = null;
  const loadPosition = (token: string) => {
    positionFor = token;
    resolveCurrentUserId()
      .catch(() => null)
      .then((userId) => {
        if (destroyed || positionFor !== token) return;
        storageKey = fabPositionStorageKey(userId);
        offset = loadStoredFabOffset(storageKey);
        if (visible) clampOffset();
      });
  };
  const onPositionReset = () => {
    offset = { x: 0, y: 0 };
    applyOffset();
  };

  // ── gifts ────────────────────────────────────────────────────────────────
  const gifts = createGiftLayer();
  const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let hideSpeech: ReturnType<typeof setTimeout> | null = null;
  const say = (line: FillyLine) => {
    speech.dataset.kind = line.kind;
    speechLabel.textContent = t(LABEL_KEYS[line.kind]);
    speechText.textContent = t(line.key);
    speech.hidden = false;
    // Flip the bubble rather than move Filly when it would leave the screen.
    delete speech.dataset.place;
    delete speech.dataset.align;
    const bubble = speech.getBoundingClientRect();
    if (bubble.top < VIEWPORT_MARGIN_PX) speech.dataset.place = "below";
    if (bubble.left < VIEWPORT_MARGIN_PX) speech.dataset.align = "left";
    talking = { state: "talking", until: performance.now() + SAY_MS };
    if (hideSpeech) clearTimeout(hideSpeech);
    hideSpeech = setTimeout(() => {
      speech.hidden = true;
      hideSpeech = null;
    }, SAY_MS);
  };
  const isSaying = (kind?: FillyLine["kind"]) =>
    !speech.hidden && (!kind || speech.dataset.kind === kind);
  const tossGifts = (count: number) => {
    if (motion?.matches) return;
    if (gifts.toss(avatar.getBoundingClientRect(), count) === 0) return;
    later(() => {
      if (visible && !isSaying("gift")) say(giftLine(giftBatches++));
    }, SAY_DELAY_MS);
  };
  const scheduleChatter = () => {
    later(
      () => {
        if (visible && !document.hidden && !drag && !isSaying())
          say(chatterLine(chatter++));
        scheduleChatter();
      },
      CHATTER_MIN_MS + Math.random() * (CHATTER_MAX_MS - CHATTER_MIN_MS),
    );
  };
  const scheduleAutoToss = () => {
    later(
      () => {
        if (visible && !document.hidden && !drag) {
          react("happy", HAPPY_MS);
          tossGifts(AUTO_GIFTS);
        }
        scheduleAutoToss();
      },
      AUTO_TOSS_MIN_MS + Math.random() * (AUTO_TOSS_MAX_MS - AUTO_TOSS_MIN_MS),
    );
  };

  // ── drag + click ─────────────────────────────────────────────────────────
  let drag: {
    id: number;
    startX: number;
    startY: number;
    origin: { x: number; y: number };
    lastX: number;
    lastY: number;
    lastT: number;
    moved: boolean;
  } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    drag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origin: { ...offset },
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: e.timeStamp,
      moved: false,
    };
    avatar.setPointerCapture(e.pointerId);
    wake();
  };
  const onPointerMoveDrag = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    if (!drag.moved) {
      drag.moved = true;
      avatar.setAttribute("data-dragging", "");
    }
    const elapsed = Math.max(1, e.timeStamp - drag.lastT);
    const speed =
      Math.hypot(e.clientX - drag.lastX, e.clientY - drag.lastY) / elapsed;
    if (speed > DIZZY_SPEED) react("dizzy", DIZZY_MS);
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
    offset = { x: drag.origin.x + dx, y: drag.origin.y + dy };
    clampOffset();
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const wasDrag = drag.moved;
    drag = null;
    avatar.removeAttribute("data-dragging");
    if (avatar.hasPointerCapture(e.pointerId))
      avatar.releasePointerCapture(e.pointerId);
    if (wasDrag) {
      saveOffset();
      return;
    }
    clicks += 1;
    if (clicks % SPIN_EVERY_CLICKS === 0) {
      react("dizzy", DIZZY_MS);
      tossGifts(SPIN_GIFTS);
    } else {
      react("happy", HAPPY_MS);
      tossGifts(CLICK_GIFTS);
    }
  };
  const onPointerCancel = () => {
    drag = null;
    avatar.removeAttribute("data-dragging");
  };

  // ── 3D render loop (started the first time Filly is shown) ───────────────
  let render: { start(): void; stop(): void; dispose(): void } | null = null;
  let renderLoading = false;

  const startRender = () => {
    if (render) {
      render.start();
      return;
    }
    if (renderLoading) return;
    renderLoading = true;
    loadAvatarLibs()
      .then(([mascot, THREE, { RoomEnvironment }]) => {
        if (destroyed) return;
        const renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
        renderer.toneMapping = THREE.NeutralToneMapping;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setPixelRatio(
          Math.min(Math.max(window.devicePixelRatio || 1, 2), 3),
        );
        renderer.setSize(FLOATING_FILLY_PX, FLOATING_FILLY_PX, false);

        const scene = new THREE.Scene();
        const hat = readFillyHat();
        const camera = createFillyCamera(mascot, THREE, hat);
        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        const envRT = pmrem.fromScene(room, 0.04);
        scene.environment = envRT.texture;
        scene.environmentIntensity = mascot.ENVIRONMENT_INTENSITY;
        pmrem.dispose();
        room.dispose();
        addLights(THREE, scene);

        const model = new mascot.FillyModel({ hat });
        scene.add(model);
        const animator = new mascot.FillyAnimator();

        const onPointerMove = (e: PointerEvent) => {
          const r = avatar.getBoundingClientRect();
          const hw = Math.max(1, window.innerWidth / 2);
          const hh = Math.max(1, window.innerHeight / 2);
          animator.setPointer(
            (e.clientX - (r.left + r.width / 2)) / hw,
            -(e.clientY - (r.top + r.height / 2)) / hh,
          );
          wake();
        };

        let raf = 0;
        let last = performance.now();
        const loop = (now: number) => {
          raf = requestAnimationFrame(loop);
          const dt = Math.min(0.1, (now - last) / 1000);
          last = now;
          let state: FillyState = "idle";
          if (override.state && now < override.until) state = override.state;
          else if (talking.state && now < talking.until) state = talking.state;
          else if (now - lastActivity > IDLE_SLEEP_MS) state = "sleepy";
          animator.setState(state);
          animator.update(dt);
          model.applyPose(animator.pose, animator.time);
          renderer.render(scene, camera);
        };

        render = {
          start() {
            if (raf) return;
            last = performance.now();
            window.addEventListener("pointermove", onPointerMove, {
              passive: true,
            });
            raf = requestAnimationFrame(loop);
          },
          stop() {
            cancelAnimationFrame(raf);
            raf = 0;
            window.removeEventListener("pointermove", onPointerMove);
          },
          dispose() {
            this.stop();
            scene.remove(model);
            model.dispose();
            envRT.dispose();
            renderer.dispose();
          },
        };
        if (visible && !document.hidden) render.start();
      })
      .catch((err) => {
        console.error("[care_filly_fe] global Filly could not start", err);
      })
      .finally(() => {
        renderLoading = false;
      });
  };

  // ── visibility ───────────────────────────────────────────────────────────
  const sync = () => {
    if (destroyed) return;
    const next = shouldShow();
    if (next !== visible) {
      visible = next;
      root.hidden = !visible;
      if (visible) {
        wake();
        clampOffset();
      } else {
        speech.hidden = true;
        onPointerCancel();
        gifts.clear();
      }
    }
    if (visible) {
      const token = localStorage.getItem(ACCESS_TOKEN_KEY);
      if (token && token !== positionFor) loadPosition(token);
    }
    if (visible && !document.hidden) startRender();
    else render?.stop();
  };

  avatar.addEventListener("pointerdown", onPointerDown);
  avatar.addEventListener("pointermove", onPointerMoveDrag);
  avatar.addEventListener("pointerup", onPointerUp);
  avatar.addEventListener("pointercancel", onPointerCancel);
  avatar.addEventListener("pointerenter", wake);
  window.addEventListener("storage", sync);
  window.addEventListener("popstate", sync);
  const onResize = () => {
    if (visible) clampOffset();
  };
  window.addEventListener("resize", onResize);
  window.addEventListener(FAB_POSITION_RESET_EVENT, onPositionReset);
  document.addEventListener("visibilitychange", sync);
  const unsubscribeScribe = subscribeScribeShown(sync);
  const poll = setInterval(sync, VISIBILITY_POLL_MS);
  scheduleAutoToss();
  scheduleChatter();
  sync();

  return () => {
    if (destroyed) return;
    destroyed = true;
    clearInterval(poll);
    for (const id of timers) clearTimeout(id);
    if (hideSpeech) clearTimeout(hideSpeech);
    unsubscribeScribe();
    window.removeEventListener("storage", sync);
    window.removeEventListener("popstate", sync);
    window.removeEventListener("resize", onResize);
    window.removeEventListener(FAB_POSITION_RESET_EVENT, onPositionReset);
    document.removeEventListener("visibilitychange", sync);
    render?.dispose();
    gifts.destroy();
    root.remove();
    style.remove();
    if (window.__CARE_FILLY_GLOBAL__) delete window.__CARE_FILLY_GLOBAL__;
  };
}

declare global {
  interface Window {
    __CARE_FILLY_GLOBAL__?: () => void;
  }
}

/** Start the global Filly once per page, however often the manifest loads. */
export function bootGlobalFilly(): void {
  if (typeof window === "undefined" || window.__CARE_FILLY_GLOBAL__) return;
  const start = () => {
    if (window.__CARE_FILLY_GLOBAL__) return;
    window.__CARE_FILLY_GLOBAL__ = mountGlobalFilly();
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}
