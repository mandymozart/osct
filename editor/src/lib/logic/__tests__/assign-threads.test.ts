import { expect, it } from "vitest";
import type { SoundData, SoundLink } from "@shared/types/sound";
import { projectAssignThreads } from "../assign-threads";
import { compoundView } from "../sound-compound";
import { project } from "../project";

it("counts only explicit Assign routes and keeps exposed knobs, resolved leaves and ordinary cables separate", () => {
  const route = (at: string, dest: string, item: string): SoundLink =>
    ({from:{at,item:"out"},to:{at:dest,item},depth:.5});
  const [pitch,start,pan] = ["pitch","start","pan"].map(item => route("A","Claw",item));
  const other = route("A","other","gain"), b = route("B","Claw","pitch");
  const ordinary = route("A","Claw","pitch");
  const assigned = new Set([pitch,start,pan,other,b]);
  const sound: SoundData = {
    modules:{A:{module:"lfo"},B:{module:"lfo"},sample:{module:"sampler"},other:{module:"vca"}},
    compounds:{
      inner:{members:["sample"],interface:Object.fromEntries(["pitch","start","pan"].map(item=>[item,{at:"sample",item}]))},
      Claw:{members:["inner"],interface:Object.fromEntries(["pitch","start","pan"].map(item=>[item,{at:"inner",item}]))},
    },
    links:[pitch,start,pan,other,b,ordinary],
  };
  const context = {level:"scene",scene:"lab"} as const;
  const draw = (graph:SoundData, inside?:string) => {
    const base = project({scenes:[{id:"lab",label:"Lab",targets:[],sound:graph}]},context);
    const view = compoundView(base,graph,inside);
    return {view,...projectAssignThreads(view,graph,assigned)};
  };
  const before = JSON.stringify(sound);
  const {threads,cables,view} = draw(sound);
  expect(threads.map(t=>t.label)).toEqual(["3 knobs","1 knob","1 knob"]);
  expect(threads[0].members.map(m=>m.link)).toEqual([pitch,start,pan]);
  expect(threads[0].members.map(m=>m.leaf)).toEqual(["pitch","start","pan"].map(item=>({at:"sample",item})));
  expect(threads[0].targets).toEqual(["pitch","start","pan"].map(item=>["compound:Claw","sound:"+item]));
  expect(cables.find(edge=>edge.sound===ordinary)).toBe(view.edges.find(edge=>edge.sound===ordinary));
  expect(JSON.stringify(sound)).toBe(before);
  const changed = draw({...sound,links:[ordinary,b,other,pan,start]});
  const reduced = changed.threads.find(t=>t.id===threads[0].id)!;
  expect(reduced.label).toBe("2 knobs");
  expect(reduced.members.find(m=>m.link===start)?.leaf.item).toBe("start");
  expect(reduced.members.some(m=>m.link===pitch)).toBe(false);
  expect(changed.cables.some(e=>e.sound===ordinary)).toBe(true);
  const inner = draw(sound,"inner");
  expect(inner.threads).toHaveLength(0);
  expect(inner.cables).toEqual(inner.view.edges);
});
