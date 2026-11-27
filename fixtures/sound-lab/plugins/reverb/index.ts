import type { PluginApi, SoundFactory } from "osct-plugin-api";
import { roomImpulse, roomKey } from "./impulse";

const reverb: SoundFactory = ({context, settings, live}) => {
  const input = context.createGain(), dry = context.createGain(), output = context.createGain();
  input.connect(dry).connect(output);
  const split = context.createChannelSplitter(2), merge = context.createChannelMerger(2);
  const same = [context.createGain(), context.createGain()], cross = [context.createGain(), context.createGain()];
  let width = live.values.width;
  for (let i=0; i<2; i++) {
    same[i].gain.value = (1+width)/2; cross[i].gain.value = (1-width)/2;
    split.connect(same[i],i); same[i].connect(merge,0,i);
    split.connect(cross[i],i); cross[i].connect(merge,0,1-i);
  }
  const wet = context.createGain(); merge.connect(wet).connect(output);
  const room = () => ({size:Number(settings.size ?? .5), decay:Number(settings.decay ?? 1.5), damp:Number(settings.damp ?? 4000)});
  let wanted = roomKey(context.sampleRate,room()), pending = false, disposed = false, held = false;
  let bypass = settings.bypass === true, mix = live.values.mix, predelay = live.values.predelay;
  let readyKey = "";
  dry.gain.value = 1; wet.gain.value = 0;

  function branch(buffer: AudioBuffer) {
    const feed = context.createGain(), delay = context.createDelay(.25), convolver = context.createConvolver(), level = context.createGain();
    delay.delayTime.value = predelay;
    feed.gain.value = held ? 0 : 1;
    convolver.normalize = false; convolver.buffer = buffer;
    level.gain.value = 0; level.gain.setTargetAtTime(1,context.currentTime,.001);
    input.connect(feed).connect(delay).connect(convolver).connect(level).connect(split);
    return { feed, delay, level, duration:buffer.duration, close() {
      input.disconnect(feed); feed.disconnect(); delay.disconnect(); convolver.disconnect(); level.disconnect();
    } };
  }
  type Branch = ReturnType<typeof branch>;
  let current: Branch | undefined, old: Branch | undefined, timer: ConstantSourceNode | undefined;
  function dropOld() {
    if (timer) { timer.onended = null; timer.disconnect(); timer = undefined; }
    old?.close(); old = undefined;
  }
  function retire(keepTail: boolean) {
    if (!current) return;
    dropOld(); old = current; current = undefined;
    old.feed.gain.value = 0;
    const now = context.currentTime;
    if (!keepTail) {
      old.level.gain.cancelAndHoldAtTime(now);
      old.level.gain.linearRampToValueAtTime(0,now+.005);
    }
    timer = context.createConstantSource();
    timer.onended = dropOld; timer.start(now); timer.stop(now+(keepTail ? old.duration+predelay+.005 : .005));
  }
  function gates() {
    const now = context.currentTime, active = !bypass && !!current;
    if (current) current.feed.gain.value = held || bypass ? 0 : 1;
    dry.gain.setTargetAtTime(held ? 0 : active ? 1-mix : 1,now,.001);
    wet.gain.setTargetAtTime(held || bypass ? 0 : mix,now,.001);
  }
  async function rebuild() {
    if (pending || bypass || disposed) return;
    const next = room(), key = roomKey(context.sampleRate,next);
    pending = true;
    try {
      const buffer = await roomImpulse(context,next);
      if (disposed || bypass || key !== wanted) return;
      retire(held); current = branch(buffer); readyKey = key; gates();
    } catch (error) {
      if (!disposed) console.warn("[sound] generated reverb",error);
    } finally {
      pending = false;
      if (!disposed && !bypass && key !== wanted && readyKey !== wanted) void rebuild();
    }
  }
  void rebuild();
  return {
    input, output,
    tick() {
      const key = roomKey(context.sampleRate,room());
      const changed = key !== wanted || bypass !== (settings.bypass === true);
      wanted = key;
      if ((settings.bypass === true) !== bypass) {
        bypass = settings.bypass === true;
        if (bypass) { retire(false); readyKey = ""; }
        else dropOld();
        gates();
      }
      if (changed && readyKey !== wanted) void rebuild();
      if (predelay !== live.values.predelay) {
        predelay = live.values.predelay; current?.delay.delayTime.setTargetAtTime(predelay,context.currentTime,.005);
      }
      if (mix !== live.values.mix) { mix = live.values.mix; gates(); }
      if (width !== live.values.width) {
        width = live.values.width;
        for (const g of same) g.gain.setTargetAtTime((1+width)/2,context.currentTime,.005);
        for (const g of cross) g.gain.setTargetAtTime((1-width)/2,context.currentTime,.005);
      }
    },
    hold() { held = true; gates(); }, resume() { held = false; gates(); },
    dispose() {
      disposed = true; dropOld(); current?.close(); current = undefined;
      for (const node of [input,dry,wet,split,merge,...same,...cross,output]) node.disconnect();
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("reverb", {
    label:"Reverb",description:"Generated stereo room response",
    fields:{
      size:{kind:"number",label:"Size",min:0,max:1,default:.5},
      decay:{kind:"number",label:"Decay (s)",min:.1,max:8,default:1.5},
      damp:{kind:"number",label:"Damping (Hz)",min:20,max:20000,default:4000},
      bypass:{kind:"toggle",label:"Bypass"},
    },
    interface:{
      in:{signal:"audio"},out:{signal:"audio",direction:"out"},
      predelay:{signal:"control",min:0,max:.25,default:0,unit:"s"},
      width:{signal:"control",min:0,max:1,default:1},mix:{signal:"control",min:0,max:1,default:.25},
    },
  },reverb);
}
