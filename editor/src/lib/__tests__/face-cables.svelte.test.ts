import { mount, unmount, flushSync } from "svelte";
import { expect, it, vi } from "vitest";
import type { SoundData, SoundLink } from "@shared/types/sound";
import Fields from "../panels/SoundModuleFields.svelte";

const first: SoundLink = { from:{at:"dial",item:"out"}, to:{at:"voice",item:"pitch"}, depth:.4, range:[2,7], curve:"ease-out" };
const second: SoundLink = { from:{at:"osc",item:"out"}, to:first.to, depth:.7 };
const modules = { voice:{module:"sampler"}, dial:{module:"macro"}, osc:{module:"lfo"}, other:{module:"macro"} };
function setup(links: SoundLink[] = [first,second]) {
  const target = document.createElement("div");
  document.body.appendChild(target);
  let sound = $state<SoundData>({modules,links});
  const values = vi.fn();
  const ui = mount(Fields,{target,props:{module:modules.voice,at:"voice",get sound(){return sound;},
    onchange:values,onlinks:links=>{sound={...sound,links};}}});
  flushSync();
  const named = (name:string) => target.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
  const click = (button:HTMLElement) => { button.click(); flushSync(); };
  const action = (text:string) => [...target.querySelectorAll("button")].find(button=>button.textContent.trim()===text)!;
  const choose = (name:string,value:string) => {
    const select = target.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
    select.value=value; select.dispatchEvent(new Event("change",{bubbles:true})); flushSync();
  };
  async function close() { await unmount(ui); target.remove(); }
  return {target,named,click,action,choose,close,values,get links(){return sound.links;}};
}

it("opens one inlet at a time, selects a mapping and connects, moves and disconnects using buttons",async()=>{
  const t=setup();
  try {
    expect(t.target.querySelector("section.drawer")).toBeNull();
    t.click(t.named("Cables for pitch"));
    expect(t.named("Cables for pitch").getAttribute("aria-expanded")).toBe("true");
    t.click(t.named("Edit osc · out cable"));
    t.click(t.action("ease-in"));
    expect(t.links).toEqual([first,{...second,curve:"ease-in"}]);
    t.choose("Move cable to","start"); t.click(t.action("Move"));
    expect(t.links[1]).toEqual({...second,to:{at:"voice",item:"start"},curve:"ease-in"});
    expect(t.target.querySelectorAll("section.drawer").length).toBe(1);
    expect(t.named("Cables for pitch").getAttribute("aria-expanded")).toBe("false");
    t.choose("Feed start",JSON.stringify({at:"other",item:"out"})); t.click(t.action("Connect"));
    expect(t.links.at(-1)).toMatchObject({from:{at:"other",item:"out"},to:{at:"voice",item:"start"}});
    t.click(t.named("Disconnect osc · out"));
    expect(t.links.some(link=>"item" in link.from && link.from.at==="osc")).toBe(false);
    expect(t.values).not.toHaveBeenCalled();
  } finally {await t.close();}
});

it("drags a source onto a socket or into free space, preserving its map and ignoring invalid or cancelled drops",async()=>{
  const t=setup();
  let hit:Element|null=null;
  const hitTest=vi.spyOn(document,"elementFromPoint").mockImplementation(()=>hit);
  function drag(source:string,to:Element|null,end:"pointerup"|"pointercancel"="pointerup"){
    const button=t.named("Edit "+source+" · out cable"); hit=to;
    for(const [type,x] of [["pointerdown",2],["pointermove",30],[end,30]] as const){
      button.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,pointerId:1,clientX:x,clientY:12}));
      flushSync();
    }
  }
  try {
    t.click(t.named("Cables for pitch"));
    drag("dial",t.named("Cables for trigger"));
    expect(t.links).toEqual([first,second]);
    drag("dial",t.named("Cables for start"),"pointercancel");
    expect(t.links).toEqual([first,second]);
    drag("dial",t.named("Cables for start"));
    expect(t.links).toEqual([{...first,to:{at:"voice",item:"start"}},second]);
    drag("dial",document.body);
    expect(t.links).toEqual([second]);
    expect(t.values).not.toHaveBeenCalled();
  } finally {hitTest.mockRestore();await t.close();}
});

it("opens the moved cable in a populated inlet and rejects a duplicate source there", async () => {
  const existing = { ...first, to: {at:"voice",item:"start"} };
  const t = setup([existing, first, second]);
  try {
    t.click(t.named("Cables for pitch"));
    const choices = () => Array.from(t.target.querySelector<HTMLSelectElement>('[aria-label="Move cable to"]')!.options, option=>option.value);
    expect(choices()).not.toContain("start");
    t.click(t.named("Edit osc · out cable"));
    expect(choices()).toContain("start");
    t.choose("Move cable to","start");
    t.click(t.action("Move"));
    expect(t.named("Edit osc · out cable").getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(t.named("Cables for start"));
    expect(t.links).toEqual([existing,first,{...second,to:existing.to}]);
  } finally { await t.close(); }
});
