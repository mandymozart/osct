import type { PluginApi, SoundFactory } from "osct-plugin-api";
import { processorSource } from "./worklet";

type Insert = "compressor" | "gate" | "limiter";
const name = "osct-dynamics-" + crypto.randomUUID();
const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function prepareDynamics(context: BaseAudioContext) {
  let ready = loaded.get(context);
  if (!ready) {
    const url = URL.createObjectURL(new Blob([processorSource.replace("PROCESSOR_NAME", name)], {type:"text/javascript"}));
    ready = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
      .catch(error => { loaded.delete(context); throw error; });
    loaded.set(context, ready);
  }
  return ready;
}

function insert(type: Insert): SoundFactory {
  return ({context, settings, live}) => {
    const input = context.createGain(), output = context.createGain();
    const key = type === "compressor" ? context.createGain() : undefined;
    const inputs: Record<string, AudioNode> = {in:input};
    if (key) inputs.sidechain = key;
    let keyed = false, disposed = false, node: AudioWorkletNode | undefined;
    const snapshot = (): Record<string, number | boolean> => ({...live.values, bypass:settings.bypass === true, keyed});
    let previous = snapshot();
    function sync() {
      if (!node) return;
      if (previous.keyed === keyed && previous.bypass === (settings.bypass === true) &&
          Object.keys(live.values).every(k => previous[k] === live.values[k])) return;
      previous = snapshot();
      node.port.postMessage(previous);
    }
    void prepareDynamics(context).then(() => {
      if (disposed) return;
      previous = snapshot();
      node = new AudioWorkletNode(context, name, {numberOfInputs:key ? 2 : 1, numberOfOutputs:1,
        outputChannelCount:[2], channelCount:2, channelCountMode:"explicit", processorOptions:{type,state:previous}});
      input.connect(node);
      key?.connect(node,0,1);
      node.connect(output);
    }).catch(error => { if (!disposed) console.error("Dynamics insert failed to initialize", error); });
    return {input, output, inputs, tick:sync,
      connectInput(port) {
        if (port === "sidechain" && key) { keyed = true; sync(); }
        return inputs[port];
      },
      dispose() {
        disposed = true; input.disconnect(); key?.disconnect(); output.disconnect(); node?.port.postMessage(null); node?.disconnect(); node?.port.close();
      },
    };
  };
}

const ports = {in:{signal:"audio"},out:{signal:"audio",direction:"out"}} as const;
const fields = {bypass:{kind:"toggle",label:"Bypass"}} as const;
const control = (min:number,max:number,value:number,unit?:string) => ({signal:"control" as const,min,max,default:value,...(unit ? {unit} : {})});

export function register(api: PluginApi) {
  api.registerSoundModule("compressor",{label:"Compressor",description:"Stereo-linked peak compressor",fields,
    interface:{...ports,sidechain:{signal:"audio"},threshold:control(-80,0,-18,"dB"),ratio:control(1,40,4),
      attack:control(.1,500,10,"ms"),release:control(1,2000,100,"ms")}},insert("compressor"));
  api.registerSoundModule("gate",{label:"Gate",description:"Stereo-linked gate with 3 dB hysteresis",fields,
    interface:{...ports,threshold:control(-80,0,-36,"dB"),attack:control(.1,500,5,"ms"),release:control(1,2000,50,"ms")}},insert("gate"));
  api.registerSoundModule("limiter",{label:"Limiter",description:"Stereo peak limiter with a 10 ms peak hold",fields,
    interface:{...ports,ceiling:control(-24,0,-1,"dB"),release:control(1,2000,50,"ms")}},insert("limiter"));
}
