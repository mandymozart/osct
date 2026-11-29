import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import Picker from "../components/faces/AssignRoutePicker.svelte";
import { editAssignRoute, isAssignRoute, type AssignPatch, type AssignRoute, type RouteSelection } from "../logic/assign-route";
import { projectAssignThreads } from "../logic/assign-threads";
import { project } from "../logic/project";
import type { SoundData, SoundLink } from "@shared/types/sound";

function fixture() {
  const route=(at:string,id:string):AssignRoute=>({assign:id,from:{at,item:"out"},to:{at:"claw",item:"pitch"},depth:.25});
  const a=route("A","alpha"),b=route("B","beta");
  const ordinary:SoundLink={from:a.from,to:a.to,depth:.4,curve:"ease-out"};
  const sound:SoundData={modules:{A:{module:"lfo"},B:{module:"lfo"},claw:{module:"sampler",values:{pitch:3}}},links:[a,b,ordinary]};
  const owner="scene:lab";
  const state=$state({links:sound.links});
  const members=()=>{
    const graph={...sound,links:state.links};
    const view=project({scenes:[{id:"lab",label:"Lab",targets:[],sound:graph}]},{level:"scene",scene:"lab"});
    return projectAssignThreads(view,graph,new Set(graph.links.filter(isAssignRoute))).threads.flatMap(t=>t.members);
  };
  const onselect=vi.fn();
  const ui=mount(Picker,{target:document.body,props:{owner,label:"Pitch cables",get members(){return members();},onselect,
    onedit:(s:RouteSelection,patch:AssignPatch|null)=>{state.links=editAssignRoute(owner,state.links,s,patch);}}});
  const button=(text:string)=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.includes(text))!;
  const key=(el:Element,k:string)=>el.dispatchEvent(new KeyboardEvent("keydown",{key:k,bubbles:true,cancelable:true}));
  return {ui,state,sound,b,ordinary,button,key,onselect};
}

it("selects by route ID and edits through zero without changing the other source, base or ordinary cable",async()=>{
  const f=fixture();
  try{
    f.button("Pitch cables").click();await flushSync();f.button("A · out").click();flushSync();
    expect(f.onselect).toHaveBeenLastCalledWith({owner:"scene:lab",routeId:"alpha"});
    const slider=document.querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.focus();
    for(let n=0;n<50;n++){f.key(slider,"ArrowLeft");flushSync();if(n===24)expect(f.state.links[0].depth).toBe(0);}
    expect(f.state.links[0].depth).toBe(-.25);
    f.state.links=[f.ordinary,f.b,f.state.links[0]];flushSync();
    expect(f.button("A · out").getAttribute("aria-pressed")).toBe("true");
    f.button("Remove").click();flushSync();await Promise.resolve();
    expect(f.state.links).toEqual([f.ordinary,f.b]);expect(f.sound.modules.claw.values?.pitch).toBe(3);
    expect(f.onselect).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).toBe(f.button("B · out"));
  }finally{await unmount(f.ui);}
});

it("keeps touch depth provisional until release and discards cancelled gestures",async()=>{
  const f=fixture();
  try{
    f.button("Pitch cables").click();flushSync();f.button("A · out").click();flushSync();
    const slider=document.querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.setPointerCapture=vi.fn();
    const pointer=(type:string)=>slider.dispatchEvent(new PointerEvent(type,{pointerId:4,pointerType:"touch",bubbles:true}));
    const move=(v:string)=>{slider.value=v;slider.dispatchEvent(new Event("input",{bubbles:true}));flushSync();};
    for(const cancel of ["pointercancel","Escape","pointerup"]){
      pointer("pointerdown");move("0");move("-0.25");expect(f.state.links[0].depth).toBe(.25);
      if(cancel==="Escape")f.key(slider,"Escape");else pointer(cancel);
      flushSync();expect(f.state.links[0].depth).toBe(cancel==="pointerup"?-.25:.25);
    }
    expect(f.state.links.slice(1)).toEqual([f.b,f.ordinary]);
  }finally{await unmount(f.ui);}
});
