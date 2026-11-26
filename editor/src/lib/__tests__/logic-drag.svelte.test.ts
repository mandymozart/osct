import { expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { Node } from "@xyflow/svelte";
import LogicCanvas from "../panels/LogicCanvas.svelte";
import { flowOf } from "../logic/flow";
import { project } from "../logic/project";
import { content } from "../logic/__tests__/fixture";

type Drag = { nodes: Node[]; targetNode: Node };
type Renderer = { onpaneclick(): void; onpanecontextmenu(e: { event: MouseEvent }): void; nodes: Node[]; onnodedragstart(drag: Drag): void; onnodedragstop(drag: Drag): void };
const renderer = vi.hoisted(() => vi.fn((_anchor: unknown, _props: Renderer) => ({})));
vi.mock("@xyflow/svelte", async original => ({ ...await original<typeof import("@xyflow/svelte")>(), SvelteFlow: renderer }));

it("keeps the pointer's position across feedback and records placement only on drop", async () => {
  const onplace = vi.fn();
  const onblank = vi.fn();
  const state = $state({ flash: null as string | null });
  const ui = mount(LogicCanvas, { target: document.body, props: {
    flow: flowOf(project(content, { level: "scene", scene: "door" })), level: "door", editable: true,
    get flash() { return state.flash; }, selected: () => false, onplace, onblank,
    onpick: vi.fn(), onenter: vi.fn(), canconnect: () => false, onconnect: vi.fn(), onselect: vi.fn(), onmenu: vi.fn(),
    takesfrom: () => new Map(), onrefused: vi.fn(), onexpose: vi.fn(), onfold: vi.fn(), ongroupfold: vi.fn(),
    ongroupcolour: vi.fn(), ongrouprename: vi.fn(), onnoteedit: vi.fn(),
  } });
  try {
    flushSync();
    const pane = renderer.mock.calls.at(-1)![1];
    pane.onpaneclick();
    pane.onpanecontextmenu({ event: new MouseEvent("contextmenu") });
    expect(onblank).toHaveBeenCalledTimes(2);
    const graph = renderer.mock.calls[0][1];
    const node = graph.nodes.find(n => n.type === "logic" && n.draggable)!;
    graph.onnodedragstart({ nodes: [node], targetNode: node });
    const position = { x: node.position.x + 48, y: node.position.y + 32 };
    const dragged = { ...node, position };
    graph.nodes = graph.nodes.map(n => n.id === node.id ? dragged : n);
    state.flash = node.id;
    flushSync();
    expect(graph.nodes.find(n => n.id === node.id)?.position).toEqual(position);
    expect(onplace).not.toHaveBeenCalled();
    graph.onnodedragstop({ nodes: [dragged], targetNode: dragged });
    expect(onplace.mock.calls).toEqual([[{ [node.id]: position }]]);
  } finally { await unmount(ui); }
});
