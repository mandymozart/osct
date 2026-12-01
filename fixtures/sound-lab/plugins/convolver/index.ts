import type { PluginApi, SoundFactory } from "osct-plugin-api";

const convolver: SoundFactory = ({context, id, src, impulse, settings, live}) => {
  const input = context.createGain(), dry = context.createGain(), wet = context.createGain(), output = context.createGain();
  input.connect(dry).connect(output); wet.connect(output);
  dry.gain.value = 1; wet.gain.value = 0;
  let held = false, disposed = false, bypass = settings.bypass === true;
  let length = Number(settings.length ?? 0);
  let {mix, gain, predelay} = live.values;
  let generation = 0;

  function branch(buffer: AudioBuffer) {
    const feed = context.createGain(), delay = context.createDelay(.25), effect = context.createConvolver(), level = context.createGain();
    effect.normalize = false; effect.buffer = buffer;
    delay.delayTime.value = predelay;
    feed.gain.value = held ? 0 : 1;
    level.gain.value = 1;
    input.connect(feed).connect(delay).connect(effect).connect(level).connect(wet);
    return {feed,delay,level,duration:buffer.duration,close() {
      input.disconnect(feed); feed.disconnect(); delay.disconnect(); effect.disconnect(); level.disconnect();
    }};
  }
  type Branch = ReturnType<typeof branch>;
  let current: Branch | undefined, retiring: Branch | undefined, timer: ConstantSourceNode | undefined;
  function clearRetiring() {
    if (timer) { timer.onended = null; timer.disconnect(); timer = undefined; }
    retiring?.close(); retiring = undefined;
  }
  function retire(keepTail: boolean) {
    if (!current) return;
    clearRetiring();
    retiring = current; current = undefined;
    retiring.feed.gain.value = 0;
    const now = context.currentTime;
    if (!keepTail) {
      retiring.level.gain.cancelAndHoldAtTime(now);
      retiring.level.gain.linearRampToValueAtTime(0, now + .005);
    }
    timer = context.createConstantSource();
    timer.onended = clearRetiring; timer.start(now); timer.stop(now + .005 + (keepTail ? retiring.duration + predelay : 0));
  }
  function gates() {
    const active = !!current && !bypass;
    if (current) current.feed.gain.value = held || bypass ? 0 : 1;
    dry.gain.setTargetAtTime(held ? 0 : active ? 1 - mix : 1, context.currentTime, .001);
    wet.gain.setTargetAtTime(held || !active ? 0 : mix * 10 ** (gain / 20), context.currentTime, .001);
  }
  async function load() {
    const request = ++generation;
    retire(held && !bypass); gates();
    if (bypass || disposed) return;
    try {
      if (!src || !impulse) throw new Error("Missing pinned IR delivery.");
      const buffer = await impulse(length);
      if (disposed || request !== generation) return;
      current = branch(buffer); gates();
    } catch (error) {
      if (!disposed && request === generation) console.warn("[sound] convolver", id, error);
    }
  }
  void load();
  return {
    input, output,
    tick() {
      const nextLength = Number(settings.length ?? 0);
      if (nextLength !== length || bypass !== (settings.bypass === true)) {
        if (bypass) clearRetiring();
        length = nextLength; bypass = settings.bypass === true; void load();
      }
      if (predelay !== live.values.predelay) {
        predelay = live.values.predelay; current?.delay.delayTime.setTargetAtTime(predelay,context.currentTime,.005);
      }
      if (mix !== live.values.mix || gain !== live.values.gain) {
        mix = live.values.mix; gain = live.values.gain; gates();
      }
    },
    hold() { held = true; gates(); }, resume() { held = false; gates(); },
    dispose() {
      disposed = true; generation++; clearRetiring(); current?.close(); current = undefined;
      input.disconnect(); dry.disconnect(); wet.disconnect(); output.disconnect();
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("convolver", {
    label:"Convolver", description:"Stereo convolution with a pinned Library impulse response", src:"audio",
    fields:{
      src:{kind:"audio",label:"IR"},length:{kind:"number",label:"Length (s)",min:0,max:60,default:0},
      bypass:{kind:"toggle",label:"Bypass"},
    },
    interface:{
      in:{signal:"audio"},out:{signal:"audio",direction:"out"},
      gain:{signal:"control",min:-60,max:12,default:0,unit:"dB"},
      predelay:{signal:"control",min:0,max:.25,default:0,unit:"s"},
      mix:{signal:"control",min:0,max:1,default:.25},
    },
  },convolver);
}
