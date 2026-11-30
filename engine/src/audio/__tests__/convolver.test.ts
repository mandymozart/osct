import { describe, expect, it, vi } from "vitest";
import { applySound } from "../sound";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { register } from "../../../../fixtures/sound-lab/plugins/convolver";

function fixture() {
  const node = () => ({connect:vi.fn(dest=>dest),disconnect:vi.fn()});
  const param = () => ({value:1,setTargetAtTime:vi.fn(),cancelAndHoldAtTime:vi.fn(),linearRampToValueAtTime:vi.fn()});
  const gain = () => ({...node(),gain:param()});
  const effect = () => ({...node(),normalize:true,buffer:null as AudioBuffer | null});
  const effects: ReturnType<typeof effect>[] = [];
  const context = {state:"running",currentTime:1,sampleRate:48000,destination:node(),createGain:gain,
    createDynamicsCompressor:()=>({...node(),knee:param(),ratio:param(),threshold:param()}),
    createDelay:()=>({...node(),delayTime:param()}),createConstantSource:()=>({...node(),start:vi.fn(),stop:vi.fn(),onended:null}),
    createConvolver:()=>{const fx=effect(); effects.push(fx); return fx;}};
  return {context:context as unknown as AudioContext,effects};
}
function ir(left: number,right: number) {
  const channels=[new Float32Array([left,0]),new Float32Array([0,right])];
  return {duration:.025,getChannelData:(c:number)=>channels[c]} as unknown as AudioBuffer;
}
describe("project convolver",()=>{
  it("isolates a live sibling, a replaced placement and a superseded pending trim",async()=>{
    const {context,effects}=fixture(), sample=vi.fn();
    const pinA={url:"/high/a.mp3",sha256:"a".repeat(64)},pinB={url:"/high/b.mp3",sha256:"b".repeat(64)};
    const impulsePins=new Map([["/library/a",pinA],["/library/b",pinB]]);
    const A=ir(1,-.25),B=ir(-.5,.25),shortB=ir(-.5,0);
    let finishA!: (buf:AudioBuffer)=>void,finishLongB!: (buf:AudioBuffer)=>void;
    const aPending=new Promise<AudioBuffer>(resolve=>{finishA=resolve});
    const longPending=new Promise<AudioBuffer>(resolve=>{finishLongB=resolve});
    const loadImpulse=vi.fn().mockResolvedValueOnce(B).mockReturnValueOnce(aPending).mockReturnValueOnce(longPending).mockResolvedValueOnce(shortB);
    const make=(src:string)=>applySound({modules:{fx:{module:"convolver",src}},links:[{from:{at:"fx",item:"out"},to:{at:"master",item:"in"}}]},
      {context,sample,impulsePins,loadImpulse});
    installPlugin("projectIR",{register});
    const sibling=make("/library/b"),old=make("/library/a");
    await Promise.resolve();old.dispose();
    const next=make("/library/b");
    try {
      next.tune("fx",{length:.015});next.tick(0);await Promise.resolve();
      finishA(A);finishLongB(B);await Promise.resolve();
      expect(loadImpulse.mock.calls).toEqual([[pinB,0],[pinA,0],[pinB,0],[pinB,.015]]);
      expect(effects.map(e=>e.buffer)).toEqual([B,shortB]);
      expect(effects.every(e=>!e.normalize)).toBe(true);
      next.dispose();
      expect(effects[1].disconnect).toHaveBeenCalledTimes(1);
      expect(effects[0].disconnect).not.toHaveBeenCalled();
      expect(sample).not.toHaveBeenCalled();
    } finally { next.dispose();sibling.dispose();uninstallPlugin("projectIR"); }
  });
});
