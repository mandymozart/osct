import type { PluginApi, SoundFactory } from "osct-plugin-api";

// sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4: the preset bus delay send.
const createDelay: SoundFactory = ({ context, live, settings }) => {
  const input = context.createGain();
  const first = context.createDelay(1);
  const second = context.createDelay(1);
  const firstFeedback = context.createGain();
  const secondFeedback = context.createGain();
  const tone = context.createBiquadFilter();
  const left = context.createStereoPanner();
  const right = context.createStereoPanner();
  const mix = context.createGain();
  const dry = context.createGain();
  const output = context.createGain();
  let insert = settings.mode === "insert";
  dry.gain.value = insert ? 1 : 0;

  tone.type = "lowpass";
  tone.frequency.value = 2200;
  input.connect(first);
  first.connect(tone).connect(firstFeedback).connect(second);
  second.connect(secondFeedback).connect(first);
  tone.connect(left).connect(mix);
  second.connect(right).connect(mix);
  mix.connect(output);
  input.connect(dry).connect(output);

  let time = NaN;
  let feedback = NaN;
  let width = NaN;
  let level = NaN;
  const tune = () => {
    const now = context.currentTime;
    const { dtime, dfb, dwidth, dmix } = live.values;
    const nextInsert = settings.mode === "insert";
    if (nextInsert !== insert) {
      dry.gain.setTargetAtTime(nextInsert ? 1 : 0, now, .005);
      insert = nextInsert;
    }
    if (dtime !== time) {
      first.delayTime.setTargetAtTime(dtime, now, .12);
      second.delayTime.setTargetAtTime(dtime, now, .12);
      time = dtime;
    }
    if (dfb !== feedback) {
      firstFeedback.gain.setTargetAtTime(dfb, now, .02);
      secondFeedback.gain.setTargetAtTime(dfb, now, .02);
      feedback = dfb;
    }
    if (dwidth !== width) {
      left.pan.setTargetAtTime(-dwidth, now, .03);
      right.pan.setTargetAtTime(dwidth, now, .03);
      width = dwidth;
    }
    if (dmix !== level) {
      mix.gain.setTargetAtTime(dmix, now, .02);
      level = dmix;
    }
  };
  tune();
  return {
    input,
    output,
    tick: tune,
    dispose() {
      for (const node of [input, first, second, firstFeedback, secondFeedback, tone, left, right, mix, dry, output]) node.disconnect();
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("samaDelay", {
    label: "sama Delay",
    description: "Stereo ping-pong echo. Wet mode uses an external dry path. Insert mode adds a unity dry path.",
    fields: { mode: { kind: "choice", label: "Mode", options: ["wet", "insert"] } },
    interface: {
      in: { signal: "audio" },
      dtime: { signal: "control", min: .03, max: .9, default: .41, unit: "s" },
      dfb: { signal: "control", min: 0, max: .85, default: .3 },
      dmix: { signal: "control", min: 0, max: 1, default: .32 },
      dwidth: { signal: "control", min: 0, max: 1, default: .6 },
      out: { signal: "audio", direction: "out" },
    },
  }, createDelay);
}
