const normalize = (href: string) => href.replace(/\/+$/, "") || "/";

/** An on-screen link to `href`, so the pointer can click the real thing. */
export function findVisibleLink(href: string): HTMLAnchorElement | null {
  const wanted = normalize(href);
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>(
    "a[href]",
  )) {
    if (normalize(anchor.getAttribute("href") ?? "") !== wanted) continue;
    if (anchor.closest(".care-filly-fe-container")) continue;
    const rect = anchor.getBoundingClientRect();
    const onScreen =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth;
    if (onScreen) return anchor;
  }
  return null;
}
