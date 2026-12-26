import type { useRouter } from "@tanstack/react-router";

type Router = ReturnType<typeof useRouter>;

export interface PageMatch {
  path: string;
  /** Parameters the path still needs, such as a patient id. */
  needs?: string[];
}

/** Params of the page on screen: a facility id, a patient id, ... */
function currentParams(router: Router): Record<string, string> {
  const params: Record<string, string> = {};
  for (const match of router.state.matches) {
    Object.assign(params, match.params);
  }
  return params;
}

const isSplat = (id: string) => id === "/$" || id.endsWith("/$");

const words = (text: string) =>
  text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Page templates such as /facility/$facilityId/appointments, without not-found splats. */
function templates(router: Router): string[] {
  return Object.keys(router.routesByPath).filter(
    (path) => path !== "/" && !path.endsWith("$"),
  );
}

/** Fills a template from the current page's params; the rest it still needs. */
function fill(
  template: string,
  params: Record<string, string>,
): PageMatch | null {
  const needs: string[] = [];
  const path = template
    .replace(/\/\{-\$[A-Za-z0-9_]+\}/g, "")
    .replace(/\$([A-Za-z0-9_]+)/g, (_, name: string) => {
      if (params[name]) return encodeURIComponent(params[name]);
      needs.push(name);
      return `$${name}`;
    });
  return { path, ...(needs.length ? { needs } : {}) };
}

/** The pages of the application that best match some words, for the model to open. */
export function findPages(
  router: Router,
  query: string,
  extra: Record<string, string | undefined> = {},
): PageMatch[] {
  const wanted = words(query).filter((word) => word !== "page");
  if (!wanted.length) return [];
  const params = { ...extra, ...currentParams(router) } as Record<
    string,
    string
  >;
  const found = templates(router)
    .map((template) => {
      const parts = words(template.replace(/\$[A-Za-z0-9_]+/g, ""));
      const hits = wanted.filter((word) =>
        parts.some((part) => part === word || part.startsWith(word)),
      ).length;
      return { template, hits, extra: parts.length - hits };
    })
    .filter((entry) => entry.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.extra - b.extra)
    .slice(0, 8)
    .map((entry) => fill(entry.template, params)!);
  for (const page of found) if (!page.needs) allowPath(page.path);
  return found;
}

/** Paths Filly was handed by a lookup: the only ones it may open besides links on screen. */
const given = new Set<string>();

const pathOf = (input: string) => input.split(/[?#]/)[0];

export function allowPath(path: string) {
  given.add(pathOf(path));
}

/**
 * Whether Filly may open `input`: a real page of the application that a lookup
 * returned or that a link on screen leads to. A path the model made up is
 * refused, however plausible; it must click or look the page up instead.
 */
export function resolvePage(
  router: Router,
  input: string,
  isLinked: (path: string) => boolean,
): string | null {
  const pathname = pathOf(input);
  const [, , found] = router.getMatchedRoutes(pathname);
  if (!found || isSplat(found.id)) return null;
  return given.has(pathname) || isLinked(input) ? input : null;
}
