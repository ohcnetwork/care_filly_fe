/**
 * Christmas trim for the scribe Filly's panels while it wears the Santa hat
 * (`data-filly-theme="xmas"` on FillyController's wrapper): each panel
 * header turns a deep red-to-green under a candy-cane stripe, with white
 * text and icons. The plugin's own stylesheet isn't loaded inside CARE, so
 * these rules are injected.
 */
const STYLE_ATTR = "data-care-filly-xmas";

const XMAS_PANEL_CSS = `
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

/** Add the theme's stylesheet to the page, once. */
export function ensureXmasPanelTheme(): void {
  if (document.querySelector(`style[${STYLE_ATTR}]`)) return;
  const style = document.createElement("style");
  style.setAttribute(STYLE_ATTR, "");
  style.textContent = XMAS_PANEL_CSS;
  document.head.appendChild(style);
}
