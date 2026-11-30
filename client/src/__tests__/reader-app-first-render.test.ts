import { afterAll, expect, it, vi } from "vitest";

/**
 * #300 step 3: the reader's first render does not wait for the experience's plugins – `prepareReaderVisits` (here a
 * plugin import that never resolves) runs alongside, and the visits start after it. The pages and components are
 * mocked away (their own tests cover them): what counts is that the app's shell is in the shadow root while the plugins
 * are still loading.
 */
vi.mock("@/components", () => ({}));
vi.mock("@/pages", () => ({}));
const prepareReaderVisits = vi.fn((_signal: AbortSignal) => new Promise<(() => void) | undefined>(() => {}));
vi.mock("@/services/reader-visits", async importOriginal => ({
  ...await importOriginal<typeof import("@/services/reader-visits")>(),
  prepareReaderVisits,
}));

await import("../main");
await customElements.whenDefined("reader-app");

const app = document.createElement("reader-app");

afterAll(() => app.remove());

it("renders and starts the game state before the plugins loaded (a plugin import that never resolves)", async () => {
  document.body.appendChild(app);
  expect(prepareReaderVisits).toHaveBeenCalledTimes(1);
  expect(app.shadowRoot?.querySelector("pages-router")).not.toBeNull();
  expect(app.shadowRoot?.querySelector("ar-bridge")).not.toBeNull();
  await vi.waitFor(() => expect((window as unknown as { READER?: unknown }).READER).toBeDefined());
});
