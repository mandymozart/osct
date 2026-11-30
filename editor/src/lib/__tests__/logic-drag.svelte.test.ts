import { expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { Node } from "@xyflow/svelte";
import LogicCanvas from "../panels/LogicCanvas.svelte";
import { flowOf } from "../logic/flow";
import { project } from "../logic/project";
import { content } from "../logic/__tests__/fixture";

type Drag = { nodes: Node[]; targetNode: Node };
type Handle = { nodeId: string; id: string; type: "target" | "source" };
type Renderer = {
  nodes: Node[];
  edges: { id: string; type: string }[];
  onedgeclick(event: { edge: { id: string }; event: MouseEvent }): void;
  onconnectend(event: MouseEvent, state: { isValid: boolean; fromHandle: Handle; toHandle: Handle }): void;
  onpaneclick(): void;
  onpanecontextmenu(e: { event: MouseEvent }): void;
  onnodedragstart(drag: Drag): void;
  onnodedragstop(drag: Drag): void;
};
const renderer = vi.hoisted(() => vi.fn((_anchor: unknown, _props: Renderer) => ({})));
vi.mock("@xyflow/svelte", async original => ({ ...await original<typeof import("@xyflow/svelte")>(), SvelteFlow: renderer }));

function mountCanvas() {
  const onplace = vi.fn();
  const onblank = vi.fn();
  const onconnect = vi.fn();
  const state = $state({ flash: null as string | null });
  const ui = mount(LogicCanvas, { target: document.body, props: {
    flow: flowOf(project(content, { level: "scene", scene: "door" })), level: "door", editable: true,
    get flash() { return state.flash; }, selected: () => false, onplace, onblank,
    onpick: vi.fn(), onenter: vi.fn(), canconnect: (from, to) => from[0] === "osc" && to[0] === "sampler", onconnect, onselect: vi.fn(), onmenu: vi.fn(),
    takesfrom: () => new Map(), onrefused: vi.fn(), onexpose: vi.fn(), onfold: vi.fn(), ongroupfold: vi.fn(),
    ongroupcolour: vi.fn(), ongrouprename: vi.fn(), onnoteedit: vi.fn(),
  } });
  flushSync();
  const pane = renderer.mock.calls.at(-1)![1];
  return { ui, pane, onplace, onblank, onconnect, state };
}

it("keeps keyboard focus on a selected cable and normalizes a drag from its input", async () => {
  const { ui, pane, onconnect } = mountCanvas();
  try {
    const edge = pane.edges.find(edge => edge.type === "logic") ?? pane.edges[0];
    expect(edge).toBeDefined();
    pane.onedgeclick({ edge, event: new MouseEvent("click") });
    expect(document.activeElement).toBe(document.querySelector("[data-drop=logic]"));
    pane.onconnectend(new MouseEvent("mouseup"), { isValid: false,
      fromHandle: { nodeId: "sampler", id: "in:sound:pan", type: "target" },
      toHandle: { nodeId: "osc", id: "out:sound:out", type: "source" },
    });
    expect(onconnect).toHaveBeenCalledExactlyOnceWith(["osc", "sound:out"], ["sampler", "sound:pan"]);
  } finally { await unmount(ui); }
});

it("keeps the pointer's position across feedback and records placement only on drop", async () => {
  const { ui, pane, onblank, onplace, state } = mountCanvas();
  try {
    pane.onpaneclick();
    pane.onpanecontextmenu({ event: new MouseEvent("contextmenu") });
    expect(onblank).toHaveBeenCalledTimes(2);
    const graph = pane;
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
