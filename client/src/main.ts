import '@ungap/custom-elements';
// Must stay first: i18next is initialised before any module translates (also at import time)
import "@/i18n";

import "@/components";
import "@/pages";
import { prepareReaderVisits } from "@/services/reader-visits";
import { releaseExperienceSound } from "@/services/reader-sound";
import type { IErrorPage } from "@/pages";
import { fetchDefaultExperience, isScanLink, reportArrival, UserService, FeedbackService, GameStoreService, InstallService, LinkService, LocalDeviceStorage, ServiceWorkerService, UpdateService } from "@/services";
import {
  ErrorCode,
  type ErrorInfo,
  type IGame,
} from "@/types";
import {
  activeExperience, hideStaticSplash, onboardingSteps, redirectLegacyAddress, rememberExperience, resolveDefaultAddress, staticSplashStep,
  releaseStaticSplash, waitForDOMReady,
} from "@/utils";
import { applyExperienceMeta } from "@/utils/experience-meta";
import { contentBaseOverride, getExperience, getConfigurationError, getPlugins, loadContentFiles, loadGameConfiguration } from "@/utils/game-config";
import { prefetchSceneSound, startArChunk } from "@/components/ar-bridges/lazy-ar-scene";
import { prefetchTrackingEngineAfter } from "@/components/ar-bridges/xr8-base";
import i18next, { t } from "i18next";
import { DEFAULT_LANGUAGE } from "@/i18n";
import { setDeviceStorage } from "@engine/utils/device-storage";

// Every experience at its own path (#343): an address without one (a code printed before – `/?s=bk1` –, `/scene/<id>`, the
// installed app's `/`) moves to its experience before anything reads the address (utils/experience-path.ts); what names
// none by itself waits for the instance's default experience below (#484)
redirectLegacyAddress();
// The experience links its own manifest: installing from /demo/ installs the demo
applyExperienceMeta(document, { experience: activeExperience() });

// The engine's switches for this device live in the reader's localStorage – before anything reads them
setDeviceStorage(new LocalDeviceStorage());

// Page language (screen readers, hyphenation); translate the static splash's texts (index.html ships English)
document.documentElement.lang = i18next.resolvedLanguage ?? DEFAULT_LANGUAGE;
const staticSplash = document.getElementById("static-splash");
staticSplash?.setAttribute("aria-label", t("common:loadingExperience"));
staticSplash?.querySelector("img")?.setAttribute("alt", t("common:markAlt"));

// Must run early: the browser fires its install prompt once, shortly after load (see InstallService)
InstallService.getInstance().start();

// A code file that fails to load (a deploy removed it under the open page) offers a reload (<new-version-notice>)
UpdateService.getInstance().noticeStaleChunks();

// Detect iOS Safari for compatibility fixes
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || 
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

if (isIOS || isSafari) {
  document.documentElement.classList.add('ios-device');
  console.log('[ReaderApp] iOS/Safari detected, applying compatibility fixes');
}

/**
 * files.json (file sizes, the print layout's folder, the impulses' digests) waits for the first render (#300): nothing
 * before it reads it, and on a slow line it took the configuration's share of it. `firstRendered()` releases it.
 */
let firstRendered: () => void = () => {};
/** The reader's first render (app ready, or the startup error shown) – what waits for it: files.json, the sound's prefetch */
const rendered = new Promise<void>(resolve => { firstRendered = resolve; });
const contentFiles = rendered.then(() => loadContentFiles());

export class ReaderApp extends HTMLElement {
  private game: Readonly<IGame>;
  private connection?: AbortController;
  private stopVisits?: () => void;
  private errorPage: IErrorPage | null = null;

  constructor() {
    super();
    this.game = GameStoreService.getInstance();
    this.attachShadow({ mode: "open" });
    FeedbackService.getInstance().start(); // tap feedback on buttons, audio unlock on first gesture
  }

  async connectedCallback() {
    // Startup check: no experience to open (#484), or an invalid game configuration, must not start the app (no scene, no camera)
    const configurationError = startupError ?? getConfigurationError();
    if (configurationError) {
      this.renderCriticalError(configurationError);
      firstRendered();
      return;
    }

    // The first render does not wait for the experience's plugins (#300 step 3): they load alongside, and the visits
    // start after them (`startReaderVisits` enters the current scene once). Until then the AR scene loads nothing
    // (`whenVisitsReady` in ArBridge); the scan view waits for the plugins as before.
    const connection = this.connection = new AbortController();
    const visits = prepareReaderVisits(connection.signal);
    this.render();
    this.initializeComponents();
    void this.setupGameState();
    const stop = await visits.catch(error => {
      // The plugins' loader chunk did not load (a deploy removed it under the open page): the pages stay usable, the
      // new-version notice offers the reload the scan view needs
      console.error("[ReaderApp] The experience's plugins did not load:", error);
      UpdateService.getInstance().reportStaleCode();
      return undefined;
    });
    if (connection.signal.aborted) { stop?.(); return; }
    this.stopVisits = stop;
  }

  disconnectedCallback() {
    this.connection?.abort();
    this.connection = undefined;
    this.stopVisits?.();
    this.stopVisits = undefined;
    releaseExperienceSound();
  }

  styles = /* css */ `
    :host {
      display: block;
      width: 100vw;
      height: 100vh;
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
    }
  `;

  template = /* html */ `
    <camera-permission-page></camera-permission-page>
    <game-header></game-header>
    <coach-marks></coach-marks>

    <pages-router>
      <about-page></about-page>
      <credits-page></credits-page>
      <scene-page></scene-page>
      <splash-page></splash-page>
      <entries-page></entries-page>
      <entry-page></entry-page>
      <tutorial-page></tutorial-page>
      <not-found-page></not-found-page>
      <error-page></error-page>
    </pages-router>

    <loading-page active></loading-page>

    <ar-bridge></ar-bridge>

    <new-version-notice></new-version-notice>

    <debug-overlay></debug-overlay>
  `;

  private render() {
    if (!this.shadowRoot) return;

    this.shadowRoot.innerHTML = `
    <style>
      ${this.styles}
    </style>
    ${this.template}
  `;
  }

  /**
   * Full-screen error when the app cannot start. Uses no pages or store, which depend on content. An experience with
   * nothing published here (#483) and an instance without a default experience (#484) are no failure: the message
   * alone (and the admins' hint), without the code, as a status rather than an alert.
   */
  private renderCriticalError(error: ErrorInfo) {
    if (!this.shadowRoot) return;
    const noDefault = error.code === ErrorCode.NO_DEFAULT_EXPERIENCE;
    const notPublished = error.code === ErrorCode.NOT_PUBLISHED || noDefault;
    const details: string[] = import.meta.env.DEV && Array.isArray(error.details) ? error.details : [];
    const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

    this.shadowRoot.innerHTML = /* html */ `
      <style>
        ${this.styles}
        :host {
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--app-background, #000);
          color: var(--color-on-dark, #fff);
          font-family: inherit;
        }
        .critical-error { max-width: 36rem; padding: 2rem; }
        h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
        .code { opacity: .6; font-size: .8rem; }
        .hint { margin: 0; opacity: .7; font-size: .875rem; }
        ul { font-family: monospace; font-size: .75rem; padding-left: 1rem; }
      </style>
      <div class="critical-error" role="${notPublished ? "status" : "alert"}">
        <h1>${escape(error.msg)}</h1>
        ${noDefault ? `<p class="hint">${escape(t("startup:noDefaultExperienceHint"))}</p>` : ""}
        ${notPublished ? "" : `<div class="code">${escape(error.code)}</div>`}
        ${details.length ? `<ul>${details.map(d => `<li>${escape(d)}</li>`).join("")}</ul>` : ""}
      </div>
    `;
    void hideStaticSplash();
    if (notPublished) console.info(`[ReaderApp] Not started: ${error.code}`);
    else console.error(`[ReaderApp] Not started: ${error.code}`);
  }

  private initializeComponents() {
    this.game.startLoading();
    this.errorPage = this.shadowRoot?.querySelector("error-page") ?? null;
  }

  private async setupGameState() {
    try {
      await waitForDOMReady();
      window.READER = this.game;
      // A printed QR code's or a link's source (`?s=bk1`, #324): counted once, taken out of the address – before anything reads it
      reportArrival();
      // A requested view (link or reload) opens directly, without a resume prompt.
      // Plain start: first visit → onboarding (skip / finish marks it done), else home.
      // The static splash (index.html) already shows the first onboarding step, so onboarding continues
      // after it and the app starts underneath.
      // Account: the confirmation-email link (/about?login=…) signs in; a stored session syncs progress.
      // Runs in the background – startup does not wait for the server.
      void UserService.getInstance().start(this.game as IGame);
      const links = LinkService.getInstance();
      const linked = links.openIncomingLink(this.game);
      if (!linked && !this.game.state.progress.onboarded) {
        this.game.router.navigate("/tutorial", { key: "step", value: String(this.firstOnboardingStep()) });
      }
      // Report converted or reset progress once, on top of the opened view
      this.game.history.reportLoadStatus();
      // From here on the address bar follows the state
      links.startSync(this.game);
      // App ready (the AR scene loads with the first scan): end startup loading and fade the splash out –
      // immediately for a link, else when the splash step's duration has elapsed
      this.game.finishLoading();
      firstRendered();
      void releaseStaticSplash({ wait: !linked });
      // PWA: installable, offline app shell and seen content (production builds only); new versions under the open page
      ServiceWorkerService.register();
      console.log(
        `[ReaderApp] Initialized version ${this.game.version.version} / ${this.game.version.timestamp}) ID: ${this.game.state.id}`
      );
    } catch (error) {
      this.handleError(error);
    }
  }

  /** Onboarding step to start with: the one after the static splash's step, else the first */
  private firstOnboardingStep(): number {
    const steps = [...onboardingSteps(getExperience())].sort((a, b) => a.index - b.index);
    const shown = staticSplashStep();
    if (shown === undefined) return steps[0]?.index ?? 0;
    return steps.find(step => step.index > shown)?.index ?? shown;
  }

  private handleError(error: unknown) {
    this.game.finishLoading();
    firstRendered();
    void hideStaticSplash();
    const message =
      error instanceof Error ? error.message : t("startup:unknownError");
    if (this.errorPage) {
      const errorEvent = new CustomEvent("show-error", {
        detail: { message },
      });
      this.errorPage.dispatchEvent(errorEvent);
    }
  }
}

/** Why the app cannot start before any content is read: no default experience (#484), or the API did not answer */
let startupError: ErrorInfo | null = null;

// An address that names no experience by itself goes to the instance's default, which the API names (#484 – set by an
// admin in the editor, no built-in fallback). A debug content override needs none.
const address = contentBaseOverride() ? Promise.resolve("ready" as const) : resolveDefaultAddress(() => fetchDefaultExperience());

// The game configuration is loaded then (content CDN or the bundled copy; files.json after the first render); the
// static splash shows meanwhile. The element is defined afterwards, so nothing reads the configuration before it is there.
// Once it loaded, the page takes the experience's title and the browser remembers it – the installed app's `/` opens it
// next time.
const configuration = address.then(
  found => {
    if (found === "no-default") {
      startupError = { code: ErrorCode.NO_DEFAULT_EXPERIENCE, msg: t("startup:noDefaultExperience"), type: "info" };
      return null;
    }
    applyExperienceMeta(document, { experience: activeExperience() });
    return loadGameConfiguration({ deferFiles: true });
  },
  error => {
    startupError = { code: ErrorCode.NETWORK_ERROR, msg: t("startup:contentNotLoaded"), details: [error instanceof Error ? error.message : String(error)] };
    return null;
  },
);

// A scan link (`/scene…`): the tracking engine is the first scan's critical path (#300; any other start fetches it at app
// ready, `ArBridge`). `xr.js` starts now, at default priority beside the configuration; the large `xr-tracking.js` once the
// configuration and files.json are in, so it does not take the line from them.
const scanLink = isScanLink(window.location.pathname, window.location.search);
if (scanLink) void prefetchTrackingEngineAfter(Promise.all([configuration, contentFiles]));

void configuration.then(() => {
  if (!startupError && !getConfigurationError()) {
    // A scan link: the AR chunk before the scan view asks for it (#300: it was requested last, and the first big paint
    // waits for it) – at once beside the plugins, which bring three.js too; without plugins at the first render
    if (scanLink) void startArChunk(getPlugins().length > 0, rendered);
    const experience = getExperience();
    applyExperienceMeta(document, { experience: activeExperience(), title: experience.title, author: experience.book?.author });
    rememberExperience(activeExperience());
    // Content with sound: the sound engine's chunk after the first render, before the first gesture (#477, #300 – it
    // waits for files.json); without sound it never loads
    prefetchSceneSound(rendered);
  }
  customElements.define("reader-app", ReaderApp);
});
