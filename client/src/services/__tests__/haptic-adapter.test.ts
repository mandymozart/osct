import { expect, it, vi } from "vitest";
import vectors from "../../../../fixtures/haptics/pattern-vectors.json";
import { vibrationPattern } from "@shared/types/vibration-pattern";
import { pluginSoundSpecs, soundModuleProblems, soundSpecProblems, type SoundModuleSpec } from "@shared/types/sound";
import { dispatchAuthoredHaptic } from "../haptic-adapter";

const spec: SoundModuleSpec = {description:"Vibration", fields:{pattern:{kind:"vibrationPattern", label:"Pattern"}},
  interface:{trigger:{signal:"event"}}};

it("uses the same pattern grammar for parsed placements and registered field validation", () => {
  // `haptic` is the built-in module (SOUND_MODULES); a plugin may declare the same field descriptor under its own type
  expect(soundSpecProblems("haptic",spec)).not.toEqual([]);
  expect(soundSpecProblems("buzz",spec)).toEqual([]);
  expect(soundSpecProblems("buzz",{...spec,fields:{pattern:{...spec.fields!.pattern,default:"10"}}})).not.toEqual([]);
  expect(soundSpecProblems("buzz",{...spec,fields:{rhythm:{kind:"vibrationPattern",label:"Rhythm"}}})).not.toEqual([]);
  pluginSoundSpecs.set("buzz",spec);
  try {
    for (const [values, expected] of vectors as [Record<string,unknown>,number[] | null][]) {
      expect(vibrationPattern(values)).toEqual(expected);
      expect(soundModuleProblems({module:"haptic",values},"place").length===0).toBe(expected!==null);
      expect(soundModuleProblems({module:"buzz",values},"place").length===0).toBe(expected!==null);
    }
    expect(vibrationPattern({pattern:undefined})).toBeNull();
  } finally { pluginSoundSpecs.delete("buzz"); }
});

it("delivers the exact sequence inline once, including native decline or exception", () => {
  const pattern=vibrationPattern({pattern:"12,35,24"});
  for (const outcome of ["success","decline","throw"]) {
    const trace:string[]=["entry"];
    const native=vi.fn(()=>{trace.push("native");if(outcome==="throw")throw Error("declined");return outcome==="success";});
    const fallback=vi.fn();
    dispatchAuthoredHaptic(pattern,true,true,undefined,native,fallback);
    trace.push("return");
    expect(native.mock.calls).toEqual([[[12,35,24]]]);
    expect(trace).toEqual(["entry","native","return"]);
    expect(fallback).not.toHaveBeenCalled();
  }
});

it("permits one switch fallback only during the eligible trusted click", () => {
  const fallback=vi.fn(), native=vi.fn(()=>true);
  const click={isTrusted:true,type:"click",eventPhase:Event.CAPTURING_PHASE} as Event;
  dispatchAuthoredHaptic([10],true,true,click,undefined,fallback);
  for(const event of [undefined,new Event("click"),{...click,eventPhase:Event.NONE},{...click,type:"pointerdown"}]){
    dispatchAuthoredHaptic([10],true,true,event as Event,undefined,fallback);
  }
  expect(fallback).toHaveBeenCalledTimes(1);
  for(const [pattern,enabled,activated] of [[null,true,true],[[10],false,true],[[10],true,false]] as const){
    dispatchAuthoredHaptic(pattern && [...pattern],enabled,activated,click,native,fallback);
  }
  expect(native).not.toHaveBeenCalled();
  expect(fallback).toHaveBeenCalledTimes(1);
});
