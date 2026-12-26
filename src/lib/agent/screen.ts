/** What Filly can see and act on in the page: its interactive elements. */
export interface ScreenElement {
  role: string;
  name: string;
  element: HTMLElement;
}

/** Where on the page a control sits, so two controls with one name can be told apart. */
function areaOf(element: HTMLElement): string {
  if (element.closest('[role="dialog"], [role="alertdialog"]')) return "dialog";
  if (element.closest('[role="listbox"], [role="menu"]')) return "popup";
  if (element.closest('aside, [data-slot="sidebar"]')) return "sidebar";
  if (element.closest('header, [role="banner"]')) return "header";
  if (element.closest('nav, [role="navigation"]')) return "navigation";
  if (element.closest('main, [role="main"]')) return "main";
  return "page";
}

/** What a control is, as a person would say it, rather than its markup. */
function roleOf(element: HTMLElement): string {
  if (element instanceof HTMLTextAreaElement) return "input";
  if (element instanceof HTMLInputElement) {
    return ["checkbox", "radio", "file", "password"].includes(element.type)
      ? element.type
      : "input";
  }
  if (element.getAttribute("aria-haspopup") === "listbox") return "dropdown";
  return element.getAttribute("role") ?? element.tagName.toLowerCase();
}

/** Presses a control the way a mouse does, so widgets that open on mouse-down
 *  (dropdowns, comboboxes) respond, which a bare click() does not do. */
export function pressElement(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    button: 0,
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  const pointer = {
    ...init,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
  };
  element.dispatchEvent(
    new PointerEvent("pointerdown", { ...pointer, buttons: 1 }),
  );
  element.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
  element.focus({ preventScroll: true });
  element.dispatchEvent(new PointerEvent("pointerup", pointer));
  element.dispatchEvent(new MouseEvent("mouseup", init));
  element.click();
}

const INTERACTIVE = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "textarea",
  "select",
  "summary",
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="combobox"]',
].join(",");

/** Filly's own widgets are never a target. */
const OWN_UI = ".care-filly-fe-container";

const SENSITIVE =
  /\b(delete|remove|discard|discharge|register|cancel (?:the )?(?:encounter|appointment|order|request)|submit|save|sign|confirm|pay|payment|dispense|discontinue|terminate|end encounter|log ?out|sign ?out)\b/i;

/** Actions that cannot be undone or that send something. Asked about first. */
export function isSensitive(name: string): boolean {
  return SENSITIVE.test(name);
}

const clean = (text: string | null | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

function accessibleName(element: HTMLElement): string {
  const aria = clean(element.getAttribute("aria-label"));
  if (aria) return aria;

  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = clean(
      labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent)
        .join(" "),
    );
    if (text) return text;
  }

  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    const byFor = element.id
      ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`)
      : null;
    return (
      clean(byFor?.textContent) ||
      clean(element.closest("label")?.textContent) ||
      clean("placeholder" in element ? element.placeholder : "") ||
      clean(element.getAttribute("name")) ||
      clean(element.title)
    );
  }

  // A custom radio or checkbox (a button) has no text: its label sits beside it.
  const byFor = element.id
    ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`)
    : null;
  return (
    clean(element.innerText || element.textContent) ||
    clean(element.title) ||
    clean(byFor?.textContent) ||
    clean(element.closest("label")?.textContent) ||
    clean(element.parentElement?.querySelector("label")?.textContent)
  );
}

function isUsable(element: HTMLElement): boolean {
  if (element.closest(OWN_UI)) return false;
  if (element.closest('[inert], [aria-hidden="true"]')) return false;
  if (
    (element as HTMLButtonElement).disabled ||
    element.getAttribute("aria-disabled") === "true"
  ) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (
    rect.bottom < 0 ||
    rect.right < 0 ||
    rect.top > window.innerHeight ||
    rect.left > window.innerWidth
  ) {
    return false;
  }
  return getComputedStyle(element).visibility !== "hidden";
}

/** The elements on screen now. With a dialog open, only the dialog's. */
export function observeScreen(): ScreenElement[] {
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"]',
    ),
  ).filter((dialog) => isUsable(dialog) || dialog.offsetParent !== null);
  const root = dialogs.at(-1) ?? document;

  const found: ScreenElement[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(INTERACTIVE)) {
    if (!isUsable(element)) continue;
    const name = accessibleName(element);
    if (!name) continue;
    found.push({
      role: roleOf(element),
      name,
      element,
    });
  }
  snapshot = found;
  return found;
}

/** What the last look at the screen found; a plan's element numbers index it. */
let snapshot: ScreenElement[] = [];

/** The element a plan means by its 1-based number, if it is still on the page. */
export function elementById(id: number): ScreenElement | null {
  const entry = snapshot[id - 1];
  return entry?.element.isConnected ? entry : null;
}

const MAX_ELEMENTS = 150;

/** The visible text of the open dialog, else the page's main content, or of the
 *  block around an element: what a summary is written from. */
export function readPageText(id?: number): string {
  const entry = id ? elementById(id) : null;
  let root: HTMLElement | null = null;
  if (entry) {
    let node = entry.element.parentElement;
    for (
      let depth = 0;
      node && depth < 8;
      depth += 1, node = node.parentElement
    ) {
      if (node.matches("main, body")) break;
      if (node.innerText.length >= 300) {
        root = node;
        break;
      }
    }
  }
  root ??=
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).at(
      -1,
    ) ??
    document.querySelector<HTMLElement>("main") ??
    document.body;
  return root.innerText
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 8000);
}

/** A spinner or skeleton is on screen: a list may be empty only because it has not loaded. */
export function isLoading(): boolean {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[aria-busy="true"], [data-slot="skeleton"], .animate-pulse, .animate-spin',
    ),
  ).some(
    (element) =>
      !element.closest(OWN_UI) && element.getClientRects().length > 0,
  );
}

/** The page's own heading; the document title often lags behind a route change. */
function pageTitle() {
  const heading = document.querySelector("main h1, h1")?.textContent;
  return (heading ?? "").replace(/\s+/g, " ").trim() || document.title;
}

const isCurrent = (element: HTMLElement) =>
  (element.getAttribute("aria-current") ?? "false") !== "false" ||
  element.getAttribute("aria-selected") === "true";

/** Whether a radio, checkbox or switch is on; null for any other control. */
function checkedOf(element: HTMLElement): boolean | null {
  if (
    element instanceof HTMLInputElement &&
    (element.type === "checkbox" || element.type === "radio")
  ) {
    return element.checked;
  }
  const role = element.getAttribute("role");
  if (
    role === "radio" ||
    role === "checkbox" ||
    role === "switch" ||
    role === "menuitemcheckbox" ||
    role === "menuitemradio"
  ) {
    return element.getAttribute("aria-checked") === "true";
  }
  return null;
}

/** The text around a control, outside any control: what a card says about itself. */
function surroundingText(element: HTMLElement, name: string): string {
  let node = element.parentElement;
  for (
    let depth = 0;
    node && depth < 8;
    depth += 1, node = node.parentElement
  ) {
    if (node.matches("main, [role='main'], body")) return "";
    const clone = node.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(INTERACTIVE).forEach((control) => control.remove());
    const text = (clone.textContent ?? "").replace(/\s+/g, " ").trim();
    const sameName = Array.from(
      node.querySelectorAll<HTMLElement>(INTERACTIVE),
    ).filter((control) => accessibleName(control) === name).length;
    if (sameName > 1) return "";
    if (text.length >= 8) return text.slice(0, 160);
  }
  return "";
}

const HEADINGS = "h1, h2, h3, h4, [role='heading']";

/** A card's own title sits inside its link or row: that is not a section title. */
const isSectionTitle = (heading: HTMLElement) =>
  !heading.closest("a, button, li, [role='button'], [role='link']");

/** Section titles on screen, with the count or note beside each, such as
 *  "Booked Showing 10 of 23": a list shows only part of its items. */
function visibleHeadings(): string[] {
  const found: string[] = [];
  for (const heading of document.querySelectorAll<HTMLElement>(HEADINGS)) {
    if (found.length >= 25) break;
    if (heading.closest(OWN_UI) || !isSectionTitle(heading)) continue;
    const box = heading.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    if (box.bottom < 0 || box.top > window.innerHeight) continue;
    const own = clean(heading.innerText || heading.textContent);
    const beside = clean(heading.parentElement?.innerText);
    const line = beside.length > own.length ? beside : own;
    if (line && !found.includes(line)) found.push(line);
  }
  return found;
}

/** The title of the block an element sits in, such as a board column's. */
function sectionOf(
  element: HTMLElement,
  cache: Map<HTMLElement, string>,
): string {
  let node = element.parentElement;
  for (
    let depth = 0;
    node && depth < 8;
    depth += 1, node = node.parentElement
  ) {
    if (
      node.matches(
        "main, [role='main'], aside, nav, header, body, [role='dialog']",
      )
    ) {
      return "";
    }
    let title = cache.get(node);
    if (title === undefined) {
      const heading = Array.from(
        node.querySelectorAll<HTMLElement>(HEADINGS),
      ).find(isSectionTitle);
      title = heading ? clean(heading.innerText || heading.textContent) : "";
      cache.set(node, title);
    }
    if (title) return title.slice(0, 40);
  }
  return "";
}

/** The screen as a model reads it. Password values are never included. */
export function describeScreen() {
  const elements = observeScreen().slice(0, MAX_ELEMENTS);
  const nameCount = new Map<string, number>();
  const sections = new Map<HTMLElement, string>();
  for (const { name } of elements) {
    nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  }
  return {
    url: window.location.pathname,
    title: pageTitle(),
    headings: visibleHeadings(),
    elements: elements.map(({ role, name, element }, index) => {
      const field =
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement
          ? element
          : null;
      const value =
        field &&
        !(field instanceof HTMLInputElement && field.type === "password")
          ? field.value.slice(0, 80)
          : "";
      // A dropdown shows its choice as text, under a name such as "Search field".
      const shown =
        !field && element.hasAttribute("aria-label")
          ? clean(element.innerText || element.textContent)
          : "";
      const hint =
        field && field.placeholder && field.placeholder !== name
          ? clean(field.placeholder)
          : "";
      // Controls repeated down a list (a card's buttons) are told apart by their card.
      const within =
        (nameCount.get(name) ?? 0) > 1 ? surroundingText(element, name) : "";
      const section = sectionOf(element, sections);
      return {
        id: index + 1,
        role,
        name,
        area: areaOf(element),
        ...(section && { section }),
        ...(within && { within }),
        ...((value || shown) && { value: value || shown }),
        ...(hint && { hint }),
        ...(isCurrent(element) && { current: true }),
        ...(checkedOf(element) !== null && { checked: checkedOf(element) }),
      };
    }),
  };
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

function score(query: string, name: string): number {
  const q = normalize(query);
  const n = normalize(name);
  if (!q || !n) return 0;
  if (q === n) return 1;
  if (n.includes(q)) return 0.7 + 0.3 * (q.length / n.length);
  if (q.includes(n)) return 0.6 * (n.length / q.length);
  const queryTokens = new Set(q.split(" "));
  const nameTokens = new Set(n.split(" "));
  const shared = [...queryTokens].filter((token) => nameTokens.has(token));
  if (!shared.length) return 0;
  return (0.6 * shared.length) / new Set([...queryTokens, ...nameTokens]).size;
}

const MIN_SCORE = 0.45;

export type MatchResult =
  | { kind: "match"; target: ScreenElement }
  | { kind: "ambiguous" }
  | { kind: "none" };

/** The element best named by `query`, or why there isn't one. */
export function findByName(
  query: string,
  elements: ScreenElement[],
  accept: (element: ScreenElement) => boolean = () => true,
): MatchResult {
  const ranked = elements
    .filter(accept)
    .map((target) => ({ target, score: score(query, target.name) }))
    .filter((entry) => entry.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return { kind: "none" };
  const [best, next] = ranked;
  if (
    next &&
    next.score - best.score < 0.05 &&
    next.target.name !== best.target.name
  ) {
    return { kind: "ambiguous" };
  }
  return { kind: "match", target: best.target };
}

/** Sets a field's value the way typing does, so React sees the change. */
export function setFieldValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(
    element,
    value,
  );
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The nearest scrollable area under a point, else the page. */
export function scrollAreaAt(x: number, y: number): Element {
  let node: Element | null = document.elementFromPoint(x, y);
  while (node && node !== document.documentElement) {
    const { overflowY } = getComputedStyle(node);
    if (
      /(auto|scroll)/.test(overflowY) &&
      node.scrollHeight > node.clientHeight
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return document.scrollingElement ?? document.documentElement;
}
