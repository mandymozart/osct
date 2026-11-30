import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { Node } from "@xyflow/svelte";
import type { EntityData } from "@engine/types";
import type { CanvasChange } from "../logic/apply";
import type { LogicBoxData } from "../panels/LogicBox.svelte";
import type { Stage } from "../stage/stage.svelte";
import { content as fixture } from "../logic/__tests__/fixture";
import { selection } from "../selection.svelte";
import { library } from "../library.svelte";
import LogicPanel from "../panels/LogicPanel.svelte";

const location = new URL("http://localhost/editor/book/door/?logic=entity:door:door:0");
vi.mock("$app/state", () => ({ page: { get url() { return location; }, state: {} } }));
vi.mock("$app/navigation", () => ({ replaceState: async () => {} }));

const book = structuredClone(fixture);
const setSound = vi.hoisted(() => vi.fn());
vi.mock("../logic-content.svelte", () => ({ logicContent: () => ({ logic: book }), logicFocus: { asked: null } }));
vi.mock("../logic-edit.svelte", () => ({ logicEdit: {
  setSound,
  setCanvas(change: CanvasChange) {
    if (change.doc !== "scene") throw new Error("Expected the scene's canvas document");
    book.scenes.find(s => s.id === change.scene)!.canvas = structuredClone($state.snapshot(change.canvas));
  },
} }));

type Pane = {
  children: (anchor: unknown) => void;
  nodes: Node[];
  onpaneclick(): void;
  onpanecontextmenu(e: { event: MouseEvent }): void;
};
const renderer = vi.hoisted(() => vi.fn((anchor: unknown, props: Pane) => { props.children(anchor); return {}; }));
vi.mock("@xyflow/svelte", async original => ({
  ...await original<typeof import("@xyflow/svelte")>(), SvelteFlow: renderer, Panel: () => ({}),
  useSvelteFlow: () => ({ screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x: x - 64, y: y - 32 }) }),
}));

// The pane offers the experience's Library instruments: an already listed, empty Library keeps it off the network
beforeEach(() => { library.experienceId = "book"; });
afterEach(() => { library.experienceId = null; });

it("clears a nested Logic pane, places a note there, and still follows deliberate workspace picks", async () => {
  const pane = () => renderer.mock.calls.at(-1)![1];
  const crumb = () => document.querySelector('.crumb[aria-current="location"]')?.textContent;
  const open = async () => {
    selection.selectNode("door", [0]);
    renderer.mockClear();
    const panel = mount(LogicPanel, { target: document.body, props: {
      experienceId: "book", sceneId: "door", stage: {} as Stage, onmove: vi.fn(), onpick: vi.fn(),
    } });
    await vi.waitFor(() => expect(renderer).toHaveBeenCalled(), { timeout: 5000 });
    return panel;
  };
  let panel = await open();
  try {
    expect(crumb()).toBe("door › 0");
    pane().onpaneclick();
    flushSync();
    expect(selection.scene).toBe(true);
    expect(crumb()).toBe("door › 0");

    selection.selectNode("door", [0]);
    flushSync();
    pane().onpanecontextmenu({ event: new MouseEvent("contextmenu", { clientX: 224, clientY: 128 }) });
    flushSync();
    expect(crumb()).toBe("door › 0");
    const add = [...document.querySelectorAll("button")].find(button => button.textContent.includes("Add note"));
    expect(add).toBeDefined();
    add!.click();
    flushSync();
    expect(book.scenes.find(s => s.id === "door")?.canvas?.notes).toMatchObject([{ view: "door/0", x: 160, y: 96 }]);

    await unmount(panel);
    panel = await open();
    expect(pane().nodes.find(node => node.type === "note")?.position).toEqual({ x: 160, y: 96 });
    pane().onpaneclick();
    flushSync();
    selection.selectScene();
    flushSync();
    expect(crumb()).toBe("Door");
    selection.selectGroup("ch1");
    flushSync();
    expect(crumb()).toBe("Chapter 1");
  } finally {
    await unmount(panel);
    selection.reset();
  }
});

it("writes a Stick pair together through the graph and placed-card draft paths", async () => {
  const scene = book.scenes.find(item => item.id === "door")!;
  const locationBefore = location.search;
  const soundBefore = scene.sound;
  const treeBefore = scene.targets[0].entity;
  const tree: EntityData = { type: "model", assets: [], components: [{ type: "sound", module: "stick", values: { x: .25 } }] };
  location.search = "";
  scene.targets[0].entity = tree;
  scene.sound = { modules: { joystick: { module: "stick", values: { x: -.5 } } }, links: [] };
  renderer.mockClear();
  setSound.mockClear();
  selection.selectScene();
  const override = vi.fn();
  const soundValue = vi.fn(() => .5);
  const stage = { treeOf: () => tree, override, soundValue } as unknown as Stage;
  const panel = mount(LogicPanel, { target: document.body, props: {
    experienceId: "book", sceneId: "door", stage, onmove: vi.fn(), onpick: vi.fn(),
  } });
  try {
    await vi.waitFor(() => expect(renderer).toHaveBeenCalled(), { timeout: 5000 });
    const nodes = renderer.mock.calls.at(-1)![1].nodes;
    const card = (id: string) => nodes.find(node => node.id === id)!.data as LogicBoxData;
    const standalone = card("sound:joystick");
    const placed = card("node:door/");
    const pair = { x: .75, y: -.25 };

    standalone.onsound!(standalone.box, pair);
    expect(setSound).toHaveBeenCalledExactlyOnceWith("door", { modules: { joystick: { module: "stick", values: pair } }, links: [] });
    placed.onsound!(placed.box, pair);
    expect(override).toHaveBeenCalledExactlyOnceWith("door", { ...tree, components: [{ type: "sound", module: "stick", values: pair }] });
    expect(standalone.readsound!(standalone.box, "x")).toBe(.5);
    expect(placed.readsound!(placed.box, "y")).toBe(.5);
    expect(soundValue.mock.calls.slice(-2)).toEqual([["joystick", "x", false, undefined], ["door", "y", false, undefined]]);
  } finally {
    await unmount(panel);
    location.search = locationBefore;
    scene.sound = soundBefore;
    scene.targets[0].entity = treeBefore;
    selection.reset();
  }
});
