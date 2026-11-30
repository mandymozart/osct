import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /editor/demo/ of an experience without scenes: its top bar has Publish, which runs the saved code here (#476, no stage)
vi.mock("$app/state", () => ({ page: { params: { experience: "demo" }, url: new URL("http://localhost/editor/demo/"), route: { id: "/(app)/[experience]" } } }));
vi.mock("$app/paths", () => ({ resolve: (path: string) => `/editor/${path.replace(/^\//, "")}`, asset: (path: string) => path }));
vi.mock("$app/navigation", () => ({ goto: vi.fn() }));
vi.mock("../api", async original => ({
  ...(await original<typeof import("../api")>()),
  getExperience: vi.fn(async () => ({ experience: { id: "demo", title: "Demo" }, scenes: [], groups: [] })),
}));
const { pluginGuard } = await import("../plugin-guard.svelte");
const { plugins } = await import("../plugins.svelte");

const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    await tick();
  }
  flushSync();
};

describe("an experience without scenes (#476 nit)", () => {
  let component: ReturnType<typeof mount> | undefined;
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    if (component) unmount(component);
    component = undefined;
    document.body.innerHTML = "";
  });

  it("shows the guard's prompt, so a Publish's run of someone else's code gets its answer", async () => {
    const { default: Page } = await import("../../routes/(app)/[experience]/+page.svelte");
    component = mount(Page, { target: document.body });
    await settle();
    expect(document.body.textContent).toContain("This experience has no scene yet.");
    const asked = pluginGuard.check("demo", [{ id: "tint", updatedAt: "2026-11-30T00:00:00Z", updatedBy: "other@example.org", size: 1 }], [], "me@example.org");
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("tint");
    [...document.querySelectorAll("button")].find(button => button.textContent === "Don't run")!.click();
    expect([...(await asked).keys()]).toEqual(["tint"]);
    await settle();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("what a Publish ran here leaves the registry with the page", async () => {
    const leave = vi.spyOn(plugins, "leaveRunHere");
    const { default: Page } = await import("../../routes/(app)/[experience]/+page.svelte");
    component = mount(Page, { target: document.body });
    await settle();
    unmount(component);
    component = undefined;
    expect(leave).toHaveBeenCalledOnce();
  });
});
