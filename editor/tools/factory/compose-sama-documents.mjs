import { mkdir, readFile, writeFile } from "node:fs/promises";

const root = new URL("../../../", import.meta.url);
const factory = new URL("server/api/src/factory/osct/", root);
const donor = JSON.parse(await readFile(new URL("fixtures/sound-lab/sama/donor-defaults.json", root), "utf8"));
const instrumentId = "sama-instrument";
const voiceOrder = ["noise", "sine", "wind", "fm", "pluck", "grain"];
const waveOrder = ["sine", "triangle", "square", "random"];
const factoryRef = item => ({ kind: "factory", bundle: "osct", item });
const port = (at, item) => ({ at, item });
const wire = (from, to) => ({ from: port(from, "out"), to: port(to, "in") });

const items = [
  ["synth", "Synth (0 Noise · 1 Sine · 2 Wind · 3 FM · 4 Pluck · 5 Grain)", "voice", "synth", [0, 5], null, true],
  ["level", "Wind level", "voice", "level", [0, 1]],
  ["mul", "Trigger and wind gain", "voice", "mul", [0, 1]],
  ["pitch", "Pitch", "voice", "pitch", "p.pitch", "Hz"],
  ["len", "Length", "voice", "len", "p.len", "s"],
  ["vol", "Volume", "voice", "vol", "p.vol"],
  ["tone", "Tone", "voice", "tone", "p.tone"],
  ["shape", "Shape", "voice", "shape", "p.shape"],
  ["glitch", "Glitch", "voice", "glitch", "p.glitch"],
  ["semi", "Semitone modulation", "voice", "semi", "p.semi", "st"],
  ["pan", "Pan", "voice", "pan", "p.pan"],
  ["drive", "Drive", "drive", "drive", "fx.drive"],
  ["cut", "Cutoff", "filter", "cut", "fx.cut", "Hz"],
  ["res", "Resonance", "filter", "res", "fx.res"],
  ["env", "Filter envelope", "filter", "env", "fx.env"],
  ["edecay", "Filter envelope decay", "filter", "edecay", "fx.edecay", "s"],
  ["dtime", "Delay time", "delay", "dtime", "fx.dtime", "s"],
  ["dfb", "Delay feedback", "delay", "dfb", "fx.dfb"],
  ["dmix", "Delay gain", "delay", "dmix", "fx.dmix"],
  ["dwidth", "Delay width", "delay", "dwidth", "fx.dwidth"],
  ["rsize", "Reverb size", "reverb", "rsize", "fx.rsize", "s"],
  ["rmix", "Reverb gain", "reverb", "rmix", "fx.rmix"],
  ["rwidth", "Reverb width", "reverb", "rwidth", "fx.rwidth"],
  ["lfoShape", "LFO shape (0 Sine · 1 Triangle · 2 Square · 3 Random)", "lfo", "shape", [0, 3], null, true],
  ["lfoRate", "LFO rate", "lfo", "rate", [.05, 20], "Hz"],
  ["lfoFade", "LFO fade", "lfo", "fade", [0, 5], "s"],
  ["lfoAmount", "LFO amount", "lfo", "amount", [0, 1]],
  ["lfoRetrig", "LFO retrigger", "lfo", "retrig", [0, 1], null, true],
];

function controlValue(id, source, preset) {
  if (typeof source === "string") {
    const [group, key] = source.split(".");
    return preset[group][key];
  }
  switch (id) {
    case "synth": return voiceOrder.indexOf(preset.synth);
    case "level": return 0;
    case "mul": return 1;
    case "lfoShape": return waveOrder.indexOf(preset.lfo.shape);
    case "lfoRate": return preset.lfo.rate;
    case "lfoFade": return preset.lfo.fade;
    case "lfoAmount": return preset.lfo.amount;
    case "lfoRetrig": return preset.lfo.retrig;
    default: throw new Error("Unknown Sama control " + id);
  }
}

function makeInstrument() {
  const modules = Object.fromEntries([
    ["voice", "samaVoice"], ["drive", "samaDrive"], ["filter", "samaFilter"],
    ["delay", "samaDelay"], ["reverb", "samaReverb"], ["lfo", "samaLfo"],
  ].map(([id, module]) => [id, { module, providerRef: factoryRef("sama-" + id), values: {} }]));
  modules.sum = { module: "bus", values: { gain: donor.master } };
  const controls = {};
  const exposed = { trigger: port("voice", "trigger"), out: port("sum", "out") };
  for (const [id, label, at, item, source, unit, integer] of items) {
    const [min, max] = typeof source === "string" ? donor.ranges[source] : source;
    const value = controlValue(id, source, donor.presets.hiss);
    modules[at].values[item] = value;
    const target = port(at, item);
    exposed[id] = target;
    controls[id] = { label, target, spec: {
      signal: "control", min, max, default: value, ...(unit ? { unit } : {}), ...(integer ? { integer } : {}),
    } };
  }
  return {
    name: "Sama",
    graph: {
      modules,
      compounds: { root: { members: Object.keys(modules), interface: exposed } },
      links: [
        wire("voice", "drive"), wire("drive", "filter"), wire("filter", "sum"),
        wire("filter", "delay"), wire("filter", "reverb"), wire("delay", "sum"), wire("reverb", "sum"),
      ],
    },
    root: "root",
    output: "out",
    controls,
    triggerTargets: { trigger: [port("filter", "trigger"), port("lfo", "trigger")] },
  };
}

const instrument = makeInstrument();
const outputs = [["instruments", instrumentId, instrument]];
for (const [id, preset] of Object.entries(donor.presets)) {
  const values = {};
  for (const [control, , , , source] of items) {
    const value = controlValue(control, source, preset);
    const { min, max, default: fallback } = instrument.controls[control].spec;
    if (typeof value !== "number" || value < min || value > max) {
      throw new Error("Invalid donor value for " + id + "." + control);
    }
    if (value !== fallback) values[control] = value;
  }
  outputs.push(["presets", "sama-" + id, { name: preset.name, instrument: factoryRef(instrumentId), values }]);
}

const check = process.argv.includes("--check");
for (const [folder, id, data] of outputs) {
  const directory = new URL(folder + "/", factory);
  const file = new URL(id + ".json", directory);
  const content = JSON.stringify(data, null, 2) + "\n";
  if (check) {
    const existing = await readFile(file, "utf8");
    if (existing.replaceAll("\r\n", "\n") !== content) throw new Error("Stale Sama document " + id);
  } else {
    await mkdir(directory, { recursive: true });
    await writeFile(file, content);
  }
}
