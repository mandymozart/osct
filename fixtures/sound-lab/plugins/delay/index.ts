import type { PluginApi, SoundFactory } from "osct-plugin-api";

const delay: SoundFactory = ({context, settings, live}) => {
  // The native Web Audio feedback path uses a render quantum (128 frames on baseline contexts).
  const quantum = (context as AudioContext & { renderQuantumSize?: number }).renderQuantumSize ?? 128;
  const floor = quantum / context.sampleRate;
  const input = context.createGain(), output = context.createGain(), dry = context.createGain();
  input.connect(dry).connect(output);
  let held = false;
  let bypass = settings.bypass === true;
  let mix = live.values.mix;
  const time = () => Math.max(floor, Math.min(2, live.values.time));
  const retiring = new Set<() => void>();
  function build() {
    const feed = context.createGain(), wet = context.createGain();
    const line = context.createDelay(2);
    const loop = context.createDelay(2);
    const sum = context.createGain();
    line.channelCount = 2;
    line.channelCountMode = "explicit";
    feed.gain.value = held ? 0 : 1;
    wet.gain.value = held ? 0 : mix;
    line.delayTime.value = time();
    // The native cycle contributes one processing quantum. The acyclic first tap does not.
    loop.delayTime.value = Math.max(0, time()-floor);
    input.connect(feed).connect(line).connect(sum).connect(wet).connect(output);
    const splitter = context.createChannelSplitter(2), merger = context.createChannelMerger(2);
    const same = [context.createGain(), context.createGain()];
    const cross = [context.createGain(), context.createGain()];
    let damping = live.values.damp;
    function lowpass() {
      const pole = Math.exp(-2 * Math.PI * Math.min(damping, context.sampleRate * .49) / context.sampleRate);
      return context.createIIRFilter([1-pole], [1,-pole]);
    }
    let filter = lowpass();
    sum.connect(filter).connect(splitter);
    let lastTime = time(), fb = live.values.feedback, spread = live.values.spread;
    for (let i=0; i<2; i++) {
      same[i].gain.value = fb * (1-spread);
      cross[i].gain.value = fb * spread;
      splitter.connect(same[i],i); same[i].connect(merger,0,i);
      splitter.connect(cross[i],i); cross[i].connect(merger,0,1-i);
    }
    merger.connect(loop).connect(sum);
    let timer: ConstantSourceNode | undefined;
    function close() {
      retiring.delete(close);
      if (timer) { timer.onended = null; timer.disconnect(); }
      input.disconnect(feed);
      for (const n of [feed,line,loop,sum,filter,splitter,...same,...cross,merger,wet]) n.disconnect();
    }
    return {
      retire() {
        feed.gain.value = 0;
        const now = context.currentTime;
        wet.gain.cancelAndHoldAtTime(now);
        wet.gain.linearRampToValueAtTime(0, now+.005);
        timer = context.createConstantSource();
        timer.onended = close;
        retiring.add(close);
        timer.start(now); timer.stop(now+.005);
      },
      gate() {
        feed.gain.value = held ? 0 : 1;
        wet.gain.setTargetAtTime(held ? 0 : mix, context.currentTime, .001);
      },
      tick() {
        const now = context.currentTime;
        if (time() !== lastTime) {
          line.delayTime.setTargetAtTime(lastTime = time(), now, .12);
          loop.delayTime.setTargetAtTime(lastTime-floor, now, .12);
        }
        if (damping !== live.values.damp) {
          damping = live.values.damp;
          sum.disconnect(filter); filter.disconnect(); filter = lowpass();
          sum.connect(filter).connect(splitter);
        }
        if (fb !== live.values.feedback || spread !== live.values.spread) {
          fb = live.values.feedback; spread = live.values.spread;
          for (const gain of same) gain.gain.setTargetAtTime(fb*(1-spread), now, .005);
          for (const gain of cross) gain.gain.setTargetAtTime(fb*spread, now, .005);
        }
      },
      close,
    };
  }
  let branch = bypass ? undefined : build();
  dry.gain.value = bypass ? 1 : 1-mix;
  function gate() {
    dry.gain.setTargetAtTime(held ? 0 : bypass ? 1 : 1-mix, context.currentTime, .001);
    branch?.gate();
  }
  return {
    input, output,
    read(name) { if (name === "minimumDelay") return floor; },
    tick() {
      const changeBypass = (settings.bypass === true) !== bypass;
      const changeMix = live.values.mix !== mix;
      mix = live.values.mix;
      if (changeBypass) {
        bypass = settings.bypass === true;
        for (const close of retiring) close();
        branch?.retire();
        branch = bypass ? undefined : build();
      }
      if (changeMix || changeBypass) gate();
      branch?.tick();
    },
    hold() { held = true; gate(); },
    resume() { held = false; gate(); },
    dispose() { for (const close of retiring) close(); branch?.close(); input.disconnect(); dry.disconnect(); output.disconnect(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("delay", {
    label:"Delay", description:"Stereo delay with damped same-channel and cross-channel feedback",
    fields:{bypass:{kind:"toggle",label:"Bypass"}},
    interface:{
      in:{signal:"audio"},out:{signal:"audio",direction:"out"},
      time:{signal:"control",min:.001,max:2,default:.25,unit:"s"},
      feedback:{signal:"control",min:0,max:.95,default:.35},
      damp:{signal:"control",min:20,max:20000,default:2200,unit:"Hz"},
      mix:{signal:"control",min:0,max:1,default:.25},
      spread:{signal:"control",min:0,max:1,default:1},
    },
  },delay);
}
