/**
 * #475 PCM proof: one trigger to two placements through applySound and the #475 SoundTransport batch, rendered offline
 * at 48 kHz with the prepared Master limiter. Placement A plays hard left, B hard right, so each channel is one placement.
 * Bundled and served by capture-batch.mjs.
 */
import { applySound, pluginSoundFactories, type SoundInstance } from "@engine/audio/sound";
import { SoundTransport, type BatchRejection, type PreparedSound, type ScheduledSubscription } from "@engine/audio/transport";
import { prepareMasterLimiter } from "@engine/audio/prepare-master-limiter";
import { pluginSoundSpecs, type SoundData, type SoundEvent, type SoundModuleSpec } from "@shared/types/sound";
import type { Factory } from "@engine/audio/runtime";

const RATE = 48000;
const QUANTUM = 128;
const errors: string[] = [];

// The transport's 25 ms wall-clock refill is replaced by one refill per rendered quantum.
(window as unknown as { setInterval: () => number }).setInterval = () => 0;
(window as unknown as { clearInterval: () => void }).clearInterval = () => {};

/** A probe voice: a sine started at the prepared frame. It declines while its placement is listed, and can stall the pass. */
const declining = new Set<string>();
let stall: { at: string; ms: number } | undefined;
let wall = 0;
const spec: SoundModuleSpec = { description: "#475 probe voice", interface: { trigger: { signal: "event" }, out: { signal: "audio", direction: "out" } } };
const probe: Factory = ({ context, id }) => {
  const output = context.createStereoPanner();
  output.pan.value = id.startsWith("a") ? -1 : 1;
  const start = (time: number): PreparedSound => {
    const tone = context.createOscillator(), gain = context.createGain();
    tone.frequency.value = id.startsWith("a") ? 440 : 660;
    gain.gain.value = .25;
    tone.connect(gain).connect(output);
    let end = time + .15;
    tone.start(time);
    tone.stop(end);
    return {
      get active() { return context.currentTime < end; },
      cancel(frame) {
        const at = Math.max(0, frame / context.sampleRate);
        if (at >= end) return;
        end = at;
        tone.stop(at);
      },
    };
  };
  return {
    output,
    fire() { start(context.currentTime); },
    prepareTrigger(frame) {
      if (declining.has(id)) return undefined;
      if (stall?.at === id) wall += stall.ms;
      return start(frame / context.sampleRate);
    },
    dispose() { output.disconnect(); },
  };
};
pluginSoundFactories.set("probeVoice", { owner: "factory:osct", spec, factory: probe });
pluginSoundSpecs.set("probeVoice", spec);

function placement(data: SoundData, at: string) {
  data.modules[at + "~voice"] = { module: "probeVoice" };
  data.compounds![at] = { members: [at + "~voice"], interface: { trigger: { at: at + "~voice", item: "trigger" }, out: { at: at + "~voice", item: "out" } } };
  data.links.push({ from: { event: "beat" }, to: { at, item: "trigger" } }, { from: { at: at + "~voice", item: "out" }, to: { at: "master", item: "in" } });
  return data;
}
const graph = (...at: string[]) => at.reduce((data, id) => placement(data, id), { modules: {}, compounds: {}, links: [] } as SoundData);

type Rig = { transport: SoundTransport; sounds: SoundInstance[]; rejections: Array<{ ordinal: number; reason: BatchRejection }>; schedule(frame: number): number };

/** One owner as SceneSound.buildSound wires it: one transport for every graph of the owner, predictable events through it. */
async function rig(ctx: OfflineAudioContext, graphs: SoundData[]): Promise<Rig> {
  const fires = new Map<ScheduledSubscription, () => void>();
  const rejections: Rig["rejections"] = [];
  const transport = new SoundTransport(ctx as unknown as AudioContext, (_, covered, eligible) => {
    for (const [receipt, fire] of fires) if (eligible.has(receipt) && !covered.has(receipt)) fire();
  }, { clock: () => wall, rejected: (occurrence, reason) => rejections.push({ ordinal: occurrence.ordinal, reason }) });
  const listen = (source: SoundEvent, fire: () => void, prepare?: (frame: number, payload?: unknown) => PreparedSound | undefined, sounded?: (frame: number) => void) => {
    const receipt: ScheduledSubscription = { sounded, matches: o => o.event === source.event, prepare: prepare && (o => prepare(o.frame, o.payload)) };
    fires.set(receipt, fire);
    const remove = transport.subscribe(receipt);
    return Object.assign(() => { remove(); fires.delete(receipt); }, { refresh: () => transport.refresh(receipt), renderedFrame: () => transport.renderedFrame(receipt) });
  };
  const masterLimiter = await prepareMasterLimiter(ctx as unknown as AudioContext);
  if (!masterLimiter) errors.push("Master limiter worklet did not load");
  const sounds = graphs.map(data => applySound(data, {
    context: ctx as unknown as AudioContext, sample: () => Promise.reject(new Error("no samples")), listen, masterLimiter,
  }));
  let ordinal = 0;
  return { transport, sounds, rejections, schedule: frame => {
    const own = ++ordinal;
    transport.enqueue({ event: "beat", frame, ordinal: own });
    return own;
  } };
}

/** One control step per quantum; the context reports "running" to the engine while suspended. */
async function render(seconds: number, setup: (ctx: OfflineAudioContext) => Promise<(frame: number) => void>) {
  const ctx = new OfflineAudioContext(2, Math.round(seconds * RATE), RATE);
  Object.defineProperty(ctx, "state", { get: () => "running", configurable: true });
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

function firstAbove(data: Float32Array, from: number, to: number) {
  for (let i = Math.max(0, from); i < Math.min(to, data.length); i++) if (data[i] !== 0) return i;
  return -1;
}
function lastAbove(data: Float32Array, from: number, to: number) {
  for (let i = Math.min(to, data.length) - 1; i >= Math.max(0, from); i--) if (data[i] !== 0) return i;
  return -1;
}
function peakDb(data: Float32Array, from: number, to: number) {
  let peak = 0;
  for (let i = Math.max(0, from); i < Math.min(to, data.length); i++) peak = Math.max(peak, Math.abs(data[i]));
  return peak ? Math.round(2000 * Math.log10(peak)) / 100 : null;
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

/** A: left channel, B: right channel – the first non-zero frame of each in [frame − 2000, frame + window) (−1 = silent) */
function measure(buffer: AudioBuffer, frame: number, window = 9000) {
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  return { frame, a: firstAbove(L, frame - 2000, frame + window), b: firstAbove(R, frame - 2000, frame + window),
    lastA: lastAbove(L, frame - 2000, frame + window), lastB: lastAbove(R, frame - 2000, frame + window),
    peakA: peakDb(L, frame - 2000, frame + window), peakB: peakDb(R, frame - 2000, frame + window) };
}

async function runCase(name: string, graphs: SoundData[], script: (r: Rig, frame: number) => void, frames: number[]) {
  declining.clear();
  stall = undefined;
  let r!: Rig;
  const buffer = await render(1.2, async ctx => {
    r = await rig(ctx, graphs);
    return frame => {
      script(r, frame);
      r.transport.refill();
      for (const sound of r.sounds) sound.tick(QUANTUM / RATE);
    };
  });
  for (const sound of r.sounds) sound.dispose();
  r.transport.dispose();
  await fetch("/pcm/" + name, { method: "POST", body: wav(buffer) });
  return { guard: r.transport.guard, windows: frames.map(frame => measure(buffer, frame)), rejections: r.rejections };
}

const F1 = 12037, F2 = 24061, F3 = 36011;
const results: Record<string, unknown> = {};
try {
  results.acceptTogether = await runCase("1-accept-together", [graph("a", "b")], (r, frame) => {
    if (frame === 2048) r.schedule(F1);
  }, [F1]);
  results.declineOnB = await runCase("2-decline-on-b", [graph("a", "b")], (r, frame) => {
    if (frame === 2048) { declining.add("b~voice"); r.schedule(F1); }
    if (frame === F1 + 3 * QUANTUM) declining.delete("b~voice");
  }, [F1]);
  results.cancelAfterPrepareWithAnotherQueued = await runCase("3-cancel-after-prepare", [graph("a", "b")], (r, frame) => {
    if (frame === 2048) { r.schedule(F1); r.schedule(F2); }
    if (frame === 6144) r.transport.cancel(1);
  }, [F1, F2]);
  results.sameFrameDistinctOrdinals = await runCase("4-same-frame-ordinals", [graph("a", "b")], (r, frame) => {
    if (frame === 2048) { r.schedule(F1); r.schedule(F1); }
    if (frame === 6144) r.transport.cancel(1);
  }, [F1]);
  results.missedInsideGuard = await runCase("5-missed", [graph("a", "b")], (r, frame) => {
    if (frame === 11904) r.schedule(F1);
    if (frame === 12032) r.schedule(F2);
  }, [F1, F2]);
  results.stalledPass = await runCase("6-stalled-pass", [graph("a", "b")], (r, frame) => {
    if (frame === 9984) { stall = { at: "b~voice", ms: 40 }; r.schedule(F1); stall = undefined; }
    if (frame === 20000 - 20000 % QUANTUM) r.schedule(F2);
  }, [F1, F2]);
  results.lateCancelStopsBothTogether = await runCase("7-late-cancel", [graph("a", "b")], (r, frame) => {
    if (frame === 2048) r.schedule(F1);
    if (frame === F1 - F1 % QUANTUM - QUANTUM) r.transport.cancel(1);
  }, [F1]);
  results.ownerRetiredBeforeOnset = await runCase("8-owner-retired", [graph("a"), graph("b")], (r, frame) => {
    if (frame === 2048) r.schedule(F1);
    if (frame === 6144) r.sounds[1].dispose();
    if (frame === 12800) r.schedule(F3);
  }, [F1, F3]);
} catch (error) {
  errors.push("fatal: " + (error instanceof Error ? error.stack ?? error.message : String(error)));
}
await fetch("/result", { method: "POST", body: JSON.stringify({ ...results, errors }) });
