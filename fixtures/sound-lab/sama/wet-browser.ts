/**
 * #433 wet verification on the combined graph, extended for #472 (trigger targets, octave cutoff modulation): the factory Sama instrument placed through applySound,
 * the prepared Master limiter and the #450 SoundTransport, rendered offline at 48 kHz.
 * Bundled and served by capture-wet.mjs; the donor reference is the pinned motion.js (served as /donor.js).
 */
import { applySound, pluginSoundFactories, type SoundInstance } from "@engine/audio/sound";
import { SoundTransport, type PreparedSound, type ScheduledSubscription } from "@engine/audio/transport";
import { prepareMasterLimiter } from "@engine/audio/prepare-master-limiter";
import { pluginSoundSpecs, type SoundData, type SoundEvent, type SoundLink } from "@shared/types/sound";
import type { SoundPresetDocument, SoundPresetRef } from "@shared/types/sound-presets";
import * as voicePlugin from "../../../server/api/src/factory/osct/plugins/sama-voice/index";
import * as drivePlugin from "../../../server/api/src/factory/osct/plugins/sama-drive/index";
import * as filterPlugin from "../../../server/api/src/factory/osct/plugins/sama-filter/index";
import * as delayPlugin from "../../../server/api/src/factory/osct/plugins/sama-delay/index";
import * as reverbPlugin from "../../../server/api/src/factory/osct/plugins/sama-reverb/index";
import * as lfoPlugin from "../../../server/api/src/factory/osct/plugins/sama-lfo/index";

declare const donorWet: (ctx: BaseAudioContext, destination: AudioNode, preset: unknown) => {
  play(): void; prime(): void; wind(level: number): void; tick(): void; cut(): number; lfo(): number;
};

const RATE = 48000;
const QUANTUM = 256;
type Instrument = {
  graph: SoundData; root: string; output: string;
  controls: Record<string, { label: string; target: { at: string; item: string }; spec: { default: number } }>;
  triggerTargets?: Record<string, Array<{ at: string; item: string }>>;
};
const inputs = await fetch("/inputs.json").then(r => r.json()) as {
  instrument: Instrument; presets: Record<string, { name: string; values: Record<string, number> }>;
  donor: Record<string, unknown>;
};
const errors: string[] = [];
const results: Record<string, unknown> = {};

for (const plugin of [voicePlugin, drivePlugin, filterPlugin, delayPlugin, reverbPlugin, lfoPlugin]) {
  plugin.register({
    registerSoundModule(type: string, spec: never, factory: never) {
      pluginSoundFactories.set(type, { owner: "factory:osct", spec, factory });
      pluginSoundSpecs.set(type, spec);
    },
  } as never);
}
// The transport's 25 ms wall-clock refill is replaced by one refill per rendered step.
(window as unknown as { setInterval: () => number }).setInterval = () => 0;
(window as unknown as { clearInterval: () => void }).clearInterval = () => {};

function seed(value = 0x433) {
  let state = value >>> 0;
  Math.random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
}

const pin = (id: string): SoundPresetRef => ({ ref: { kind: "factory", bundle: "osct", item: "sama-" + id }, version: 1 });
const documents: SoundPresetDocument[] = Object.entries(inputs.presets).map(([id, definition]) => ({
  ...pin(id), definition: { name: definition.name, instrument: { kind: "factory", bundle: "osct", item: "sama-instrument" }, values: definition.values },
}));

/** The editor's placeInstrument, without the random root: every address and setting belongs to the placement. */
function place(sound: SoundData, root: string, options: { preset?: string; values?: Record<string, number>; choices?: string[]; before472?: boolean }) {
  const inst = inputs.instrument;
  const map = (id: string) => id === inst.root ? root : `${root}~${id}`;
  for (const [id, module] of Object.entries(inst.graph.modules)) sound.modules[map(id)] = JSON.parse(JSON.stringify(module));
  for (const [id, group] of Object.entries(inst.graph.compounds ?? {})) {
    sound.compounds![map(id)] = {
      members: group.members.map(map),
      interface: Object.fromEntries(Object.entries(group.interface).map(([k, p]) => [k, { at: map(p.at), item: p.item }])),
    };
  }
  for (const link of inst.graph.links) {
    sound.links.push({ ...link, from: { at: map((link.from as { at: string }).at), item: (link.from as { item: string }).item }, to: { at: map(link.to.at), item: link.to.item } });
  }
  for (const control of Object.values(inst.controls)) {
    const module = sound.modules[map(control.target.at)];
    module.values = { ...module.values, [control.target.item]: control.spec.default };
  }
  sound.compounds![root].instrument = {
    id: "factory:osct:sama-instrument", revision: 1, name: "Sama", output: inst.output,
    ref: { kind: "factory", bundle: "osct", item: "sama-instrument" },
    controls: Object.fromEntries(Object.entries(inst.controls).map(([id, c]) => [id, { label: c.label, default: c.spec.default }])),
    ...(options.values ? { values: options.values } : {}),
    ...(options.preset ? { preset: pin(options.preset) } : {}),
    ...(options.choices ? { presetChoices: options.choices.map(pin) } : {}),
    // #472: the binding carries the definition's trigger targets in placement addresses (omitted for the #433 baseline).
    ...(inst.triggerTargets && !options.before472 ? { triggerTargets: Object.fromEntries(Object.entries(inst.triggerTargets)
      .map(([id, ports]) => [id, ports.map(port => ({ at: map(port.at), item: port.item }))])) } : {}),
  };
  sound.links.push({ from: { at: root, item: "out" }, to: { at: "master", item: "in" } });
  return sound;
}
const graph = (): SoundData => ({ modules: {}, compounds: {}, links: [], presets: documents });
/** The #433 baseline: the filter cutoff without the octave opt-in (linear over the full range). */
async function linearCutoff<T>(run: () => Promise<T>): Promise<T> {
  const entry = pluginSoundFactories.get("samaFilter")!;
  const { modulation: _octaves, ...cut } = entry.spec.interface.cut;
  pluginSoundFactories.set("samaFilter", { ...entry, spec: { ...entry.spec, interface: { ...entry.spec.interface, cut } } });
  try { return await run(); } finally { pluginSoundFactories.set("samaFilter", entry); }
}

type Rig = {
  ctx: OfflineAudioContext; sound: SoundInstance; transport: SoundTransport;
  emit(event: string): void; schedule(event: string, frame: number): (frame?: number) => void;
};

/** One owner generation as SceneSound.buildSound wires it: predictable events through #450's SoundTransport. */
async function rig(ctx: OfflineAudioContext, data: SoundData): Promise<Rig> {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const receiptListeners = new Map<ScheduledSubscription, (payload: unknown) => void>();
  const deliver = (event: string, payload: unknown, skip: ReadonlySet<(payload: unknown) => void>) => {
    for (const listener of listeners.get(event) ?? []) if (!skip.has(listener)) listener(payload);
  };
  const transport = new SoundTransport(ctx as unknown as AudioContext, (occurrence, covered, eligible) => {
    const skip = new Set<(payload: unknown) => void>();
    for (const [receipt, listener] of receiptListeners) if (covered.has(receipt) || !eligible.has(receipt)) skip.add(listener);
    deliver(occurrence.event, occurrence.payload, skip);
  });
  let ordinal = 0;
  const scheduleEvent = (event: string, frame: number, payload: unknown, delivered: () => void) => {
    const own = ++ordinal;
    transport.enqueue({ event, frame, payload, ordinal: own }, delivered);
    return Object.assign((at?: number) => transport.cancel(own, at), {
      rebase: (next: number, effective?: number) => transport.rebase(own, next, effective), retire: () => transport.retire(own),
    });
  };
  const listen = (source: SoundEvent, fire: () => void, prepare?: (frame: number, payload?: unknown) => PreparedSound | undefined, sounded?: (frame: number) => void) => {
    const listener = () => fire();
    const set = listeners.get(source.event) ?? new Set();
    set.add(listener);
    listeners.set(source.event, set);
    const receipt: ScheduledSubscription = {
      sounded, matches: o => o.event === source.event, prepare: prepare && (o => prepare(o.frame, o.payload)),
    };
    receiptListeners.set(receipt, listener);
    const remove = transport.subscribe(receipt);
    return Object.assign(() => { remove(); set.delete(listener); receiptListeners.delete(receipt); },
      { refresh: prepare && (() => transport.refresh(receipt)), renderedFrame: prepare && (() => transport.renderedFrame(receipt)) });
  };
  const masterLimiter = await prepareMasterLimiter(ctx as unknown as AudioContext);
  if (!masterLimiter) errors.push("Master limiter worklet did not load (native compressor fallback)");
  const sound = applySound(data, {
    context: ctx as unknown as AudioContext, sample: () => Promise.reject(new Error("no samples")), listen,
    scheduleEvent, masterLimiter, presets: documents, presetDiagnostic: message => errors.push("preset: " + message),
  });
  return {
    ctx, sound, transport,
    emit: event => deliver(event, undefined, new Set()),
    schedule: (event, frame) => {
      let cancel: ((at?: number) => void) | undefined;
      // A producer's own beat, enqueued like a plugin's ctx.schedule.
      const own = ++ordinal;
      transport.enqueue({ event, frame, ordinal: own });
      cancel = (at?: number) => transport.cancel(own, at);
      return cancel;
    },
  };
}

/** Render with one control step per QUANTUM frames; the context reports "running" to the engine while suspended. */
async function render(seconds: number, setup: (ctx: OfflineAudioContext) => Promise<(frame: number) => void>, channels = 2) {
  const ctx = new OfflineAudioContext(channels, Math.round(seconds * RATE), RATE);
  Object.defineProperty(ctx, "state", { get: () => "running", configurable: true });
  seed();
  const step = await setup(ctx);
  step(0);
  for (let frame = QUANTUM; frame < seconds * RATE; frame += QUANTUM) {
    const at = frame;
    ctx.suspend(at / RATE).then(() => {
      try { step(at); } catch (error) { errors.push(`step ${at}: ${error instanceof Error ? error.message : error}`); }
      return ctx.resume();
    });
  }
  return ctx.startRendering();
}

// ---------- PCM helpers ----------
const db = (x: number) => x > 0 ? 20 * Math.log10(x) : -Infinity;
const round = (x: number, d = 2) => Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x;
function firstAbove(data: Float32Array, from: number, to = data.length, threshold = 1e-6) {
  for (let i = from; i < Math.min(to, data.length); i++) if (Math.abs(data[i]) > threshold) return i;
  return -1;
}
function peak(data: Float32Array, from = 0, to = data.length) {
  let p = 0;
  for (let i = from; i < Math.min(to, data.length); i++) p = Math.max(p, Math.abs(data[i]));
  return p;
}
function rms(buffer: AudioBuffer, from: number, to: number) {
  let sum = 0, n = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = Math.max(0, from); i < Math.min(to, d.length); i++) { sum += d[i] * d[i]; n++; }
  }
  return Math.sqrt(sum / Math.max(1, n));
}
function envelope(buffer: AudioBuffer, window = 480) {
  const out: number[] = [];
  for (let i = 0; i < buffer.length; i += window) out.push(db(rms(buffer, i, i + window)));
  return out;
}
function tailEnd(buffer: AudioBuffer, below: number) {
  const env = envelope(buffer);
  let last = -1;
  env.forEach((v, i) => { if (v > below) last = i; });
  return last < 0 ? -1 : (last + 1) * 480;
}
/** Magnitude spectrum of the mono sum over [from, to) by direct DFT on a decimated grid of bins. */
function spectrum(buffer: AudioBuffer, from: number, to: number, bands: number[]) {
  const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
  const n = Math.min(to, buffer.length) - from;
  const N = 8192;
  const out = bands.map(() => 0);
  const hops = Math.max(1, Math.floor(n / N));
  for (let h = 0; h < hops; h++) {
    const start = from + h * N;
    const frame = new Float32Array(N);
    for (let i = 0; i < N && start + i < l.length; i++) frame[i] = (l[start + i] + r[start + i]) * .5 * (.5 - .5 * Math.cos(2 * Math.PI * i / N));
    bands.forEach((f, b) => {
      const lo = f / 2 ** (1 / 6), hi = f * 2 ** (1 / 6);
      let e = 0;
      for (let k = Math.ceil(lo * N / RATE); k <= Math.floor(hi * N / RATE); k++) {
        let re = 0, im = 0;
        const w = 2 * Math.PI * k / N;
        for (let i = 0; i < N; i += 2) { re += frame[i] * Math.cos(w * i); im -= frame[i] * Math.sin(w * i); }
        e += re * re + im * im;
      }
      out[b] += e;
    });
  }
  return out.map(e => 10 * Math.log10(e / hops + 1e-30));
}
const thirdOctaves = [100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000];
function centroid(buffer: AudioBuffer, from: number, to: number) {
  const s = spectrum(buffer, from, to, thirdOctaves).map(v => 10 ** (v / 10));
  const total = s.reduce((a, b) => a + b, 0);
  return s.reduce((a, e, i) => a + e * thirdOctaves[i], 0) / (total || 1);
}
function wav(buffer: AudioBuffer) {
  const ch = buffer.numberOfChannels, n = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 4));
  const text = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF"); out.setUint32(4, 36 + n * ch * 4, true); text(8, "WAVEfmt "); out.setUint32(16, 16, true);
  out.setUint16(20, 3, true); out.setUint16(22, ch, true); out.setUint32(24, RATE, true); out.setUint32(28, RATE * ch * 4, true);
  out.setUint16(32, ch * 4, true); out.setUint16(34, 32, true); text(36, "data"); out.setUint32(40, n * ch * 4, true);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out.setFloat32(44 + (i * ch + c) * 4, buffer.getChannelData(c)[i], true);
  return out.buffer;
}
async function save(name: string, buffer: AudioBuffer) {
  await fetch("/pcm/" + name, { method: "POST", body: wav(buffer) });
}

// ---------- Plots ----------
const palette = { osct: "#1f6feb", donor: "#d4731b", grid: "#d0d7de", text: "#24292f", mark: "#b42318" };
function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, width, height);
  g.font = "14px Segoe UI, Arial"; g.fillStyle = palette.text;
  return { c, g };
}
function panel(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, title: string,
  series: Array<{ values: number[]; color: string; label: string; dt: number }>, yMin: number, yMax: number, unit: string, marks: number[] = []) {
  g.strokeStyle = palette.grid; g.lineWidth = 1; g.strokeRect(x, y, w, h);
  g.fillStyle = palette.text; g.fillText(title, x, y - 6);
  const tMax = Math.max(...series.map(s => s.values.length * s.dt));
  for (let v = yMin; v <= yMax; v += (yMax - yMin) / 4) {
    const py = y + h - (v - yMin) / (yMax - yMin) * h;
    g.strokeStyle = palette.grid; g.beginPath(); g.moveTo(x, py); g.lineTo(x + w, py); g.stroke();
    g.fillStyle = palette.text; g.fillText(round(v, 0) + unit, x + w + 4, py + 4);
  }
  for (const t of marks) { const px = x + t / tMax * w; g.strokeStyle = palette.mark; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(px, y); g.lineTo(px, y + h); g.stroke(); g.setLineDash([]); }
  series.forEach((s, k) => {
    g.strokeStyle = s.color; g.lineWidth = 1.5; g.beginPath();
    s.values.forEach((v, i) => {
      const px = x + i * s.dt / tMax * w, py = y + h - (Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin) * h;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    });
    g.stroke();
    g.fillStyle = s.color; g.fillText(s.label, x + 8 + k * 150, y + 16);
  });
  g.fillStyle = palette.text; g.fillText(round(tMax, 2) + " s", x + w - 40, y + h + 16);
}
async function png(name: string, c: HTMLCanvasElement) {
  const blob = await new Promise<Blob>(resolve => c.toBlob(b => resolve(b!), "image/png"));
  await fetch("/png/" + name, { method: "POST", body: blob });
}

// ---------- Donor reference ----------
async function donorRender(seconds: number, preset: unknown, actions: Array<[number, (d: ReturnType<typeof donorWet>) => void]>, trace?: number[], lfoTrace?: number[]) {
  const ctx = new OfflineAudioContext(2, Math.round(seconds * RATE), RATE);
  Object.defineProperty(ctx, "state", { get: () => "running", configurable: true });
  seed();
  const d = donorWet(ctx, ctx.destination, preset);
  const pending = [...actions].sort((a, b) => a[0] - b[0]);
  const step = (frame: number) => {
    while (pending.length && pending[0][0] <= frame) pending.shift()![1](d);
    if (frame % 1536 === 0) d.tick(); // the donor's ~33 ms lfoTick
    trace?.push(d.cut());
    lfoTrace?.push(d.lfo());
  };
  step(0);
  for (let frame = QUANTUM; frame < seconds * RATE; frame += QUANTUM) {
    const at = frame;
    ctx.suspend(at / RATE).then(() => { try { step(at); } catch (e) { errors.push("donor " + e); } return ctx.resume(); });
  }
  return ctx.startRendering();
}

// ---------- 1. Compound trigger delivery ----------
async function compoundDelivery() {
  const chime = inputs.presets.chime.values;
  const dryOnly = { ...chime, dmix: 0, rmix: 0 };
  const data = graph();
  place(data, "a", { values: { ...dryOnly, pan: -1 } });
  place(data, "b", { values: { ...dryOnly, synth: 1, pitch: 1800, len: .2, pan: 1 } });
  // One authored public trigger per placement from the same predictable event (#450 prepared path).
  data.links.push({ from: { event: "beat" }, to: { at: "a", item: "trigger" } }, { from: { event: "beat" }, to: { at: "b", item: "trigger" } });
  const F1 = 24073, F2 = 72037, F3 = 96011, F4 = 168192;
  const log: Record<string, unknown> = {};
  let r!: Rig;
  let cancel2: ((at?: number) => void) | undefined;
  const buffer = await render(4, async ctx => {
    r = await rig(ctx, data);
    try { r.sound.direct("a", "play", "scene:a"); log.directPlay = "accepted"; }
    catch (error) { log.directPlay = String(error instanceof Error ? error.message : error); }
    return frame => {
      if (frame === 4864) r.schedule("beat", F1);
      if (frame === 24320) log.readbackAfterF1 = { a: (r.sound.onset("a~voice", "trigger") ?? NaN) * RATE, b: (r.sound.onset("b~voice", "trigger") ?? NaN) * RATE };
      if (frame === 48128) cancel2 = r.schedule("beat", F2);
      if (frame === 60160) cancel2!();
      if (frame === 72448) log.readbackAfterCancelledF2 = { a: (r.sound.onset("a~voice", "trigger") ?? NaN) * RATE, b: (r.sound.onset("b~voice", "trigger") ?? NaN) * RATE };
      if (frame === 84224) { r.sound.tune("b~voice", { vol: 0 }); r.schedule("beat", F3); }
      if (frame === 108032) r.sound.tune("b~voice", { vol: dryOnly.vol });
      if (frame === F4) r.emit("beat");
      r.transport.refill();
      r.sound.tick(QUANTUM / RATE);
    };
  });
  r.sound.dispose();
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  const window = (from: number, to: number) => ({ a: firstAbove(L, from, to, 0), b: firstAbove(R, from, to, 0), aAboveMinus120Db: firstAbove(L, from, to), bAboveMinus120Db: firstAbove(R, from, to), peakA: round(db(peak(L, from, to))), peakB: round(db(peak(R, from, to))) });
  const crosstalk = { leftInB: round(db(peak(L, 0, 0))), note: "A is panned hard left and B hard right, dry only (dmix 0, rmix 0)" };
  const result = {
    scheduled: { frame: F1, ...window(F1 - 2000, F1 + 20000) },
    cancelled: { frame: F2, cancelledAtFrame: 60160, ...window(F2 - 2000, F3 - 4000) },
    secondRecipientRejected: { frame: F3, note: "B's prepare declines (vol 0); A is not rejected with it", ...window(F3 - 2000, F3 + 44000) },
    immediate: { frame: F4, ...window(F4 - 2000, F4 + 20000) },
    ...log, crosstalk, errorsSoFar: errors.length,
  };
  await save("1-compound-delivery", buffer);
  // Plot: zoom around F1 for both channels.
  const { c, g } = canvas(1200, 520);
  g.font = "16px Segoe UI, Arial"; g.fillText(`#433 · one predictable "beat" to two Sama placements · post-Master PCM, 48 kHz`, 20, 26); g.font = "14px Segoe UI, Arial";
  const zoom = (data: Float32Array, at: number) => Array.from(data.subarray(at - 96, at + 480));
  const scale = Math.max(peak(L, F1 - 96, F1 + 480), peak(R, F1 - 96, F1 + 480)) || 1;
  panel(g, 40, 70, 520, 170, `Scheduled F=${F1}: A (left) first sample ${result.scheduled.a}`, [{ values: zoom(L, F1).map(v => v / scale), color: palette.osct, label: "A · FM Chime", dt: 1 / RATE }], -1, 1, "", [96 / RATE]);
  panel(g, 40, 300, 520, 170, `Scheduled F=${F1}: B (right) first sample ${result.scheduled.b}`, [{ values: zoom(R, F1).map(v => v / scale), color: palette.donor, label: "B · Sine", dt: 1 / RATE }], -1, 1, "", [96 / RATE]);
  const env = (d: Float32Array) => { const o: number[] = []; for (let i = 0; i < d.length; i += 480) o.push(db(peak(d, i, i + 480))); return o; };
  panel(g, 640, 70, 480, 400, "Whole render (peak per 10 ms, dBFS): scheduled · cancelled · B rejected · immediate",
    [{ values: env(L), color: palette.osct, label: "A (L)", dt: 480 / RATE }, { values: env(R), color: palette.donor, label: "B (R)", dt: 480 / RATE }], -120, 0, " dB",
    [F1 / RATE, F2 / RATE, F3 / RATE, F4 / RATE]);
  g.fillText(`cancelled F=${F2}: A ${result.cancelled.a}, B ${result.cancelled.b} (−1 = silent) · rejected F=${F3}: A ${result.secondRecipientRejected.a}, B ${result.secondRecipientRejected.b} · immediate F=${F4}: A ${result.immediate.a}, B ${result.immediate.b}`, 40, 505);
  await png("1-two-placement-onset", c);
  return result;
}

// ---------- 2. LFO route ----------
async function lfoRoute() {
  const base = { synth: 0, pitch: 2500, len: 2.5, vol: .03, tone: 0, shape: .05, cut: 1500, res: .7, dmix: 0, rmix: 0, lfoRate: 2, lfoAmount: 1, lfoRetrig: 1 };
  const T1 = 4864, T2 = 65792; // 0.101 s and 1.371 s
  type Mode = "before" | "public" | "prepared" | "off";
  const run = async (mode: Mode, dispose = false) => {
    const data = graph();
    place(data, "a", { values: { ...base, lfoRetrig: mode === "off" ? 0 : 1 }, before472: mode === "before" });
    const link: SoundLink = { from: { at: "a~lfo", item: "out" }, to: { at: "a~filter", item: "cut" }, depth: .6 };
    data.links.push(link, { from: { event: "hit" }, to: { at: "a", item: "trigger" } });
    const trace: number[] = [], lfo: number[] = [];
    let r!: Rig;
    const render1 = () => render(2.6, async ctx => {
      r = await rig(ctx, data);
      return frame => {
        // The authored public trigger (event → a.trigger): immediate, or a predictable beat through the #450 prepared path.
        if (mode === "prepared" && (frame === T1 - 4096 || frame === T2 - 4096)) r.schedule("hit", frame + 4096);
        else if (mode !== "prepared" && (frame === T1 || frame === T2)) r.emit("hit");
        if (dispose && frame === 96000) r.sound.dispose();
        r.transport.refill();
        r.sound.tick(QUANTUM / RATE);
        trace.push(r.sound.read("a~filter", "cut") ?? NaN);
        lfo.push(r.sound.read("a~lfo", "out") ?? NaN);
      };
    });
    const buffer = mode === "before" ? await linearCutoff(render1) : await render1();
    if (!dispose) r.sound.dispose();
    return { buffer, trace, lfo };
  };
  const before = await run("before");
  const pub = await run("public");
  const prepared = await run("prepared");
  const free = await run("off");
  const torn = await run("public", true);
  const donorTrace: number[] = [], donorLfo: number[] = [];
  const donorPreset = { name: "lfo", synth: "noise", p: { pitch: 2500, len: 2.5, vol: .03, tone: 0, shape: .05, glitch: 0, start: 0, attack: .005, release: .08, semi: 0, pan: 0 },
    fx: { cut: 1500, res: .7, dtime: .41, dfb: .3, dmix: 0, rsize: 1.6, rmix: 0, drive: 0, env: 0, edecay: .3, dwidth: .6, rwidth: .8 },
    lfo: { shape: "sine", rate: 2, fade: 0, amount: 1, retrig: 1, routes: [{ t: "fx.cut", d: .6 }] } };
  const donor = await donorRender(2.6, donorPreset, [[T1, d => d.play()], [T2, d => d.play()]], donorTrace, donorLfo);
  const at = (frame: number) => Math.round(frame / QUANTUM);
  const centroids = (b: AudioBuffer) => { const o: number[] = []; for (let i = 0; i + 4096 < b.length; i += 2400) o.push(centroid(b, i, i + 8192)); return o; };
  const min = (a: number[]) => Math.min(...a.filter(Number.isFinite)), max = (a: number[]) => Math.max(...a.filter(Number.isFinite));
  const swing = (t: number[]) => ({ min: round(min(t.slice(at(T1), at(T2)))), max: round(max(t.slice(at(T1), at(T2)))) });
  /** Largest relative deviation of a cutoff trace from the donor's, every control step from the first onset on. The OSCT
   * graph samples its wires before the modules tick, so a cutoff reads the LFO one control step (256 frames) late; `lag`
   * compares against the donor one step earlier and skips the two steps at each onset, where that late read meets the reset. */
  const deviation = (t: number[], lag = 0) => {
    let worst = 0;
    for (let i = at(T1) + 1; i < Math.min(t.length, donorTrace.length); i++) {
      if (lag && (Math.abs(i - at(T1)) <= 2 || Math.abs(i - at(T2)) <= 2)) continue;
      worst = Math.max(worst, Math.abs(t[i] / donorTrace[i - lag] - 1));
    }
    return round(worst * 100, 2);
  };
  const atT2 = (run: { trace: number[]; lfo: number[] }) => ({ lfo: round(run.lfo[at(T2) + 1], 3), cut: round(run.trace[at(T2) + 1]) });
  const donorSwing = swing(donorTrace);
  const pubSwing = swing(pub.trace);
  const within = (x: number, y: number) => Math.abs(x / y - 1) <= .05;
  const result = {
    route: "a~lfo.out → a~filter.cut, depth .6, sine 2 Hz, base cut 1500 Hz, public trigger at 0.101 s and 1.371 s",
    donor: { cutSwingHz: donorSwing, atT2: { lfo: round(donorLfo[at(T2) + 1], 3), cut: round(donorTrace[at(T2) + 1]) }, cutBase: 1500 },
    before433: { cutSwingHz: swing(before.trace), atT2: atT2(before), maxDeviationFromDonorPct: deviation(before.trace) },
    publicTrigger: { cutSwingHz: pubSwing, atT2: atT2(pub), maxDeviationFromDonorPct: deviation(pub.trace), maxDeviationOneStepLatePct: deviation(pub.trace, 1),
      swingWithin5Pct: within(pubSwing.min, donorSwing.min) && within(pubSwing.max, donorSwing.max) },
    preparedTrigger: { cutSwingHz: swing(prepared.trace), atT2: atT2(prepared), maxDeviationFromDonorPct: deviation(prepared.trace), maxDeviationOneStepLatePct: deviation(prepared.trace, 1) },
    retrigOff: { atT2: atT2(free), samePhaseAsBefore: Math.abs(free.lfo[at(T2) + 1] - before.lfo[at(T2) + 1]) < 1e-6,
      resetAtT2: Math.abs(free.lfo[at(T2) + 1] - pub.lfo[at(T2) + 1]) < 1e-6 },
    centroidHz: { publicMin: round(min(centroids(pub.buffer).slice(2, 50))), publicMax: round(max(centroids(pub.buffer).slice(2, 50))),
      donorMin: round(min(centroids(donor).slice(2, 50))), donorMax: round(max(centroids(donor).slice(2, 50))) },
    teardown: { disposedAtFrame: 96000, peakAfterDb: round(db(peak(torn.buffer.getChannelData(0), 96000 + 2400))), peakBeforeDb: round(db(peak(torn.buffer.getChannelData(0), 48000, 96000))) },
  };
  await save("2-lfo-public", pub.buffer);
  await save("2-lfo-prepared", prepared.buffer);
  await save("2-lfo-before", before.buffer);
  await save("2-lfo-donor", donor);
  const { c, g } = canvas(1200, 520);
  g.font = "16px Segoe UI, Arial"; g.fillText("#472 · LFO → filter cutoff, public trigger at 0.101 s and 1.371 s (red): before (#433) and after vs donor", 20, 26); g.font = "14px Segoe UI, Arial";
  const dt = QUANTUM / RATE;
  panel(g, 40, 70, 1060, 180, "Cutoff trace (Hz)",
    [{ values: before.trace, color: "#8c959f", label: "OSCT before (#433)", dt }, { values: donorTrace, color: palette.donor, label: "donor play()", dt },
      { values: pub.trace, color: palette.osct, label: "OSCT after", dt }, { values: prepared.trace, color: "#2da44e", label: "OSCT after, prepared", dt }], 0, 9000, " Hz", [T1 / RATE, T2 / RATE]);
  panel(g, 40, 300, 1060, 170, "Rendered spectral centroid (Hz)", [{ values: centroids(before.buffer), color: "#8c959f", label: "OSCT before", dt: 2400 / RATE },
    { values: centroids(donor), color: palette.donor, label: "donor", dt: 2400 / RATE }, { values: centroids(pub.buffer), color: palette.osct, label: "OSCT after", dt: 2400 / RATE }], 0, 9000, " Hz", [T1 / RATE, T2 / RATE]);
  g.fillText(`swing donor ${donorSwing.min}–${donorSwing.max} Hz · after ${pubSwing.min}–${pubSwing.max} Hz · max deviation after ${result.publicTrigger.maxDeviationFromDonorPct} % (${result.publicTrigger.maxDeviationOneStepLatePct} % one 5.3 ms control step late; prepared ${result.preparedTrigger.maxDeviationOneStepLatePct} %) · before ${result.before433.maxDeviationFromDonorPct} %`, 40, 505);
  await png("2-lfo-route", c);
  return result;
}

// ---------- 2b. Filter envelope (#472) ----------
async function envelopeCase() {
  // Chime with the filter envelope on: env .6 (2.4 octaves up), edecay .5 s, cut 1500 Hz; two public triggers.
  const values = { ...inputs.presets.chime.values, env: .6, edecay: .5, cut: 1500 };
  const T1 = 4864, T2 = 72192;
  const donorPreset = JSON.parse(JSON.stringify(inputs.donor.chime)) as { fx: Record<string, number> };
  Object.assign(donorPreset.fx, { env: .6, edecay: .5, cut: 1500 });
  const run = async (mode: "before" | "public" | "prepared") => {
    const data = graph();
    place(data, "a", { values, before472: mode === "before" });
    data.links.push({ from: { event: "hit" }, to: { at: "a", item: "trigger" } });
    let r!: Rig;
    const buffer = await render(3.5, async ctx => {
      r = await rig(ctx, data);
      return frame => {
        if (mode === "prepared" && (frame === T1 - 4096 || frame === T2 - 4096)) { seed(0x5a); r.schedule("hit", frame + 4096); }
        else if (mode !== "prepared" && (frame === T1 || frame === T2)) { seed(0x5a); r.emit("hit"); }
        r.transport.refill();
        r.sound.tick(QUANTUM / RATE);
      };
    });
    r.sound.dispose();
    return buffer;
  };
  const before = await run("before"), after = await run("public"), prepared = await run("prepared");
  const donor = await donorRender(3.5, donorPreset, [[0, d => d.prime()], [T1, d => { seed(0x5a); d.play(); }], [T2, d => { seed(0x5a); d.play(); }]]);
  const track = (b: AudioBuffer) => { const o: number[] = []; for (let i = 0; i + 2048 < b.length; i += 1200) o.push(centroid(b, i, i + 2048)); return o; };
  const cd = track(donor), ca = track(after), cb = track(before), cp = track(prepared);
  const corr = (x: number[], y: number[]) => {
    const n = Math.min(x.length, y.length), mx = x.slice(0, n).reduce((a, v) => a + v, 0) / n, my = y.slice(0, n).reduce((a, v) => a + v, 0) / n;
    let num = 0, a = 0, b = 0;
    for (let i = 0; i < n; i++) { num += (x[i] - mx) * (y[i] - my); a += (x[i] - mx) ** 2; b += (y[i] - my) ** 2; }
    return round(num / Math.sqrt(a * b), 4);
  };
  const early = (t: number[], at: number) => round(Math.max(...t.slice(Math.floor(at / 1200), Math.floor(at / 1200) + 6)), 0);
  const eo = envelope(after), ed = envelope(donor);
  const result = {
    case: "chime values with env .6, edecay .5 s, cut 1500 Hz; public trigger at 0.101 s and 1.504 s",
    centroidPeakAfterOnsetHz: { donor: [early(cd, T1), early(cd, T2)], after: [early(ca, T1), early(ca, T2)], prepared: [early(cp, T1), early(cp, T2)], before433: [early(cb, T1), early(cb, T2)] },
    centroidTrackCorrelationWithDonor: { after: corr(ca, cd), prepared: corr(cp, cd), before433: corr(cb, cd) },
    envelopeCorrelation: corr(eo.map(v => Math.max(v, -100)), ed.map(v => Math.max(v, -100))),
    thirdOctaveDiffDb: (() => { const so = spectrum(after, T1, T1 + 24000, thirdOctaves), sd = spectrum(donor, T1, T1 + 24000, thirdOctaves), top = Math.max(...sd);
      return Object.fromEntries(thirdOctaves.map((f, i) => [f, sd[i] > top - 40 ? round(so[i] - sd[i], 1) : null])); })(),
    thirdOctaveDiffDbBefore433: (() => { const so = spectrum(before, T1, T1 + 24000, thirdOctaves), sd = spectrum(donor, T1, T1 + 24000, thirdOctaves), top = Math.max(...sd);
      return Object.fromEntries(thirdOctaves.map((f, i) => [f, sd[i] > top - 40 ? round(so[i] - sd[i], 1) : null])); })(),
  };
  await save("2b-env-after", after); await save("2b-env-prepared", prepared); await save("2b-env-before", before); await save("2b-env-donor", donor);
  const { c, g } = canvas(1200, 520);
  g.font = "16px Segoe UI, Arial"; g.fillText("#472 · filter envelope (env .6, edecay .5 s, cut 1500 Hz) on a Chime, public trigger at 0.101 s and 1.504 s (red)", 20, 26); g.font = "14px Segoe UI, Arial";
  panel(g, 40, 70, 1060, 180, "Spectral centroid per 25 ms (Hz)", [{ values: cb, color: "#8c959f", label: "OSCT before (#433)", dt: 1200 / RATE },
    { values: cd, color: palette.donor, label: "donor", dt: 1200 / RATE }, { values: ca, color: palette.osct, label: "OSCT after", dt: 1200 / RATE },
    { values: cp, color: "#2da44e", label: "OSCT after, prepared", dt: 1200 / RATE }], 0, 6000, " Hz", [T1 / RATE, T2 / RATE]);
  panel(g, 40, 300, 1060, 170, "RMS per 10 ms (dBFS)", [{ values: envelope(before), color: "#8c959f", label: "OSCT before", dt: 480 / RATE },
    { values: ed, color: palette.donor, label: "donor", dt: 480 / RATE }, { values: eo, color: palette.osct, label: "OSCT after", dt: 480 / RATE }], -120, -20, " dB", [T1 / RATE, T2 / RATE]);
  g.fillText(`centroid track r with donor: after ${result.centroidTrackCorrelationWithDonor.after}, prepared ${result.centroidTrackCorrelationWithDonor.prepared}, before ${result.centroidTrackCorrelationWithDonor.before433} · envelope r ${result.envelopeCorrelation}`, 40, 505);
  await png("2b-filter-envelope", c);
  return result;
}

// ---------- 3. Tails ----------
async function tails() {
  const T = 4864;
  const run = async (actions: (r: Rig, frame: number) => void) => {
    const data = graph();
    place(data, "a", { preset: "chime", choices: ["chime", "tick"] });
    place(data, "b", { preset: "chime", choices: ["chime", "tick"] });
    let r!: Rig;
    const buffer = await render(4, async ctx => {
      r = await rig(ctx, data);
      return frame => { actions(r, frame); r.sound.tick(QUANTUM / RATE); };
    });
    r.sound.dispose();
    return buffer;
  };
  const onlyA = await run((r, f) => { if (f === T) r.sound.fire("a~voice", "trigger"); });
  const repeatA = await run((r, f) => { if (f === T) r.sound.fire("a~voice", "trigger"); });
  const onlyB = await run((r, f) => { if (f === 19200) r.sound.fire("b~voice", "trigger"); });
  const both = await run((r, f) => { if (f === T) r.sound.fire("a~voice", "trigger"); if (f === 19200) r.sound.fire("b~voice", "trigger"); });
  let residual = 0, level = 0, repeat = 0;
  for (let c = 0; c < 2; c++) {
    const x = both.getChannelData(c), a = onlyA.getChannelData(c), b = onlyB.getChannelData(c);
    for (let i = 0; i < x.length; i++) { repeat = Math.max(repeat, Math.abs(a[i] - repeatA.getChannelData(c)[i])); residual = Math.max(residual, Math.abs(x[i] - a[i] - b[i])); level = Math.max(level, Math.abs(x[i])); }
  }
  // Retrigger B during A's tail, and A → Tick → A on A only.
  const S = 28672, S2 = 52992; // 0.597 s, 1.104 s
  const switched = await run((r, f) => {
    if (f === T) r.sound.fire("a~voice", "trigger");
    if (f === S) r.sound.recallPreset("a", pin("tick"));
  });
  const aba = await run((r, f) => {
    if (f === T) r.sound.fire("a~voice", "trigger");
    if (f === S) { r.sound.recallPreset("a", pin("tick")); r.sound.fire("a~voice", "trigger"); }
    if (f === S2) { r.sound.recallPreset("a", pin("chime")); r.sound.fire("a~voice", "trigger"); }
  });
  const win = (b: AudioBuffer, from: number, to: number) => round(db(rms(b, from, to)));
  // Largest one-quantum step in the A tail around the switch.
  const jump = (b: AudioBuffer, at: number) => { let m = 0; const d = b.getChannelData(0); for (let i = at - 64; i < at + 512; i++) m = Math.max(m, Math.abs(d[i + 1] - d[i])); return round(db(m)); };
  const result = {
    separation: { peakDb: round(db(level)), residualDb: round(db(residual)), repeatRenderDiffDb: round(db(repeat)), note: "both − (A only + B only), same seeded graph in each render" },
    presetSwitchWithoutRetrigger: {
      switchFrame: S,
      tailDbReference: win(onlyA, S + 480, S + 48000), tailDbSwitched: win(switched, S + 480, S + 48000),
      tailEndReference: tailEnd(onlyA, -90), tailEndSwitched: tailEnd(switched, -90),
      largestStepAtSwitchDb: jump(switched, S), largestStepReferenceDb: jump(onlyA, S),
    },
    aba: { tailEnd: tailEnd(aba, -90), dbAfterSecondA: win(aba, S2 + 48000, S2 + 96000), dbReferenceAfterA: win(onlyA, T + 48000, T + 96000) },
  };
  await save("3-tails-a-only", onlyA); await save("3-tails-both", both); await save("3-tails-switch", switched); await save("3-tails-aba", aba);
  const { c, g } = canvas(1200, 520);
  g.font = "16px Segoe UI, Arial"; g.fillText("#433 · Chime tail on placement A, preset switch to Tick at 0.597 s (no retrigger)", 20, 26); g.font = "14px Segoe UI, Arial";
  panel(g, 40, 70, 1060, 180, "RMS per 10 ms (dBFS)", [{ values: envelope(onlyA), color: palette.donor, label: "A Chime, no switch", dt: 480 / RATE }, { values: envelope(switched), color: palette.osct, label: "A Chime → Tick", dt: 480 / RATE }], -120, -20, " dB", [S / RATE]);
  panel(g, 40, 300, 1060, 170, "A → Tick → Chime retriggered (0.101 / 0.597 / 1.104 s) vs both placements (A 0.101, B 0.4 s)", [{ values: envelope(aba), color: palette.osct, label: "A→B→A", dt: 480 / RATE }, { values: envelope(both), color: "#2da44e", label: "A + B", dt: 480 / RATE }], -120, -20, " dB", [T / RATE, S / RATE, S2 / RATE]);
  await png("3-tails", c);
  return result;
}

// ---------- 4. Wet PCM against the donor ----------
async function wet() {
  const donorPreset = (id: string, over?: { synth?: string; p?: Record<string, number> }) => {
    const p = JSON.parse(JSON.stringify(inputs.donor[id])) as { synth: string; p: Record<string, number> };
    if (over?.synth) p.synth = over.synth;
    if (over?.p) Object.assign(p.p, over.p);
    return p;
  };
  const T = 4864;
  const cases: Array<{ name: string; preset?: string; values?: Record<string, number>; donor: unknown; seconds: number;
    osct: (r: Rig, f: number) => void; donorActions: Array<[number, (d: ReturnType<typeof donorWet>) => void]> }> = [];
  // #472: every case fires the placement's public trigger (voice, filter envelope and LFO reset), as a reader does.
  const shot = (name: string, preset: string, donor: unknown, values?: Record<string, number>) => cases.push({ name, preset: values ? undefined : preset, values, donor, seconds: 4,
    osct: (r, f) => { if (f === T) { seed(0x5a); r.sound.fire("a", "trigger"); } }, donorActions: [[0, d => d.prime()], [T, d => { seed(0x5a); d.play(); }]] });
  shot("chime", "chime", donorPreset("chime"));
  for (const id of ["fall", "hiss", "rise", "swell", "thud"]) shot(id, id, donorPreset(id));
  // The same Chime one second after the graph opens, when every FX glide from the build has settled.
  cases.push({ name: "chime-settled", preset: "chime", donor: donorPreset("chime"), seconds: 5,
    osct: (r, f) => { if (f === 48128) { seed(0x5a); r.sound.fire("a", "trigger"); } },
    donorActions: [[0, d => d.prime()], [48128, d => { seed(0x5a); d.play(); }]] });
  shot("tick", "tick", donorPreset("tick"));
  shot("breeze-gust", "breeze", donorPreset("breeze", { synth: "noise" }));
  const chimeValues = { ...inputs.presets.chime.values };
  shot("pluck", "", donorPreset("chime", { synth: "pluck", p: { pitch: 330, len: 1.2, tone: .4, shape: .6 } }), { ...chimeValues, synth: 4, pitch: 330, len: 1.2, tone: .4, shape: .6 });
  shot("grain", "", donorPreset("chime", { synth: "grain", p: { pitch: 880, len: .8, tone: .4, shape: .5, glitch: .3 } }), { ...chimeValues, synth: 5, pitch: 880, len: .8, tone: .4, shape: .5, glitch: .3 });
  // Continuous Breeze: level rises 0 → .9 over .6 s, holds, returns to 0 at 1.8 s.
  const level = (f: number) => f < T ? 0 : f < 33664 ? (f - T) / (33664 - T) * .9 : f < 86400 ? .9 : 0;
  cases.push({ name: "breeze-continuous", preset: "breeze", donor: donorPreset("breeze"), seconds: 5,
    osct: (r, f) => { if (f >= T && f % 1536 === 0 && f <= 87552) { if (f === 6144) seed(0x5a); r.sound.tune("a~voice", { level: level(f) }); } },
    donorActions: [[0, d => d.prime()] as [number, (d: ReturnType<typeof donorWet>) => void]].concat(Array.from({ length: Math.floor((87552 - T) / 1536) + 2 }, (_, k) => {
      const f = Math.ceil(T / 1536) * 1536 + k * 1536;
      return [f, (d: ReturnType<typeof donorWet>) => { if (f === 6144) seed(0x5a); d.wind(level(f)); }] as [number, (d: ReturnType<typeof donorWet>) => void];
    })) });
  const out: Record<string, unknown> = {};
  const plots: Array<{ name: string; osct: AudioBuffer; donor: AudioBuffer }> = [];
  for (const test of cases) {
    const data = graph();
    place(data, "a", test.preset ? { preset: test.preset } : { values: test.values });
    let r!: Rig;
    const osct = await render(test.seconds, async ctx => {
      r = await rig(ctx, data);
      return frame => { test.osct(r, frame); r.sound.tick(QUANTUM / RATE); };
    });
    r.sound.dispose();
    const donor = await donorRender(test.seconds, test.donor, test.donorActions);
    const eo = envelope(osct), ed = envelope(donor);
    let num = 0, d1 = 0, d2 = 0, maxDiff = 0, n = 0;
    const mo = eo.reduce((a, v) => a + (Number.isFinite(v) ? Math.max(v, -100) : -100), 0) / eo.length;
    const md = ed.reduce((a, v) => a + (Number.isFinite(v) ? Math.max(v, -100) : -100), 0) / ed.length;
    eo.forEach((v, i) => {
      const a = (Number.isFinite(v) ? Math.max(v, -100) : -100) - mo, b = (Number.isFinite(ed[i]) ? Math.max(ed[i], -100) : -100) - md;
      num += a * b; d1 += a * a; d2 += b * b;
      if (Math.max(v, ed[i]) > -70) { maxDiff = Math.max(maxDiff, Math.abs(v - ed[i])); n++; }
    });
    const so = spectrum(osct, T, T + 96000, thirdOctaves), sd = spectrum(donor, T, T + 96000, thirdOctaves);
    const top = Math.max(...sd);
    const bandDiffs = so.map((v, i) => sd[i] > top - 40 ? round(v - sd[i], 1) : null);
    const L = osct.getChannelData(0), DL = donor.getChannelData(0);
    out[test.name] = {
      onset: { osct: firstAbove(L, 0), donor: firstAbove(DL, 0) },
      peakDb: { osct: round(db(peak(L))), donor: round(db(peak(DL))) },
      rmsDb: { osct: round(db(rms(osct, 0, osct.length))), donor: round(db(rms(donor, 0, donor.length))) },
      tailEndAtMinus80Db: { osct: tailEnd(osct, -80), donor: tailEnd(donor, -80) },
      centroidHz: { osct: round(centroid(osct, T, T + 96000), 0), donor: round(centroid(donor, T, T + 96000), 0) },
      envelopeCorrelation: round(num / Math.sqrt(d1 * d2), 4), maxEnvelopeDiffDbAboveMinus70: round(maxDiff), windows: n,
      thirdOctaveDiffDb: Object.fromEntries(thirdOctaves.map((f, i) => [f, bandDiffs[i]])),
      ...(test.name === "breeze-continuous" ? {
        rmsDbAt: Object.fromEntries([[0.5, 24000], [1.2, 57600], [1.7, 81600], [2.5, 120000], [3.6, 172800], [4.8, 230400]].map(([s, f]) => [s, { osct: win(osct, f), donor: win(donor, f) }])),
        silentAfterRelease: { osct: firstAbove(L, 86400 + 48000 * 2.6) < 0, donor: firstAbove(DL, 86400 + 48000 * 2.6) < 0 },
      } : {}),
    };
    await save("4-" + test.name + "-osct", osct);
    await save("4-" + test.name + "-donor", donor);
    plots.push({ name: test.name, osct, donor });
  }
  function win(b: AudioBuffer, f: number) { return round(db(rms(b, f - 2400, f + 2400))); }
  const { c, g } = canvas(1500, 1250);
  g.font = "16px Segoe UI, Arial"; g.fillText("#472 · Sama public trigger through the full wet chain and Master vs the pinned donor (RMS per 10 ms, dBFS)", 20, 26); g.font = "14px Segoe UI, Arial";
  plots.forEach((p, i) => {
    const x = 30 + (i % 3) * 490, y = 70 + Math.floor(i / 3) * 290;
    const m = out[p.name] as { envelopeCorrelation: number; centroidHz: { osct: number; donor: number } };
    panel(g, x, y, 400, 220, `${p.name} · r=${m.envelopeCorrelation} · ${m.centroidHz.osct}/${m.centroidHz.donor} Hz`,
      [{ values: envelope(p.osct), color: palette.osct, label: "OSCT", dt: 480 / RATE }, { values: envelope(p.donor), color: palette.donor, label: "donor", dt: 480 / RATE }], -120, -20, " dB");
  });
  await png("4-wet-vs-donor", c);
  return out;
}

try {
  results.compoundDelivery = await compoundDelivery();
  results.lfoRoute = await lfoRoute();
  results.envelope = await envelopeCase();
  results.tails = await tails();
  results.wet = await wet();
} catch (error) {
  errors.push("fatal: " + (error instanceof Error ? error.stack ?? error.message : String(error)));
}
await fetch("/result", { method: "POST", body: JSON.stringify({ ...results, errors }) });
