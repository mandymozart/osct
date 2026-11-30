import { donor } from "/donor.mjs";

const manifest = await fetch("/inputs.json").then(response => response.json());
const rate = 48000;
const duration = 3.2;
const voices = ["noise", "sine", "wind", "fm", "pluck", "grain"];
const registered = new Map();
const api = {
  registerSoundModule(id, spec, factory) {
    if (registered.has(id)) throw new Error("Duplicate registration " + id);
    registered.set(id, { spec, factory });
  },
};
const pluginPaths = [
  ["sama-voice", "samaVoice"], ["sama-noise", "samaNoise"], ["sama-sine", "samaSine"],
  ["sama-wind", "samaWind"], ["sama-fm", "samaFm"], ["sama-pluck", "samaPluck"],
  ["sama-grain", "samaGrain"], ["sama-lfo", "samaLfo"],
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function seedRandom() {
  let seed = 0x215433;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function metrics(buffer) {
  const samples = buffer.getChannelData(0);
  let peak = 0;
  let firstFrame = -1;
  let lastFrame = -1;
  for (let i = 0; i < samples.length; i++) {
    assert(Number.isFinite(samples[i]), "Non-finite PCM");
    const sample = Math.abs(samples[i]);
    if (sample > 1e-6) {
      if (firstFrame < 0) firstFrame = i;
      lastFrame = i;
    }
    peak = Math.max(peak, sample);
  }
  return { firstFrame, lastFrame, peak, rms: Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length) };
}

function difference(a, b) {
  let peak = 0;
  for (let channel = 0; channel < 2; channel++) {
    const left = a.getChannelData(channel);
    const right = b.getChannelData(channel);
    for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i] - right[i]));
  }
  return peak;
}

function rms(buffer, begin, end, channel = 0) {
  const data = buffer.getChannelData(channel).subarray(begin * rate, end * rate);
  return Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
}

function createProvider(type, context, settings) {
  const registration = registered.get(type);
  const { spec, factory } = registration;
  const values = Object.fromEntries(Object.entries(spec.interface)
    .filter(([, port]) => port.signal === "control")
    .map(([id, port]) => [id, settings[id] ?? port.default ?? 0]));
  const live = { values, fired: {} };
  const provider = factory({ context, id: type, settings, live, sample: async () => { throw new Error("Unexpected sample"); } });
  return { provider, values };
}

function at(context, time, action) {
  return context.suspend(time).then(() => {
    action();
    return context.resume();
  });
}

async function render(id, preset, { reference = false, standalone, wind = false, retire = false, retrigger = false } = {}) {
  seedRandom();
  const context = new OfflineAudioContext(2, rate * duration, rate);
  const gain = context.createGain();
  gain.gain.value = manifest.master;
  gain.connect(context.destination);
  const cues = [];
  if (reference) {
    const proxy = new Proxy(context, {
      get(target, property) {
        if (property === "state") return "running";
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const panner = context.createStereoPanner();
    panner.pan.value = preset.p.pan;
    panner.connect(gain);
    const voice = donor(proxy, panner, id, preset);
    if (wind) {
      for (const [time, level] of windLevels) cues.push(at(context, time, () => voice.wind(level)));
      cues.push(at(context, 2.816, () => voice.retire()));
    } else {
      cues.push(at(context, .128, voice.trigger));
      if (retrigger) cues.push(at(context, .256, voice.trigger));
    }
  } else {
    const { provider, values } = createProvider(standalone ?? "samaVoice", context, {
      ...preset.p, synth: voices.indexOf(preset.synth),
    });
    provider.output.connect(gain);
    if (wind) {
      for (const [time, level] of windLevels) {
        cues.push(at(context, time, () => { values.level = level; provider.tick(0); }));
      }
    } else {
      cues.push(at(context, .128, () => provider.fire("trigger")));
      if (retrigger) cues.push(at(context, .256, () => provider.fire("trigger")));
    }
    if (retire) cues.push(at(context, .16, () => provider.dispose()));
  }
  const [buffer] = await Promise.all([context.startRendering(), ...cues]);
  return buffer;
}

const windLevels = [[.128, .2], [.384, .8], [.768, 0], [.96, .5], [1.28, 0]];

function wav(buffer) {
  const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
  const bytes = new ArrayBuffer(44 + buffer.length * 4);
  const view = new DataView(bytes);
  const ascii = (offset, word) => [...word].forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
  ascii(0, "RIFF"); view.setUint32(4, bytes.byteLength - 8, true);
  ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, bytes.byteLength - 44, true);
  for (let i = 0; i < buffer.length; i++) {
    for (let channel = 0; channel < 2; channel++) {
      const sample = Math.max(-1, Math.min(1, channels[channel][i]));
      view.setInt16(44 + i * 4 + channel * 2, Math.round(sample * 32767), true);
    }
  }
  return bytes;
}

async function capture(id, actual, reference) {
  for (const [name, buffer] of [["osct", actual], ["donor", reference]]) {
    await fetch("/pcm/" + id + "-" + name, { method: "POST", body: wav(buffer) });
  }
}

async function compare(id, preset, options = {}) {
  const reference = await render(id, preset, { ...options, reference: true });
  const actual = await render(id, preset, options);
  const stats = metrics(actual);
  const delta = difference(actual, reference);
  assert(stats.peak > 1e-5, id + " rendered silence");
  // Offline suspension rounds the donor's JS-managed wind stop to an audio quantum.
  assert(delta < (options.wind ? 6e-6 : 1e-6), id + " dry PCM difference " + delta);
  return { actual, reference, stats: { ...stats, maxAbsDifference: delta } };
}

async function scheduledVoices(preset) {
  const context = new OfflineAudioContext(2, rate * duration, rate);
  const merger = context.createChannelMerger(2);
  merger.connect(context.destination);
  const left = createProvider("samaFm", context, preset.p).provider;
  const right = createProvider("samaFm", context, preset.p).provider;
  left.output.connect(merger, 0, 0);
  right.output.connect(merger, 0, 1);
  const cut = left.prepareTrigger(.256 * rate);
  const keep = right.prepareTrigger(.384 * rate);
  const retired = left.prepareTrigger(.768 * rate);
  assert(cut?.active && keep?.active && retired?.active, "Voices did not prepare");
  const [buffer] = await Promise.all([context.startRendering(), at(context, .128, () => {
    cut.cancel(.192 * rate);
    cut.cancel(.4 * rate);
  }), at(context, .64, () => left.dispose())]);
  const leftRms = rms(buffer, 0, duration);
  const firstRightFrame = buffer.getChannelData(1).findIndex(sample => Math.abs(sample) > 1e-6);
  assert(leftRms === 0, "a cancelled or disposed voice started");
  assert(firstRightFrame === .384 * rate + 1, "the sibling did not start at its scheduled frame");
  return { leftRms, firstRightFrame, scheduledRightFrame: .384 * rate };
}

async function run() {
  for (const [id, type] of pluginPaths) {
    const before = registered.size;
    const plugin = await import("/plugin/" + id + ".mjs");
    plugin.register(api);
    assert(registered.size === before + 1 && registered.has(type), id + " registration mismatch");
  }
  const presets = {};
  for (const [id, preset] of Object.entries(manifest.presets)) {
    const proof = await compare(id, preset);
    if (["chime", "tick", "breeze"].includes(id)) await capture(id, proof.actual, proof.reference);
    presets[id] = proof.stats;
  }
  const pluck = { ...manifest.presets.chime, synth: "pluck" };
  const grain = { ...manifest.presets.chime, synth: "grain" };
  const extra = {};
  for (const [id, preset, standalone] of [
    ["pluck-retrigger", pluck, "samaPluck"], ["grain-retrigger", grain, "samaGrain"],
    ["fm-retrigger", manifest.presets.chime, "samaFm"], ["wind-gust", manifest.presets.breeze, "samaWind"],
  ]) {
    extra[id] = (await compare(id, preset, { standalone, retrigger: true })).stats;
  }
  const wind = await compare("breeze-continuous", manifest.presets.breeze, { standalone: "samaWind", wind: true });
  await capture("breeze-continuous", wind.actual, wind.reference);
  extra.wind = {
    ...wind.stats,
    risingRms: rms(wind.actual, .18, .32),
    sustainedRms: rms(wind.actual, .60, .75),
    releasedRms: rms(wind.actual, 3.0, 3.2),
  };
  assert(extra.wind.sustainedRms > extra.wind.risingRms, "wind failed to build");
  assert(extra.wind.releasedRms === 0, "wind failed to stop");
  const finished = await render("grain-retire", grain, { standalone: "samaGrain", retire: true });
  assert(rms(finished, .164, 3.2) === 0, "pending grains escaped disposal");
  extra.grainAfterDisposeRms = rms(finished, .164, 3.2);
  extra.preparedFm = await scheduledVoices(manifest.presets.chime);

  const lfoContext = new OfflineAudioContext(2, rate, rate);
  const { provider: lfo, values } = createProvider("samaLfo", lfoContext, { rate: 1 });
  const checks = [];
  await Promise.all([lfoContext.startRendering(), at(lfoContext, .128, () => {
    lfo.tick(0);
    assert(values.out > .6, "LFO phase failed to follow context time");
    lfo.fire("trigger");
    assert(values.out === 0, "LFO failed to reset");
    checks.push("phase follows audio clock and reset");
  }), at(lfoContext, .256, () => {
    values.retrig = 0;
    lfo.tick(0);
    const before = values.out;
    lfo.fire("trigger");
    assert(values.out === before, "LFO retrigger changed the free-running phase");
    checks.push("free-running phase preserved");
  })]);
  return { rate, duration, registrations: [...registered.keys()], presets, extra, lfo: checks };
}

try {
  await fetch("/result", { method: "POST", body: JSON.stringify(await run()) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ error: error.stack }) });
}
