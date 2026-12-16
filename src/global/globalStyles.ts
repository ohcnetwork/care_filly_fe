/**
 * Styles for the global Filly. Injected as one <style> tag because the widget
 * lives outside every host and plugin stylesheet scope.
 */
import { FLOATING_FILLY_PX } from "@/lib/filly-scene";

export const GLOBAL_FILLY_ATTR = "data-care-filly-global";
export const GIFT_LAYER_ATTR = "data-care-filly-gifts";

export const GLOBAL_FILLY_CSS = `
[${GLOBAL_FILLY_ATTR}] {
  position: fixed;
  right: 24px;
  bottom: 16px;
  /* Same layer as the scribe Filly: host dialogs, sheets and toasts sit above. */
  z-index: 40;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  font-family: inherit;
}
[${GLOBAL_FILLY_ATTR}][hidden] { display: none; }
@media print { [${GLOBAL_FILLY_ATTR}], [${GIFT_LAYER_ATTR}] { display: none !important; } }

[${GIFT_LAYER_ATTR}] {
  position: fixed;
  inset: 0;
  z-index: 40;
  pointer-events: none;
  overflow: hidden;
}
[${GIFT_LAYER_ATTR}] .gf-gift {
  position: absolute;
  left: 0;
  top: 0;
  width: 28px;
  height: 28px;
  border-radius: 5px;
  cursor: grab;
  pointer-events: auto;
  touch-action: none;
  background:
    linear-gradient(90deg, transparent 40%, var(--gf-ribbon) 40% 60%, transparent 60%),
    linear-gradient(0deg, transparent 40%, var(--gf-ribbon) 40% 60%, transparent 60%),
    var(--gf-box);
  box-shadow: inset 0 -4px 0 rgb(0 0 0 / 0.14), 0 3px 6px rgb(0 0 0 / 0.18);
}
[${GIFT_LAYER_ATTR}] .gf-gift::before,
[${GIFT_LAYER_ATTR}] .gf-gift::after {
  content: "";
  position: absolute;
  top: -7px;
  width: 11px;
  height: 9px;
  border: 3px solid var(--gf-ribbon);
  border-radius: 50% 50% 0 50%;
}
[${GIFT_LAYER_ATTR}] .gf-gift::before { left: 2px; transform: rotate(-20deg); }
[${GIFT_LAYER_ATTR}] .gf-gift::after { right: 2px; transform: scaleX(-1) rotate(-20deg); }
[${GIFT_LAYER_ATTR}] .gf-gift:hover { filter: brightness(1.1); }

[${GLOBAL_FILLY_ATTR}] .gf-avatar {
  position: relative;
  width: ${FLOATING_FILLY_PX}px;
  height: ${FLOATING_FILLY_PX}px;
  filter: drop-shadow(0 10px 8px rgb(0 0 0 / 0.04))
    drop-shadow(0 4px 3px rgb(0 0 0 / 0.1));
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
[${GLOBAL_FILLY_ATTR}] .gf-avatar[data-dragging] { cursor: grabbing; }
[${GLOBAL_FILLY_ATTR}] .gf-avatar canvas { width: 100%; height: 100%; display: block; }

[${GLOBAL_FILLY_ATTR}] .gf-say {
  --gf-accent: #15803d;
  position: absolute;
  right: 8px;
  bottom: calc(100% + 10px);
  pointer-events: none;
  width: max-content;
  max-width: 250px;
  padding: 14px 16px 12px;
  border-radius: 16px;
  background: linear-gradient(180deg, #ffffff 0%, #f7fdf8 100%);
  color: #1f2937;
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.06),
    0 12px 28px -6px rgb(21 128 61 / 0.28);
  overflow: visible;
  animation:
    gf-pop 0.3s cubic-bezier(0.16, 1, 0.3, 1),
    gf-float 3.2s ease-in-out 0.3s infinite;
}
[${GLOBAL_FILLY_ATTR}] .gf-say[data-kind="wish"] { --gf-accent: #c62828; }
[${GLOBAL_FILLY_ATTR}] .gf-say[data-kind="gift"] { --gf-accent: #b45309; }
[${GLOBAL_FILLY_ATTR}] .gf-say[hidden] { display: none; }
/* Candy-cane stripe along the top edge. */
[${GLOBAL_FILLY_ATTR}] .gf-say::before {
  content: "";
  position: absolute;
  inset: 0 0 auto 0;
  height: 5px;
  border-radius: 16px 16px 0 0;
  background: repeating-linear-gradient(
    -45deg,
    #c62828 0 7px,
    #ffffff 7px 14px,
    #15803d 14px 21px,
    #ffffff 21px 28px
  );
}
/* Tail pointing down at Filly. */
[${GLOBAL_FILLY_ATTR}] .gf-say::after {
  content: "";
  position: absolute;
  right: 29px;
  bottom: -7px;
  width: 14px;
  height: 14px;
  background: #f7fdf8;
  border-radius: 0 0 4px 0;
  transform: rotate(45deg);
  box-shadow: 4px 4px 8px -4px rgb(21 128 61 / 0.25);
}
/* Near the top of the screen the bubble drops below Filly; near the left
   edge it hangs to the right. */
[${GLOBAL_FILLY_ATTR}] .gf-say[data-place="below"] {
  top: calc(100% + 10px);
  bottom: auto;
}
[${GLOBAL_FILLY_ATTR}] .gf-say[data-place="below"]::after {
  top: -7px;
  bottom: auto;
  transform: rotate(-135deg);
}
[${GLOBAL_FILLY_ATTR}] .gf-say[data-align="left"] {
  right: auto;
  left: 8px;
}
[${GLOBAL_FILLY_ATTR}] .gf-say[data-align="left"]::after {
  right: auto;
  left: 29px;
}
[${GLOBAL_FILLY_ATTR}] .gf-say-label {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 4px;
  color: var(--gf-accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
[${GLOBAL_FILLY_ATTR}] .gf-say-label::before {
  content: "\\2728";
  font-size: 12px;
}
[${GLOBAL_FILLY_ATTR}] .gf-say[data-kind="wish"] .gf-say-label::before {
  content: "\\1F384";
}
[${GLOBAL_FILLY_ATTR}] .gf-say[data-kind="gift"] .gf-say-label::before {
  content: "\\1F381";
}
[${GLOBAL_FILLY_ATTR}] .gf-say-text {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.45;
  font-weight: 500;
  text-wrap: pretty;
}
@keyframes gf-float {
  0%, 100% { translate: 0 0; }
  50% { translate: 0 -3px; }
}
@media (prefers-reduced-motion: reduce) {
  [${GLOBAL_FILLY_ATTR}] .gf-say { animation: none; }
}
@keyframes gf-pop { from { opacity: 0; transform: translateY(6px) scale(0.97); } }
`;

/**
 * Christmas trim for the scribe Filly's panels, applied while it wears the
 * Santa hat (`data-filly-theme="xmas"` on FillyController's wrapper): each
 * panel header turns a deep red-to-green under a candy-cane stripe, with
 * white text and icons.
 */
export const XMAS_PANEL_CSS = `
[data-filly-theme="xmas"] .bg-linear-to-r.from-primary-100 {
  background-image:
    repeating-linear-gradient(
      -45deg,
      #c62828 0 7px,
      #ffffff 7px 14px,
      #15803d 14px 21px,
      #ffffff 21px 28px
    ),
    linear-gradient(90deg, #b91c1c, #15803d);
  background-size: 100% 5px, 100% 100%;
  background-position: top left, 0 0;
  background-repeat: no-repeat;
  border-bottom-color: transparent;
  color: #fff;
}
[data-filly-theme="xmas"] .bg-linear-to-r.from-primary-100 * {
  color: #fff;
}
[data-filly-theme="xmas"] .bg-linear-to-r.from-primary-100 button:hover {
  background-color: rgb(255 255 255 / 0.16);
}
[data-filly-theme="xmas"] .bg-linear-to-r.from-primary-100 .rounded-full.bg-primary-600 {
  background-color: rgb(255 255 255 / 0.22);
}
/* A failed run keeps a clearly different badge: white with a red cross. */
[data-filly-theme="xmas"] .bg-linear-to-r.from-primary-100 .rounded-full.bg-red-600 {
  background-color: #fff;
}
[data-filly-theme="xmas"] .bg-linear-to-r.from-primary-100 .rounded-full.bg-red-600 * {
  color: #dc2626;
}
`;
