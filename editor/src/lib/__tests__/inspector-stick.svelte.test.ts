import { flushSync, mount, unmount } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { expect, it, vi } from "vitest";
import type { EntityData } from "@engine/types";
import { content } from "../content.svelte";
import { entries } from "../entries.svelte";
import { library } from "../library.svelte";
import { logicEdit } from "../logic-edit.svelte";
import EntityPanel from "../panels/EntityPanel.svelte";
import SoundModuleFields from "../panels/SoundModuleFields.svelte";
import { selection } from "../selection.svelte";
import type { Stage } from "../stage/stage.svelte";

it("uses the inspector's scoped readers and applies each XY gesture to one owner", async () => {
  let revealPad: (() => void) | undefined;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      if (target.classList.contains("xy-pad")) revealPad = () => {
        this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      };
    }
    disconnect() {}
  });
  const values = { x: -.5, y: .25, retained: true };
  const stick = { module: "stick", values };
  const sound = { modules: { "target/0": stick }, links: [] };
  const logic = { rules: [], sound };
  const tree: EntityData = { type: "group", assets: [], children: [
    { type: "group", assets: [], components: [{ type: "sound", ...stick }] },
  ] };
  content.experienceLogic = logic;
  const target = { id: "target", entryId: "entry", sceneId: "s", imageSrc: "/print.png", entity: tree };
  content.scenes = [
    { id: "s", label: "Scene", entries: [], surfaces: [], targets: [target], logic },
    { id: "other", label: "Other scene", entries: [], surfaces: [], targets: [], logic },
  ];
  library.experienceId = entries.experienceId = "book";
  const setSound = vi.spyOn(logicEdit, "setSound").mockImplementation(() => {});
  const override = vi.fn();
  const soundValue = vi.fn((_at: string, item: string) => item === "x" ? 0 : undefined);
  const stage = {
    overrides: new SvelteMap(), treeOf: () => tree, found: [], overrideOf: () => undefined,
    vars: [], events: [], override, soundValue, ghost: vi.fn(),
  } as unknown as Stage;
  selection.selectSound("target/0", "s");
  const panel = mount(EntityPanel, { target: document.body, props: {
    experienceId: "book", sceneId: "s", stage, selected: "target", node: [0],
  } });
  const pad = () => document.querySelector<HTMLButtonElement>('button[aria-label="XY pad"]')!;
  const dot = () => pad().querySelector<HTMLElement>(".xy-dot")!;
  const key = (name: string) => pad().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  try {
    flushSync();
    const scenePad = pad();
    expect(scenePad.closest(".knobs")?.querySelectorAll('[role="slider"]')).toHaveLength(2);
    expect([dot().style.left, dot().style.top]).toEqual(["25%", "37.5%"]);
    revealPad!();
    flushSync();
    expect([dot().style.left, dot().style.top]).toEqual(["50%", "37.5%"]);
    expect(soundValue).toHaveBeenCalledWith("target/0", "x", false, undefined);
    expect(setSound).not.toHaveBeenCalled();
    vi.spyOn(scenePad, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 80, 80));
    scenePad.setPointerCapture = vi.fn();
    scenePad.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: 60, clientY: 70, bubbles: true }));
    expect(setSound).toHaveBeenCalledExactlyOnceWith("s", {
      ...sound, modules: { "target/0": { ...stick, values: { ...values, x: .5, y: -.75 } } },
    });

    setSound.mockClear();
    soundValue.mockClear();
    selection.selectSound("target/0");
    flushSync();
    expect(pad()).not.toBe(scenePad);
    revealPad!();
    flushSync();
    expect(soundValue).toHaveBeenCalledWith("target/0", "x", true, undefined);
    key("ArrowRight");
    expect(setSound).toHaveBeenCalledExactlyOnceWith(undefined, {
      ...sound, modules: { "target/0": { ...stick, values: { ...values, x: -.4 } } },
    });

    setSound.mockClear();
    soundValue.mockClear();
    selection.selectSound("target/0", "other");
    flushSync();
    expect(pad().disabled).toBe(true);
    revealPad!();
    flushSync();
    key("ArrowRight");
    expect([dot().style.left, dot().style.top]).toEqual(["25%", "37.5%"]);
    expect(soundValue).not.toHaveBeenCalled();
    expect(setSound).not.toHaveBeenCalled();

    selection.selectNode("target", [0]);
    flushSync();
    revealPad!();
    flushSync();
    expect(soundValue).toHaveBeenCalledWith("target/0", "y", false, undefined);
    key("ArrowUp");
    expect(override).toHaveBeenCalledExactlyOnceWith("target", { ...tree, children: [
      { ...tree.children![0], components: [{ type: "sound", ...stick, values: { ...values, y: .35 } }] },
    ] });
    expect(setSound).not.toHaveBeenCalled();

    selection.selectSound("target/0", "s");
    content.scenes[0].logic!.canvas = { faces: { "sound:target/0": { inspector: {
      x: { section: "Horizontal", order: 1 }, y: { section: "Vertical", order: 0 },
    } } } };
    flushSync();
    expect(document.querySelectorAll('button[aria-label="XY pad"]')).toHaveLength(1);
    expect(pad().closest(".knobs")?.querySelector('[role="slider"]')?.getAttribute("aria-label")).toBe("y");

    content.scenes[0].logic!.canvas = { faces: { "sound:target/0": { inspector: { x: { control: "none" }, y: { control: "none" } } } } };
    flushSync();
    expect(pad()).toBeNull();
  } finally {
    await unmount(panel);
    selection.reset();
    content.scenes = [];
    content.experienceLogic = null;
    library.experienceId = entries.experienceId = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(["x", "y"])("omits the pad when the inspector hides %s and keeps the other knob editable", async hidden => {
  const visible = hidden === "x" ? "y" : "x";
  const values = { x: 0, y: 0 };
  const onchange = vi.fn();
  const panel = mount(SoundModuleFields, { target: document.body, props: {
    module: { module: "stick", values }, face: { [hidden]: { control: "none" } }, onchange,
  } });
  try {
    flushSync();
    expect(document.querySelector('button[aria-label="XY pad"]')).toBeNull();
    const knobs = document.querySelectorAll('[role="slider"]');
    expect(knobs).toHaveLength(1);
    expect(knobs[0].getAttribute("aria-label")).toBe(visible);
    knobs[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(onchange).toHaveBeenCalledExactlyOnceWith({ ...values, [visible]: .01 });
  } finally {
    await unmount(panel);
  }
});
