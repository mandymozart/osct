import { router } from "@/router";
import { ALL_CATEGORY, type GameState, type IGame, type PageRoute, Pages } from "@/types";
import { getExperience, getEntry, getScene } from "@/utils/game-config";
import { experiencePrefix, onboardingSteps, splitExperiencePath } from "@/utils";
import { isEntryCategory } from "@shared/guards/game-config";
import { parseAddress } from "@shared/types/address";

/**
 * Deep links: the app state as a plain URL, below the experience's path (`/<experience>`, #343 –
 * utils/experience-path.ts): the app writes the prefix into every link while it runs.
 *
 *   /                          start (onboarding on a first visit, else the splash → scan mode)
 *   /scene/<sceneId>           scan mode on that scene (#319: was /scene/<id> – no longer read)
 *   /entries/<category>        entries list (also /entries/category/<category>; `all` = All, #286)
 *   /entry/<entryId>           one entry
 *   /tutorial/<step>           onboarding step
 *   /about                     info
 *   /credits                   image credits (#292)
 *   (`/privacy` is no route: Privacy & terms is a static page beside the app, privacy.html – #355)
 *   …?osct=<version>           the app version the link was made with
 *   (`/osct/scene/s1`, `/demo/entry/<id>` – an address without an experience is moved to one before
 *   the app starts: utils/experience-path.ts `redirectLegacyAddress`)
 *
 * Incoming links only route. A link to an entry the reader hasn't consulted yet opens scan mode on the
 * scene it belongs to (no shortcut past the game). An unknown route, scene, entry, category or step
 * shows the not-found page (with "Go to start"). The version in a link is informative only (stored progress
 * of another format is handled by the progress reader). No other link format is
 * supported (RULES.md #10).
 *
 * While the app runs, the URL follows the state (`LinkService.startSync`): a new view pushes a history entry, a
 * scene switch or tutorial step replaces it, and the browser's back button goes back through the views.
 * Overlays (error, not-found) keep the URL. The server must answer every path with `index.html`
 * (`public/.htaccess` and `server/docker/apache.conf`; Vite does it in dev and preview).
 */

export const VERSION_PARAM = "osct";

/** A parsed link: route slug + its parameter value, and the version it was made with */
export interface Link {
  slug: string;
  value?: string;
  version?: string;
}

/** URL path + query → link; null for the start page. The experience prefix (`/<experience>`) is not part of the route */
export const parseLink = (pathname: string, search: string): Link | null => {
  const params = new URLSearchParams(search);
  const version = params.get(VERSION_PARAM) ?? undefined;
  const route = splitExperiencePath(pathname).path;
  const segments = route.split("/").filter(Boolean).map(s => decodeURIComponent(s));

  if (segments.length === 0) return null;

  const slug = `/${segments[0]}`;
  const definition = router.routes.find(r => r.slug === slug);
  // "/entries/video" and "/entries/category/video" both work
  if (segments.length === 3 && definition?.param === segments[1]) return { slug, value: segments[2], version };
  if (segments.length <= 2) return { slug, value: segments[1], version };
  return { slug: route, version }; // too many segments: not found
};

/**
 * Whether the address opens scan mode by itself (`/scene`, `/scene/<id>` – the links `resolveLink` turns into scan mode
 * without reading the reader's progress). Read from the address alone, before the configuration: the tracking engine's
 * download starts on it when `main.js` runs (#300). An entry link (scan mode only for an entry not consulted yet) needs
 * the progress and is not counted.
 */
export const isScanLink = (pathname: string, search = ""): boolean => parseLink(pathname, search)?.slug === "/scene";

/** Path of a route (+ the active scene for scan mode) – what the address bar shows */
export const pathForRoute = (route: PageRoute | null, currentScene: string | null): string | null => {
  if (!route) return null;
  const segment = (value: string | number | undefined) => (value === undefined ? "" : `/${encodeURIComponent(String(value))}`);
  switch (route.page) {
    case Pages.SPLASH:
      return "/";
    case Pages.SCENE:
      return `/scene${segment(currentScene ?? undefined)}`;
    case Pages.ERROR:
    case Pages.NOT_FOUND:
      return null; // overlays keep the URL
    default:
      return `${route.slug}${segment(route.param?.value)}`;
  }
};

/** Full link (experience prefix + path + version) for the current state; `prefix` = `/<experience>` (the start is `/<experience>/`) */
export const linkForState = (state: Pick<GameState, "currentRoute" | "currentScene">, version: string, prefix = experiencePrefix()): string | null => {
  const path = pathForRoute(state.currentRoute, state.currentScene);
  if (path === null) return null;
  return `${prefix}${path}?${VERSION_PARAM}=${encodeURIComponent(version)}`;
};

/**
 * Route to a link's state. Returns false (and shows the not-found page) when the route or its target
 * doesn't exist.
 */
/**
 * A rule's `goto` (content schema 5.0, `shared/types/address.ts`): `scene:<id>` opens that scene as a link to
 * `/scene/<id>` does. An address of another kind or an unknown scene is logged and changes nothing (no not-found page –
 * the reader did not ask for it). Returns whether it routed.
 */
export const resolveAddress = (game: IGame, address: string): boolean => {
  const to = parseAddress(address);
  if (to?.scheme !== "scene") {
    console.warn(`[goto] "${address}" is no address the reader can open (scene:<id>) – nothing happens`);
    return false;
  }
  if (!getScene(to.id)) {
    console.warn(`[goto] ${address}: the experience has no scene "${to.id}" – nothing happens`);
    return false;
  }
  return resolveLink(game, { slug: "/scene", value: to.id });
};

export const resolveLink = (game: IGame, link: Link): boolean => {
  const { slug, value } = link;
  const notFound = () => {
    game.router.navigate("/not-found");
    return false;
  };

  switch (slug) {
    case "/":
    case "/about":
    case "/credits":
      if (value !== undefined) return notFound();
      game.router.navigate(slug);
      return true;
    case "/scene":
      if (value !== undefined) {
        if (!getScene(value)) return notFound();
        game.scenes.switchScene(value);
      }
      game.router.navigate(slug);
      return true;
    case "/entries":
      if (value !== undefined && value !== ALL_CATEGORY && !isEntryCategory(value)) return notFound();
      game.router.navigate("/entries", value === undefined ? undefined : { key: "category", value });
      return true;
    case "/entry": {
      const entry = value === undefined ? undefined : getEntry(value);
      if (!entry) return notFound();
      if (!game.history.isConsulted(entry.id)) {
        // Not yet consulted by the reader: no shortcut past the game – open scan mode on the entry's scene instead
        game.scenes.switchScene(entry.sceneId);
        game.router.navigate("/scene");
        return true;
      }
      game.router.navigate("/entry", { key: "entryId", value: entry.id });
      return true;
    }
    case "/tutorial": {
      const step = value === undefined ? 0 : Number(value);
      if (!Number.isInteger(step) || step < 0 || step >= onboardingSteps(getExperience()).length) return notFound();
      game.router.navigate("/tutorial", { key: "step", value: String(step) });
      return true;
    }
    default:
      return notFound();
  }
};

/**
 * Browser side of deep links (singleton): routes the link the app was opened with, then keeps the address
 * bar in sync with the state.
 */
export class LinkService {
  private static instance: LinkService | null = null;
  private cleanup: (() => void) | null = null;

  static getInstance(): LinkService {
    if (!LinkService.instance) LinkService.instance = new LinkService();
    return LinkService.instance;
  }

  /** The link in the address bar, if any (null = plain start) */
  currentLink(): Link | null {
    return parseLink(window.location.pathname, window.location.search);
  }

  /** Routes to the link the app was opened with. False when there is none (the normal start follows). */
  openIncomingLink(game: IGame): boolean {
    const link = this.currentLink();
    if (!link) return false;
    resolveLink(game, link);
    return true;
  }

  /**
   * Keeps the URL in sync with the state and follows the browser's back / forward buttons.
   * Call after the incoming link was opened, otherwise the start page overwrites it.
   */
  startSync(game: IGame): void {
    this.stopSync();
    let lastPage: Pages | null = null;
    let lastParam: string | undefined;

    const write = () => {
      const { currentRoute } = game.state;
      const link = linkForState(game.state, game.version.version);
      if (!link || !currentRoute) return;
      const param = currentRoute.param === undefined ? undefined : String(currentRoute.param.value);
      // A new view (or another entry) pushes a history entry; scene / step changes replace it, and so does
      // leaving the splash (it only plays on entry – back must not replay it)
      const push = lastPage !== null && lastPage !== Pages.SPLASH &&
        (currentRoute.page !== lastPage || (currentRoute.page === Pages.ENTRY && param !== lastParam));
      lastPage = currentRoute.page;
      lastParam = param;
      if (link === `${window.location.pathname}${window.location.search}`) return;
      if (push) window.history.pushState(null, "", link);
      else window.history.replaceState(null, "", link);
    };

    const onPopState = () => {
      const link = this.currentLink();
      if (link) resolveLink(game, link);
      else game.router.navigate("/");
    };

    const cleanups = [
      game.subscribeToProperty("currentRoute", write),
      game.subscribeToProperty("currentScene", write),
    ];
    window.addEventListener("popstate", onPopState);
    write();
    this.cleanup = () => {
      cleanups.forEach(cleanup => cleanup());
      window.removeEventListener("popstate", onPopState);
    };
  }

  stopSync(): void {
    this.cleanup?.();
    this.cleanup = null;
  }
}
