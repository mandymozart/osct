import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "../../../../fixtures/sound-lab/plugins/sampler";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { ReaderVisits } from "../../scene/reader-visits";
import { DirectSoundTransport, scopedSound } from "../direct-transport";
import { applySound } from "../sound";

const cleanups: Array<() => void> = [];
beforeEach(() => installPlugin("proofSampler", { register }));
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  uninstallPlugin("proofSampler");
});

function pcm(marker: number, frames = 800, rate = 100) {
  const channel = new Float32Array(frames);
  channel[0] = marker;
  return { duration: frames / rate, sampleRate: rate, length: frames, numberOfChannels: 1,
    getChannelData: () => channel } as unknown as AudioBuffer;
}

function fixture(type: string, levels = false) {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const source = () => ({ ...node(), buffer: null as AudioBuffer | null, start: vi.fn(), stop: vi.fn(), playbackRate: param() });
  const voices: ReturnType<typeof source>[] = [];
  const context = {
    state: "running", currentTime: 0, sampleRate: 100, destination: node(),
    createBuffer: (_channels: number, frames: number, rate: number) => pcm(0, frames, rate),
    createStereoPanner: () => ({ ...node(), pan: param() }), createGain: () => ({ ...node(), gain: param() }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param() }),
    createBufferSource() { const voice = source(); voices.push(voice); return voice; },
  } as unknown as AudioContext;
  const loads = new Map<string, { resolve(value: AudioBuffer): void; reject(error: Error): void }>();
  const cache = new Map<string, Promise<AudioBuffer>>();
  const decode = vi.fn((url: string) => new Promise<AudioBuffer>((resolve, reject) => {
    loads.set(url, { resolve, reject });
  }));
  const sample = (url: string) => {
    if (!cache.has(url)) cache.set(url, decode(url).catch(error => { cache.delete(url); throw error; }));
    return cache.get(url)!;
  };
  let quality = "low";
  const clip = { module: type, values: { sample: "base", start: .25, length: 1, release: .1 },
    ...(levels && { levels: [{ level: 64, src: "low" }, { level: 192, src: "high" }] }) };
  const options = { context, sample, selectSample: () => quality };
  const graph = applySound({ modules: { first: clip, sibling: clip }, links: [] }, options);
  cleanups.push(graph.dispose);
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  async function resolve(url: string, buffer: AudioBuffer) {
    expect(loads.has(url), "decode requested for " + url).toBe(true);
    loads.get(url)!.resolve(buffer);
    await settle();
  }
  return { graph, voices, decode, resolve, loads, settle, quality: (name: string) => { quality = name; },
    hit: (id = "first") => graph.fire(id, "trigger") };
}

describe.each(["sampler", "librarySampler"])("%s deferred requests", type => {
  it("plays one ordinary base URL trigger with the selected buffer", async () => {
    const f = fixture(type);
    const buffer = pcm(1);
    f.hit();
    await f.resolve("base", buffer);
    expect(f.voices).toHaveLength(1);
    expect(f.voices[0].buffer).toBe(buffer);
    expect(f.voices[0].start.mock.calls[0]).toEqual([0, 2, 1.1]);
  });

  it("repeated stop during held polyphony prevents revival and leaves the sibling resumable", async () => {
    const f = fixture(type);
    f.hit();
    await f.resolve("base", pcm(1));
    f.hit();
    f.graph.tune("sibling", { start: .5 });
    f.hit("sibling");
    await f.settle();
    expect(f.voices).toHaveLength(3);
    f.graph.hold();
    f.graph.direct("first", "stop", "scene:first");
    f.graph.direct("first", "stop", "scene:first");
    f.graph.resume();
    await f.settle();
    expect(f.voices.slice(3).map(v => v.start.mock.calls[0][1])).toEqual([4]);
    f.hit(); await f.settle();
    expect(f.voices).toHaveLength(5);
  });

  it("starts each admitted trigger once from one unresolved decode", async () => {
    const f = fixture(type);
    f.hit(); f.hit();
    await f.resolve("base", pcm(1));
    expect(f.decode).toHaveBeenCalledTimes(1);
    expect(f.voices.map(v => v.start.mock.calls.length)).toEqual([1, 1]);
  });

  it("cancels only the selected instance's old requests and admits a fresh play", async () => {
    const f = fixture(type);
    f.hit(); f.hit("sibling");
    f.graph.tune("first", { start: .5 });
    f.graph.direct("first", "stop", "scene:first");
    f.hit();
    await f.resolve("base", pcm(1));
    expect(f.voices.map(v => v.start.mock.calls[0][1]).sort()).toEqual([2, 4]);
    expect(f.decode).toHaveBeenCalledTimes(1);
  });

  it("captures URL, direction, start and length per request across out-of-order completion", async () => {
    const f = fixture(type, true);
    const low = pcm(1), high = pcm(2);
    f.hit();
    f.quality("high");
    f.graph.tune("first", { start: .5, length: 2 });
    f.graph.fire("first", "reverse");
    f.hit();
    await f.resolve("high", high);
    await f.resolve("low", low);
    expect(f.voices).toHaveLength(2);
    expect(f.voices[0].buffer!.getChannelData(0)[high.length - 1]).toBe(2);
    expect(f.voices[0].start.mock.calls[0].slice(1)).toEqual([4, 2.1]);
    expect(f.voices[1].buffer).toBe(low);
    expect(f.voices[1].start.mock.calls[0].slice(1)).toEqual([2, 1.1]);
    f.hit(); await f.settle();
    expect(f.voices).toHaveLength(3);
    expect(f.decode.mock.calls.flat()).toEqual(["low", "high"]);
  });

  it.each(["hold", "mute"] as const)("drops both pending renditions across transient %s", async boundary => {
    const f = fixture(type, true);
    f.hit(); f.quality("high"); f.hit();
    if (boundary === "hold") { f.graph.hold(); f.graph.resume(); }
    else { f.graph.mute(true); f.graph.mute(false); }
    await f.resolve("high", pcm(2)); await f.resolve("low", pcm(1));
    expect(f.voices).toHaveLength(0);
  });

  it("clears failed entries and retries only a fresh request", async () => {
    const f = fixture(type);
    f.hit(); f.hit();
    f.loads.get("base")!.reject(Error("controlled decode failure"));
    await f.settle();
    expect(f.voices).toHaveLength(0);
    f.hit(); await f.resolve("base", pcm(1));
    expect(f.decode).toHaveBeenCalledTimes(2);
    expect(f.voices).toHaveLength(1);
  });

  it.each(["visit", "registration", "target"] as const)("expires the original %s while decoding an experience voice", async boundary => {
    const f = fixture(type);
    const visits = new ReaderVisits();
    cleanups.push(() => visits.dispose());
    visits.enter("A");
    const bus = new DirectSoundTransport();
    const target = bus.mountExperience(f.graph);
    const caller = bus.mountScene(f.graph, visits);
    let registered = true;
    scopedSound(caller.bind(() => registered)).play("experience:first");
    if (boundary === "visit") { visits.enter("B"); visits.enter("A"); }
    else if (boundary === "registration") registered = false;
    else target.retire();
    await f.resolve("base", pcm(1));
    expect(f.voices).toHaveLength(0);
    bus.mountExperience(f.graph);
    const fresh = bus.mountScene(f.graph, visits);
    scopedSound(fresh.bind(() => true)).play("experience:first");
    await f.settle();
    expect(f.voices).toHaveLength(1);
  });
});
