import { expect, it } from "vitest";
import { soundProblems, type SoundData, type SoundLink } from "@shared/types/sound";
import { assignedLeaf, editAssignRoute, isAssignRoute, newRouteId, type AssignRoute } from "../assign-route";
import { projectAssignThreads } from "../assign-threads";
import { compoundView } from "../sound-compound";
import { project } from "../project";

// #444/#445: the route ID is saved in the link, so a bundle survives a save and a reload (the bug seen on 6d978350).
const route = (assign: string, at: string, dest: string, item: string, extra: Partial<SoundLink> = {}): AssignRoute =>
  ({ assign, from: { at, item: "out" }, to: { at: dest, item }, depth: .5, ...extra });
const sound = (): SoundData => ({
  modules: { A: { module: "lfo" }, B: { module: "lfo" }, sample: { module: "sampler" }, other: { module: "vca" } },
  compounds: {
    inner: { members: ["sample"], interface: Object.fromEntries(["pitch", "start", "pan"].map(item => [item, { at: "sample", item }])) },
    Claw: { members: ["inner"], interface: Object.fromEntries(["pitch", "start", "pan"].map(item => [item, { at: "inner", item }])) },
  },
  links: [
    route("a1", "A", "Claw", "pitch", { phase: .25, offset: .1 }), route("a2", "A", "Claw", "start"), route("a3", "A", "Claw", "pan"),
    route("a4", "A", "other", "gain"), route("b1", "B", "Claw", "pitch", { depth: -.25 }),
    { from: { at: "A", item: "out" }, to: { at: "Claw", item: "pitch" }, depth: .4, curve: "ease-out" },
  ],
});
const threads = (graph: SoundData, inside?: string) => {
  const view = compoundView(project({ scenes: [{ id: "lab", label: "Lab", targets: [], sound: graph }] }, { level: "scene", scene: "lab" }), graph, inside);
  return projectAssignThreads(view, graph, new Set(graph.links.filter(isAssignRoute)));
};

it("keeps the bundle, each route's depth, phase and offset and the ordinary cable across a save and reload", () => {
  const graph = sound();
  expect(soundProblems(graph, "sound")).toEqual([]);
  const reloaded: SoundData = JSON.parse(JSON.stringify(graph));
  const before = threads(graph), after = threads(reloaded);
  expect(after.threads.map(t => t.label)).toEqual(["3 knobs", "1 knob", "1 knob"]);
  expect(after.threads.map(t => t.id)).toEqual(before.threads.map(t => t.id));
  expect(after.threads[0].members.map(m => (m.link as AssignRoute).assign)).toEqual(["a1", "a2", "a3"]);
  expect(after.threads[0].members[0].link).toMatchObject({ depth: .5, phase: .25, offset: .1 });
  expect(after.cables.filter(edge => edge.sound && !isAssignRoute(edge.sound))).toHaveLength(1);
  // Inside the compound the routes are ordinary edges of that level, not bundles
  expect(threads(reloaded, "inner").threads).toHaveLength(0);
});

it("edits and removes by route ID after a reorder, and leaves the sibling, the other source and the cable alone", () => {
  const graph = sound();
  const shuffled = [...graph.links].reverse();
  const edited = editAssignRoute("lab", shuffled, { owner: "lab", routeId: "a2" }, { depth: -.25, offset: -.02 });
  expect(edited.find(l => l.assign === "a2")).toMatchObject({ depth: -.25, offset: -.02 });
  expect(edited.filter(l => l.assign !== "a2")).toEqual(shuffled.filter(l => l.assign !== "a2"));
  const removed = editAssignRoute("lab", edited, { owner: "lab", routeId: "a1" }, null);
  expect(removed.map(l => l.assign)).toEqual([undefined, "b1", "a4", "a3", "a2"]);
  expect(threads({ ...graph, links: removed }).threads.map(t => t.label).sort()).toEqual(["1 knob", "1 knob", "2 knobs"]);
  // defaults are left out; stale, foreign and out-of-range commands change nothing
  expect(editAssignRoute("lab", graph.links, { owner: "lab", routeId: "a1" }, { depth: 1, phase: 0, offset: 0 })[0]).toEqual(route("a1", "A", "Claw", "pitch", { depth: undefined }));
  expect(editAssignRoute("lab", graph.links, { owner: "lab", routeId: "gone" }, { depth: 0 })).toBe(graph.links);
  expect(editAssignRoute("lab", graph.links, { owner: "other", routeId: "a1" }, { depth: 0 })).toBe(graph.links);
  expect(editAssignRoute("lab", graph.links, { owner: "lab", routeId: "a1" }, { phase: 2 })).toBe(graph.links);
});

it("finds the existing route through another alias of the same leaf and makes fresh IDs", () => {
  const graph = sound();
  const viaInner = { from: { at: "A", item: "out" }, to: { at: "inner", item: "start" } };
  expect(assignedLeaf(graph, viaInner)?.assign).toBe("a2");
  expect(assignedLeaf(graph, { from: { at: "B", item: "out" }, to: { at: "Claw", item: "pan" } })).toBeUndefined();
  const id = newRouteId(graph.links);
  expect(graph.links.some(l => l.assign === id)).toBe(false);
  expect(soundProblems({ ...graph, links: [...graph.links, { ...viaInner, assign: id }] }, "sound"))
    .toEqual(["sound.links[6].assign: another Assign route joins the same outlet and inlet"]);
});
