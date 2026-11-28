import { clamp, smooth } from "./parameters";
import type { Runtime, SoundLive, Values } from "./runtime";

export type BusSendTap = "pre" | "post";

export interface BusChannel extends Runtime {
  readonly input: GainNode;
  readonly output: GainNode;
  setEligible(eligible: boolean, immediate?: boolean): void;
  connectSend(tap: BusSendTap, target: AudioNode, amount: number): () => void;
}

export function createBusChannel(context: AudioContext, settings: Values, live: SoundLive): BusChannel {
  const gate = context.createGain();
  const pan = context.createStereoPanner();
  const fader = context.createGain();
  // Upmix mono to stereo before panning to preserve its centre level at unity.
  pan.channelCount = 2;
  pan.channelCountMode = "explicit";
  const authoredPan = () => typeof settings.pan === "number" ? clamp(settings.pan, -1, 1) : 0;
  pan.pan.value = authoredPan();
  fader.gain.value = live.values.gain;
  gate.connect(pan);
  pan.connect(fader);

  let eligible = true;
  return {
    input: gate,
    output: fader,
    setEligible(next, immediate = false) {
      if (eligible === next) return;
      eligible = next;
      if (immediate) gate.gain.value = next ? 1 : 0;
      else smooth(gate.gain, next ? 1 : 0, context);
    },
    connectSend(tap, target, amount) {
      const source = tap === "pre" ? pan : fader;
      const send = context.createGain();
      send.gain.value = clamp(amount, 0, 1);
      source.connect(send);
      send.connect(target);
      return () => {
        source.disconnect(send);
        send.disconnect();
      };
    },
    tick() {
      smooth(pan.pan, live.values.pan ?? authoredPan(), context);
      smooth(fader.gain, live.values.gain, context);
    },
    dispose() {
      gate.disconnect();
      pan.disconnect();
      fader.disconnect();
    },
  };
}
