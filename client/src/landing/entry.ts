/**
 * The page's entry on a computer (#355): index.html loads this instead of the app when its inline decision says so
 * (`<html data-osct-landing>`, landing-decision-html.ts) – no store, router, pages, dev tools, i18next or service worker.
 * Tilman, 2026-11-23: "shared ui for the landing page should be very little because it basically does not need to load
 * the app at all if its on desktop. including debugging and everything. a skeleton script could handle that right?"
 *
 * The static landing in index.html is up already (placeholders; the page itself only in a build with bundled content).
 * Here: count the arrival (`?s=`, #324), move an address that names no experience to the instance's default (#484 – the
 * API names it; none set: the page says so), load the experience's landing data (`landing.json`, else
 * derived from its game configuration – data.ts, derive.ts), and mount the page into the static landing's host
 * (the landing piece, ui/landing/mount.ts): the texts in the reader's language (the experience's own over the app's, #365),
 * the QR code, then the 3D hero, each as it arrives.
 * Imports name files, never a barrel: a barrel would bring the app along.
 */
import { ErrorCode } from "@engine/types/errors";
import { reportArrival } from "../services/ArrivalService";
import { fetchDefaultExperience } from "../services/default-experience";
import { applyExperienceMeta } from "../utils/experience-meta";
import { activeExperience, contentBaseUrl, rememberExperience, resolveDefaultAddress } from "../utils/experience-path";
import { SKELETON_ATTRIBUTE, STATIC_LANDING_ID } from "@ui/landing/landing-html";
import { mountLanding } from "@ui/landing/mount";
import { landingTexts } from "@ui/landing/texts";
import { loadLandingData } from "./data";
import { landingQrUrl, privacyHref } from "./links";
import { browserLanguage } from "./texts";

const start = async (): Promise<void> => {
  // A printed code's or a link's source (`?s=bk1`): counted once with the device class, taken out of the address
  reportArrival();
  if ((await resolveDefaultAddress(() => fetchDefaultExperience())) === "no-default") {
    throw Object.assign(new Error("The instance has no default experience"), { code: ErrorCode.NO_DEFAULT_EXPERIENCE });
  }
  const experience = activeExperience();
  const language = browserLanguage();
  document.documentElement.lang = language;
  const host = document.getElementById(STATIC_LANDING_ID);
  if (!host) return;
  const data = await loadLandingData({
    baseUrl: contentBaseUrl(),
    bundled: () => import("virtual:osct-landing").then(module => module.default),
    derive: async fetch => (await import("./derive")).deriveLandingData({
      baseUrl: contentBaseUrl(),
      bundled: () => import("virtual:osct-game-config").then(module => module.default),
      fetch,
    }),
  });
  applyExperienceMeta(document, { experience, title: data.title, author: data.author });
  rememberExperience(experience);
  mountLanding(host, {
    data,
    texts: landingTexts(language, { title: data.title, author: data.author }, data.texts),
    qrUrl: landingQrUrl(),
    address: location.host,
    privacyHref: privacyHref(),
  });
};

/**
 * The experience has nothing published here (#483), or the instance has no default experience (#484): the page says so
 * instead of a sentence with gaps ("The companion app to by .") – the title, the author, the cover and the way to the
 * app (which would not start either) step aside; the shop and the footer's privacy link stay. A placeholders' page
 * (`data-skeleton`) leaves them, so the text shows.
 */
const showNotPublished = (root: ShadowRoot, text: string): void => {
  (root.host as HTMLElement).removeAttribute(SKELETON_ATTRIBUTE);
  const intro = root.querySelector(".intro");
  if (intro) intro.textContent = text;
  root.querySelectorAll<HTMLElement>("h1, .author, .actions, .stage, .get, footer .slot").forEach(element => {
    element.hidden = true;
    element.style.display = "none";
  });
};

start().catch(error => {
  // The static page stays; its placeholders stop – nothing more to wait for
  const root = document.getElementById(STATIC_LANDING_ID)?.shadowRoot;
  root?.querySelectorAll(".loading").forEach(element => element.classList.remove("loading"));
  const code = (error as { code?: unknown } | null)?.code;
  if (code === ErrorCode.NOT_PUBLISHED || code === ErrorCode.NO_DEFAULT_EXPERIENCE) {
    console.info(code === ErrorCode.NOT_PUBLISHED ? "[landing] Nothing published here yet:" : "[landing] No default experience set:", error);
    const texts = landingTexts(browserLanguage(), { title: "", author: "" });
    if (root) showNotPublished(root, code === ErrorCode.NOT_PUBLISHED ? texts.notPublished : texts.noDefault);
    return;
  }
  console.error("[landing] not loaded:", error);
});
