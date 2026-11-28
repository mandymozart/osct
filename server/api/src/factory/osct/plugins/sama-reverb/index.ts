import type { PluginApi, SoundFactory } from "osct-plugin-api";

// sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4: impulse and the preset bus reverb send.
const responses = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>();
const cachedRoomLimit = 8;

function impulse(context: BaseAudioContext, key: number) {
  let rooms = responses.get(context);
  if (!rooms) {
    rooms = new Map();
    responses.set(context, rooms);
  }
  const cached = rooms.get(key);
  if (cached) {
    rooms.delete(key);
    rooms.set(key, cached);
    return cached;
  }
  const length = Math.round(context.sampleRate * key / 10);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3.2;
    }
  }
  rooms.set(key, buffer);
  if (rooms.size > cachedRoomLimit) {
    const oldest = rooms.keys().next();
    if (!oldest.done) rooms.delete(oldest.value);
  }
  return buffer;
}

const createReverb: SoundFactory = ({ context, live, settings }) => {
  const input = context.createGain();
  const convolver = context.createConvolver();
  const split = context.createChannelSplitter(2);
  const left = context.createStereoPanner();
  const right = context.createStereoPanner();
  const mix = context.createGain();
  const dry = context.createGain();
  const output = context.createGain();
  let insert = settings.mode === "insert";
  dry.gain.value = insert ? 1 : 0;
  input.connect(convolver);
  convolver.connect(split);
  split.connect(left, 0).connect(mix);
  split.connect(right, 1).connect(mix);
  mix.connect(output);
  input.connect(dry).connect(output);

  const defaultSize = live.values.rsize;
  let room = NaN;
  let width = NaN;
  let level = NaN;
  const tune = () => {
    const now = context.currentTime;
    const { rwidth, rmix } = live.values;
    const nextInsert = settings.mode === "insert";
    if (nextInsert !== insert) {
      dry.gain.setTargetAtTime(nextInsert ? 1 : 0, now, .005);
      insert = nextInsert;
    }
    // An impulse swap is an authored change. Audio modulation still controls the wet level and width.
    const size = typeof settings.rsize === "number" ? settings.rsize : defaultSize;
    const key = Math.round(Math.max(.2, Math.min(3, size)) * 10);
    if (key !== room) {
      convolver.buffer = impulse(context, key);
      room = key;
    }
    if (rwidth !== width) {
      left.pan.setTargetAtTime(-rwidth, now, .03);
      right.pan.setTargetAtTime(rwidth, now, .03);
      width = rwidth;
    }
    if (rmix !== level) {
      mix.gain.setTargetAtTime(rmix, now, .02);
      level = rmix;
    }
  };
  tune();
  return {
    input,
    output,
    tick: tune,
    dispose() {
      for (const node of [input, convolver, split, left, right, mix, dry, output]) node.disconnect();
      convolver.buffer = null;
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("samaReverb", {
    label: "sama Reverb",
    description: "Stereo reverb with independent width and room size. Wet mode uses an external dry path. Insert mode adds a unity dry path.",
    fields: { mode: { kind: "choice", label: "Mode", options: ["wet", "insert"] } },
    interface: {
      in: { signal: "audio" },
      rsize: { signal: "control", min: .2, max: 3, default: 1.6, unit: "s" },
      rmix: { signal: "control", min: 0, max: 1.5, default: 1.14 },
      rwidth: { signal: "control", min: 0, max: 1, default: .8 },
      out: { signal: "audio", direction: "out" },
    },
  }, createReverb);
}
