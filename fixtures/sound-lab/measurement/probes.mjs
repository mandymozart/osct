import assert from "node:assert/strict";

export const rate = 48000;
export const probeStarts = [5760, 16320, 26880, 37440];
export const probeFrames = 1536;
export const tailFrames = 7200;
export const sustain = [49920, 105600];
export const sourceFrames = 112640;
export const layoutChannels = { mono: 1, stereo: 2 };

export function probeWav(layout) {
  const channels = layoutChannels[layout];
  assert.ok(channels);
  const wav = Buffer.alloc(44 + sourceFrames * channels * 4);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20); // IEEE Float32 WAV
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * channels * 4, 28);
  wav.writeUInt16LE(channels * 4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  const peak = 10 ** (-12 / 20);
  const sample = (frame, channel, value) =>
    wav.writeFloatLE(value, 44 + 4 * (frame * channels + channel));
  let state = 427;
  const burst = Array.from({ length: probeFrames }, (_, frame) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const envelope = Math.min(1, (frame + 1) / 48, (probeFrames - frame) / 48);
    return peak * envelope * (state / 2 ** 31 - 1);
  });
  const gains = channels === 1
    ? [[1], [1], [1], [1]]
    : [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [index, start] of probeStarts.entries()) {
    burst.forEach((value, frame) =>
      gains[index].forEach((gain, channel) => sample(start + frame, channel, value * gain)));
  }
  const tones = [173, 541, 997, 1499, 2801, 3821, 5987, 8599, 12097];
  const samples = Array.from({ length: sustain[1] - sustain[0] }, (_, frame) => {
    const envelope = Math.min(1, frame / 480, (sustain[1] - sustain[0] - frame - 1) / 480);
    return envelope * tones.reduce((sum, hz, index) =>
      sum + Math.sin(2 * Math.PI * hz * frame / rate + 0.73 * index), 0);
  });
  const scale = peak / samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  samples.forEach((value, frame) => {
    for (let channel = 0; channel < channels; channel++) {
      sample(sustain[0] + frame, channel, value * scale);
    }
  });
  return wav;
}

export function installNativeObservation(wavs) {
  const nativeFetch = window.fetch;
  const edges = [];
  const starts = [];
  const automation = new Map();
  const compressors = [];
  const worklets = new Map();
  const media = [];
  let hrtfReadyFrame;
  let panOverride;
  const control = (id, value) => {
    const input = document.getElementById(id);
    if (value === undefined) {
      input.click();
    } else {
      input.value = String(value);
      input.dispatchEvent(new Event(input.type === "range" ? "input" : "change", { bubbles: true }));
    }
  };

  window.fetch = function (request, ...options) {
    const address = typeof request === "string" ? request : request.url;
    const layout = /\/claw-(mono|stereo)\.wav$/.exec(address)?.[1];
    if (!layout) return nativeFetch.call(this, request, ...options);
    return Promise.resolve(new Response(Uint8Array.from(atob(wavs[layout]), byte => byte.charCodeAt(0)), {
      headers: { "Content-Type": "audio/wav" },
    }));
  };

  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (destination, ...outputs) {
    if (this.context instanceof AudioContext) edges.push({ from: this, to: destination, outputs });
    return connect.call(this, destination, ...outputs);
  };
  const compressor = BaseAudioContext.prototype.createDynamicsCompressor;
  BaseAudioContext.prototype.createDynamicsCompressor = function () {
    const node = compressor.call(this);
    if (this instanceof AudioContext) compressors.push(node);
    return node;
  };
  // The combined graph's Master limiter is an AudioWorkletNode (#442). Record each
  // worklet's processor name so the route check can tell it from the recorder.
  const NativeWorklet = window.AudioWorkletNode;
  if (NativeWorklet) {
    window.AudioWorkletNode = class extends NativeWorklet {
      constructor(context, name, ...rest) {
        super(context, name, ...rest);
        if (context instanceof AudioContext) worklets.set(this, name);
      }
    };
  }
  const videoSource = AudioContext.prototype.createMediaElementSource;
  AudioContext.prototype.createMediaElementSource = function (element) {
    const node = videoSource.call(this, element);
    media.push(node);
    return node;
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    if (this.context instanceof AudioContext && this.buffer) {
      starts.push({ args, channels: this.buffer.numberOfChannels, frames: this.buffer.length,
        time: this.context.currentTime });
    }
    return start.apply(this, args);
  };
  const readAnalyser = AnalyserNode.prototype.getFloatTimeDomainData;
  AnalyserNode.prototype.getFloatTimeDomainData = function (data) {
    readAnalyser.call(this, data);
    if (this.fftSize === 128 && data.some(sample => Math.abs(sample) > 0.01)) {
      hrtfReadyFrame ??= Math.round(this.context.currentTime * this.context.sampleRate);
    }
  };
  for (const name of ["setValueAtTime", "linearRampToValueAtTime"]) {
    const native = AudioParam.prototype[name];
    AudioParam.prototype[name] = function (value, time) {
      const events = automation.get(this) ?? [];
      events.push({ name, value, time });
      automation.set(this, events);
      return native.call(this, value, time);
    };
  }
  const target = AudioParam.prototype.setTargetAtTime;
  AudioParam.prototype.setTargetAtTime = function (value, ...args) {
    return target.call(this, panOverride?.param === this ? panOverride.value : value, ...args);
  };

  window.measureClaw = {
    control, edges, starts, automation, compressors, worklets, media,
    get hrtfReadyFrame() { return hrtfReadyFrame; },
    setPan(param, value) {
      panOverride = { param, value };
      target.call(param, value, clawProof.renderer.context.currentTime, 0.02);
    },
  };
}

export function registerRecorder() {
  class ClawRecorder extends AudioWorkletProcessor {
    constructor({ processorOptions }) {
      super();
      this.frames = processorOptions.frames;
      this.tracks = Array.from({ length: processorOptions.points * 2 }, () => new Float32Array(this.frames));
      this.written = 0;
      this.missing = 0;
      this.silent = Array(processorOptions.points).fill(0);
      this.unexpected = Array(processorOptions.points).fill(0);
    }

    process(inputs) {
      if (this.start === undefined) {
        this.start = currentFrame;
        this.port.postMessage({ armed: true, frame: this.start });
      }
      const offset = currentFrame - this.start;
      const block = Math.max(0, Math.min(128, this.frames - offset));
      this.missing += Math.max(0, Math.min(offset, this.frames) - this.written);
      inputs.forEach((channels, point) => {
        if (channels.length === 0) {
          // Web Audio presents an inactive input as an empty array. The
          // corresponding PCM is silence on both ears at this clock position.
          this.silent[point] += block;
          return;
        }
        if (channels.length !== 2) {
          this.unexpected[point] += block;
          return;
        }
        if (!block) return;
        channels.forEach((samples, ear) =>
          this.tracks[2 * point + ear].set(samples.subarray(0, block), offset));
      });
      this.written = offset + block;
      if (this.written < this.frames) return true;
      this.port.postMessage({ frame: this.start, tracks: this.tracks, missing: this.missing,
        silent: this.silent, unexpected: this.unexpected },
        this.tracks.map(track => track.buffer));
      return false;
    }
  }
  registerProcessor("claw-recorder", ClawRecorder);
}
