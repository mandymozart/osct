import { updateFace } from "../sound-face";
import { resolveSoundPort, defaultFace, soundProblems } from "@shared/types/sound";
import { describe, expect, it } from "vitest";
import type { SoundData } from "@shared/types/sound";
import { connectSound, deleteSoundSelection, editSoundLink } from "../sound";
import { compoundView, wrapSound } from "../sound-compound";
import { project } from "../project";
import type { PortSpec } from "../types";

describe("sound in the Logic canvas", () => {
  it("projects same-card sound ports and control depth", () => {
    const sound: SoundData = {
      modules: { voice: { module: "follower" }, duck: { module: "vca" } },
      links: [{ from: { at: "voice", item: "out" }, to: { at: "duck", item: "gain" }, depth: -.8 }],
    };
    const view = project({ scenes: [{ id: "lab", label: "Lab", targets: [], sound }] }, { level: "scene", scene: "lab" });
    expect(view.nodes.find(node => node.id === "sound:voice")?.ports).toContainEqual(expect.objectContaining({ signal: "audio", dir: "in" }));
    expect(view.edges.find(edge => edge.sound)).toMatchObject({ signal: "control", label: "-0.8" });
  });

  it("deletes selected standalone cards and their links while preserving protected nodes and compound ports", () => {
    const sound: SoundData = {
      modules: { stick: { module: "stick" }, dial: { module: "macro" }, amp: { module: "vca" }, nested: { module: "vca" } },
      compounds: {
        inner: { members: ["nested", "model"], interface: { gain: { at: "nested", item: "gain" } } },
        outer: { members: ["inner"], interface: { trim: { at: "inner", item: "gain" } } },
      },
      links: [
        { from: { at: "dial", item: "out" }, to: { at: "amp", item: "gain" } },
        { from: { at: "dial", item: "out" }, to: { at: "outer", item: "trim" } },
        { from: { at: "amp", item: "out" }, to: { at: "page", item: "in" } },
        { from: { at: "nested", item: "out" }, to: { at: "page", item: "in" } },
      ],
    };
    const base = project({ scenes: [{ id: "lab", label: "Lab", sound, targets: [{
      id: "model", entity: { type: "model", assets: {}, components: [{ type: "sound", module: "macro" }] },
    }] }] }, { level: "scene", scene: "lab" });
    const cards = [...base.nodes, ...compoundView(base, sound).nodes.filter(node => node.id === "compound:outer")];
    const ids = ["sound:stick", "sound:amp", "sound:nested", "node:model/", "sound:page", "sound:master", "compound:outer"];
    const picked = cards.filter(node => ids.includes(node.id));
    expect(picked.map(node => node.id)).toEqual(expect.arrayContaining(ids));
    expect(deleteSoundSelection(sound, picked.filter(node => !["stick", "amp"].includes(node.soundAddress ?? "")), new Set())).toBeUndefined();

    const deleted = deleteSoundSelection(sound, picked, new Set([sound.links[1]]))!;
    expect(Object.fromEntries(deleted.removed)).toEqual({ stick: "sound:stick", amp: "sound:amp" });
    expect(deleted.sound.modules).toEqual({ dial: sound.modules.dial, nested: sound.modules.nested });
    expect(deleted.sound.compounds).toEqual(sound.compounds);
    expect(deleted.sound.links).toEqual([sound.links[3]]);
    expect(soundProblems(deleted.sound, "logic.sound", { modules: new Map([["model", "macro"]]), addresses: new Set(["model"]) })).toEqual([]);
    expect(Object.keys(sound.modules)).toHaveLength(4);
    expect(sound.links).toHaveLength(4);
  });

  it("wraps two modules, preserves their internal link, and shows the two interface borders", () => {
    const sound: SoundData = {
      modules:{one:{module:"macro"},two:{module:"vca"},three:{module:"vca"}},
      links:[{from:{at:"one",item:"out"},to:{at:"two",item:"gain"}},{from:{at:"two",item:"out"},to:{at:"three",item:"in"}}],
    };
    const context = {level:"scene",scene:"lab"} as const;
    const projectGraph = (sound:SoundData) => project({scenes:[{id:"lab",label:"Lab",targets:[],sound}]},context);
    const before = projectGraph(sound);
    const wrapped = wrapSound(sound,before.nodes.filter(n=>n.soundAddress==="one" || n.soundAddress==="two"))!;
    const view = projectGraph(wrapped.sound);
    expect(wrapped.sound.links[0]).toEqual(sound.links[0]);
    expect(wrapped.sound.links[1].from.at).toBe(wrapped.id);
    expect(compoundView(view,wrapped.sound).nodes.map(n=>n.id)).toContain("compound:module");
    const inner = compoundView(view,wrapped.sound,wrapped.id);
    expect(inner.nodes.map(n=>n.id)).toEqual(expect.arrayContaining(["sound:one","sound:two","border:in","border:out"]));
    expect(inner.edges.filter(e=>e.sound)).toHaveLength(1);
  });

  it("projects a plugin wire through nested module borders without changing its runtime address", () => {
    const sound: SoundData = { modules: { dial: { module: "macro" } }, links: [
      { from: { at: "dial", item: "out" }, to: { at: "cross@params", item: "spin.speed" } }
    ] };
    const base = project({ scenes: [{ id: "lab", label: "Lab", targets: [], sound }] }, { level: "scene", scene: "lab" });
    const pin: PortSpec = { id: "p:spin.speed", label: "Speed", dir: "in", signal: "control", sound: sound.links[0].to };
    const cross = { ...base.nodes.find(n => n.soundAddress === "dial")!, id: "node:cross", soundAddress: "cross", ports: [pin] };
    const view = { ...base, nodes: [...base.nodes, cross] };
    const first = wrapSound(sound, [cross])!;
    const card = compoundView(view, first.sound).nodes.find(n => n.soundAddress === first.id)!;
    const second = wrapSound(first.sound, [card])!;
    expect(second.sound.links).toEqual(sound.links);
    expect(compoundView(view, second.sound).edges.find(e => e.sound)?.to[0]).toBe("compound:" + second.id);
    for (const [level, member] of [[second.id, "compound:" + first.id], [first.id, cross.id]]) {
      expect(compoundView(view, second.sound, level).edges).toContainEqual(expect.objectContaining({
        from: expect.arrayContaining(["border:in"]), to: expect.arrayContaining([member])
      }));
    }
  });

  it("unwraps nested public ports back to the assigned inlet and preserves its wire mapping", () => {
    const at = "dial", item = "out";
    const source: PortSpec = { signal:"control", dir:"out", id:item,label:item,sound:{at,item} };
    const inlet: PortSpec = { signal:"control", dir:"in", id:"gain",label:"gain",sound:{at:"amp",item:"gain"} };
    const connected = connectSound({modules:{dial:{module:"macro"},amp:{module:"vca"}},links:[]},source,inlet)!;
    const assigned = editSoundLink(connected, connected.links[0], {depth:-.4, range:[.1,.9], curve:"ease-out"});
    expect(assigned.links[0]).toMatchObject({ depth: -.4, range: [.1,.9], curve: "ease-out" });
    expect(connected.links[0]).toMatchObject({ depth: 1 });
    const view = project({scenes:[{id:"s",label:"S",targets:[],sound:assigned}]},{level:"scene",scene:"s"});
    const first = wrapSound(assigned,view.nodes.filter(n=>n.soundAddress==="amp"))!;
    const second = wrapSound(first.sound,compoundView(view,first.sound).nodes.filter(n=>n.soundAddress===first.id))!;
    const wire = second.sound.links[0];
    expect({...wire,to:resolveSoundPort(wire.to,second.sound.compounds)}).toEqual(assigned.links[0]);
    expect(first.sound.links[0].to.at).toBe(first.id);
  });

  it("keeps node and Inspector derivatives independent and removes restored defaults", () => {
    const base = {signal:"control"} as const;
    const card = defaultFace(base,0,"node"), inspector = defaultFace(base,0,"inspector");
    const node = updateFace({}, "box", "node", "gain", card, {port:false});
    const both = updateFace(node, "box", "inspector", "gain", inspector, {section:"Mix"});
    expect(both.box).toEqual({node:{gain:{port:false}},inspector:{gain:{section:"Mix"}}});
    const one = updateFace(both, "box", "node", "gain", card, {port:true});
    expect(updateFace(one, "box", "inspector", "gain", inspector, {section:undefined})).toEqual({});
    expect(both.box.node?.gain.port).toBe(false);
  });

  it("rejects mismatched signals and replaces a single inlet's wire", () => {
    const sound: SoundData = {
      modules: {}, links: [{ from: { at: "old", item: "out" }, to: { at: "duck", item: "gain" } }],
    };
    const from: PortSpec = { signal: "control", dir: "out", id: "out", label: "out", sound: { at: "cross", item: "out" } };
    const to: PortSpec = { signal: "control", dir: "in", id: "gain", label: "gain", sound: { at: "duck", item: "gain" } };
    expect(connectSound(sound, { ...from, signal: "audio" }, to)).toBeUndefined();
    expect(connectSound(sound, from, to)?.links).toEqual([{ from: from.sound, to: to.sound, depth: 1 }]);
  });
});
