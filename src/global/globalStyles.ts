/**
 * Styles for the global Filly. Injected as one <style> tag because the widget
 * lives outside every host and plugin stylesheet scope.
 */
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
  padding: 0;
  border: 0;
  border-radius: 5px;
  cursor: pointer;
  pointer-events: auto;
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
[${GIFT_LAYER_ATTR}] .gf-gift:focus-visible { outline: 2px solid #166534; outline-offset: 3px; }
[${GIFT_LAYER_ATTR}] .gf-gift-note {
  position: absolute;
  width: 220px;
  padding: 8px 12px;
  border-radius: 12px;
  background: #fff;
  color: #14532d;
  font-size: 13px;
  line-height: 1.35;
  text-align: center;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.16);
  border: 1px solid #dcfce7;
  animation: gf-pop 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

[${GLOBAL_FILLY_ATTR}] .gf-avatar {
  position: relative;
  width: 96px;
  height: 96px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
[${GLOBAL_FILLY_ATTR}] .gf-avatar[data-dragging] { cursor: grabbing; }
[${GLOBAL_FILLY_ATTR}] .gf-avatar canvas { width: 100%; height: 100%; display: block; }

[${GLOBAL_FILLY_ATTR}] .gf-chat-toggle {
  position: absolute;
  left: -4px;
  bottom: 6px;
  width: 30px;
  height: 30px;
  border-radius: 9999px;
  border: 2px solid #fff;
  background: #c62828;
  color: #fff;
  display: grid;
  place-items: center;
  cursor: pointer;
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.2);
}
[${GLOBAL_FILLY_ATTR}] .gf-chat-toggle:focus-visible { outline: 2px solid #166534; outline-offset: 2px; }

[${GLOBAL_FILLY_ATTR}] .gf-bubble {
  width: 272px;
  max-height: 340px;
  display: flex;
  flex-direction: column;
  background: #fff;
  color: #111827;
  border: 1px solid #e5e7eb;
  border-radius: 16px;
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.16);
  overflow: hidden;
  font-size: 14px;
  line-height: 1.4;
  animation: gf-pop 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
[${GLOBAL_FILLY_ATTR}] .gf-bubble[hidden] { display: none; }
@keyframes gf-pop { from { opacity: 0; transform: translateY(6px) scale(0.97); } }

[${GLOBAL_FILLY_ATTR}] .gf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px 8px 14px;
  background: linear-gradient(90deg, #b91c1c, #15803d);
  color: #fff;
  font-weight: 600;
}
[${GLOBAL_FILLY_ATTR}] .gf-close {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 6px;
}
[${GLOBAL_FILLY_ATTR}] .gf-close:focus-visible { outline: 2px solid #fff; }

[${GLOBAL_FILLY_ATTR}] .gf-log {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
[${GLOBAL_FILLY_ATTR}] .gf-msg { max-width: 85%; padding: 6px 10px; border-radius: 12px; white-space: pre-wrap; }
[${GLOBAL_FILLY_ATTR}] .gf-msg[data-from="filly"] { align-self: flex-start; background: #f0fdf4; color: #14532d; }
[${GLOBAL_FILLY_ATTR}] .gf-msg[data-from="user"] { align-self: flex-end; background: #f3f4f6; }
[${GLOBAL_FILLY_ATTR}] .gf-typing { align-self: flex-start; color: #6b7280; font-style: italic; }

[${GLOBAL_FILLY_ATTR}] .gf-form { display: flex; gap: 6px; padding: 8px; border-top: 1px solid #f3f4f6; }
[${GLOBAL_FILLY_ATTR}] .gf-input {
  flex: 1;
  min-width: 0;
  border: 1px solid #d1d5db;
  border-radius: 9999px;
  padding: 6px 12px;
  font: inherit;
  color: inherit;
  background: #fff;
}
[${GLOBAL_FILLY_ATTR}] .gf-input:focus { outline: 2px solid #16a34a; outline-offset: 0; border-color: transparent; }
[${GLOBAL_FILLY_ATTR}] .gf-send {
  border: 0;
  border-radius: 9999px;
  padding: 6px 12px;
  background: #15803d;
  color: #fff;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
[${GLOBAL_FILLY_ATTR}] .gf-send:disabled { opacity: 0.45; cursor: default; }
`;
