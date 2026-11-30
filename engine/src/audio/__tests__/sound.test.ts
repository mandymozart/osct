import { SoundTransport, type ScheduledSubscription } from "../transport";
import { Group } from "three";
import { applyLogic, runRuleByHand } from "../../scene/behaviour";
import { runtimeApi } from "../../scene/plugin-runtime";
import { applyComponents, installPlugin, uninstallPlugin } from "../../scene/plugins";
import { describe, expect, it, vi } from "vitest";
import type { SoundData, SoundModuleData } from "@shared/types/sound";
import { BUS_ID_PATTERN, newBusId, soundBusIdentities } from "@shared/types/sound";
import type { LibraryDocumentRef, SoundPresetDocument, SoundPresetRef } from "@shared/types/sound-presets";
import { rulesData, readRules } from "@shared/types/behaviour";
import { selectSoundPreset } from "@shared/types/resolve-sound-preset";
import { busAddress } from "../bus-routing";
import { controlMapping } from "../control-mapping";
import { ReaderVisits } from "../../scene/reader-visits";
import { DirectSoundTransport, scopedSound, transportInlet, type ProviderSpec } from "../direct-transport";
import { applySound, inletValue, lfoWave } from "../sound";
import type { SpatialAudioTap } from "../spatial-audio";
import { register as spatialPlugin } from "../../../../server/api/src/factory/osct/plugins/spatial/index";

function mockAudio() {
  let level = 0;
  let context: AudioContext;
  const param = (value = 0) => ({
    value,
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelAndHoldAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });
  const node = () => ({ get context() { return context; }, connect: vi.fn(), disconnect: vi.fn() });
  const gain = () => ({ ...node(), gain: param(1) });
  const panner = () => ({ ...node(), pan: param() });
  const gains: ReturnType<typeof gain>[] = [];
  const panners: ReturnType<typeof panner>[] = [];
  const voices: ReturnType<typeof bufferSource>[] = [];
  function bufferSource() {
    return { ...node(), playbackRate: param(), start: vi.fn(), stop: vi.fn(), buffer: null, onended: null };
  }
  let currentTime = 0;
  context = {
    state: "running", sampleRate: 48000, get currentTime() { return currentTime; }, destination: node(),
    createGain: () => { const next = gain(); gains.push(next); return next; },
    createStereoPanner: () => { const next = panner(); panners.push(next); return next; },
    createAnalyser: () => ({ ...node(), getFloatTimeDomainData: (values: Float32Array) => values.fill(level) }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), knee: param() }),
    createBufferSource: () => { const voice = bufferSource(); voices.push(voice); return voice; },
  } as unknown as AudioContext;
  const sample = async () => ({ duration: 4, sampleRate: 24000, numberOfChannels: 1 }) as AudioBuffer;
  return { context, sample, voices, gains, panners, advance: (seconds: number) => { currentTime += seconds; }, signal: (value: number) => { level = value; } };
}

describe("sound graph", () => {
  it("shares one prepared Master stage, preserves experience control during scene retirement, and releases the final output", () => {
    const audio = mockAudio();
    const asNode = () => audio.context.createGain();
    const limiter = { input: asNode(), output: asNode(), setCeiling: vi.fn(), dispose: vi.fn() };
    const masterLimiter = vi.fn(() => limiter);
    const scope = { experienceId: "book" };
    const build = (gain: number, ceiling: number, options = {}) => applySound({
      modules: { master: { module: "master", values: { gain, ceiling } } }, links: [],
    }, { ...audio, ...options });
    const experience = build(.5, -6, { busScope: scope, masterLimiter });
    const [,, experienceGate, masterGain] = audio.gains;
    const sceneFirstGain = audio.gains.length;
    const scene = build(.75, -12, { busScope: { ...scope, sceneId: "a" }, page: true, masterLimiter });
    const [sceneGate, sceneLevel] = audio.gains.slice(sceneFirstGain);
    const preview = build(.2, -3);
    expect(masterLimiter).toHaveBeenCalledExactlyOnceWith(audio.context, -6);
    expect(masterGain.connect).toHaveBeenCalledExactlyOnceWith(limiter.input);
    expect(limiter.output.connect).toHaveBeenCalledExactlyOnceWith(audio.context.destination);
    expect(experienceGate.connect).toHaveBeenCalledExactlyOnceWith(masterGain);
    expect(sceneGate.connect).toHaveBeenCalledExactlyOnceWith(sceneLevel);
    expect(sceneLevel.connect).toHaveBeenCalledExactlyOnceWith(masterGain);
    expect(sceneLevel.gain.value).toBe(.75);
    expect(masterGain.gain.value).toBe(.5);
    expect(limiter.setCeiling).toHaveBeenCalledExactlyOnceWith(-6);

    preview.tick(.01);
    scene.hold();
    scene.resume();
    expect(sceneGate.gain.setTargetAtTime.mock.calls.map(([value]) => value)).toEqual([0, 1]);
    expect(masterGain.gain.setTargetAtTime).not.toHaveBeenCalled();
    scene.dispose();
    const returning = build(.75, -12, { busScope: { ...scope, sceneId: "a" }, page: true });
    expect(limiter.dispose).not.toHaveBeenCalled();
    expect(masterGain.gain.setTargetAtTime).not.toHaveBeenCalled();
    expect(limiter.setCeiling).toHaveBeenCalledExactlyOnceWith(-6);

    experience.tune("master", { mute: true });
    experience.tick(.01);
    expect(masterGain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, .02);
    experience.tune("master", { mute: false });
    experience.tick(.01);
    expect(masterGain.gain.setTargetAtTime).toHaveBeenLastCalledWith(.5, 0, .02);
    returning.dispose();
    preview.dispose();
    expect(limiter.dispose).not.toHaveBeenCalled();
    experience.dispose();
    expect(limiter.output.disconnect).toHaveBeenCalledExactlyOnceWith(audio.context.destination);
    expect(limiter.dispose).toHaveBeenCalledTimes(1);
    expect(masterGain.disconnect).toHaveBeenCalledTimes(1);
  });

  it("hands Master authority back to the first standalone graph after the experience retires", () => {
    const audio = mockAudio();
    const sound = (gain: number) => ({ modules: { master: { module: "master", values: { gain } } }, links: [] });
    const fallback = applySound(sound(.25), audio);
    const [, masterGain] = audio.gains;
    const experience = applySound(sound(.5), { ...audio, busScope: { experienceId: "book" } });
    expect(masterGain.gain.setTargetAtTime).toHaveBeenCalledExactlyOnceWith(.5, 0, .02);
    fallback.tune("master", { gain: .75 });
    fallback.tick(.01);
    expect(masterGain.gain.setTargetAtTime).toHaveBeenCalledTimes(1);
    const lateLimiter = vi.fn(() => { throw new Error("late factory called"); });
    expect(() => applySound(sound(1), { ...audio, masterLimiter: lateLimiter })).toThrow("before the first graph opens");
    expect(lateLimiter).not.toHaveBeenCalled();
    experience.dispose();
    expect(masterGain.gain.setTargetAtTime).toHaveBeenLastCalledWith(.75, 0, .02);
    fallback.dispose();
    expect(masterGain.disconnect).toHaveBeenCalledTimes(1);
  });

  it("samples post-fader and shared output peaks only on demand and releases both taps with the graph", async () => {
    const audio = mockAudio();
    const addModule = vi.fn(async () => {});
    Object.assign(audio.context, { audioWorklet: { addModule } });
    const ports = Array.from({ length: 2 }, () => ({ postMessage: vi.fn(), close: vi.fn(),
      onmessage: undefined as ((message: { data: object }) => void) | undefined }));
    let installed = 0;
    vi.stubGlobal("AudioWorkletNode", class { readonly port = ports[installed++]; });
    const scope = { experienceId: "book" };
    const graph = applySound({ modules: { bed: { module: "bus", values: { gain: .5 } } }, links: [] }, {
      ...audio, busScope: scope,
    });
    try {
      const bus = await graph.observeBusPeaks(busAddress(scope, "bed"), 256);
      const output = await graph.observeOutputPeaks(256);
      expect(bus).toBeDefined();
      expect(output).toBeDefined();
      expect(addModule).toHaveBeenCalledTimes(1);
      expect(ports[0].postMessage).not.toHaveBeenCalled();
      expect(ports[1].postMessage).not.toHaveBeenCalled();
      const read = bus!.read();
      expect(bus!.read()).toBe(read);
      expect(ports[0].postMessage).toHaveBeenCalledExactlyOnceWith(1);
      ports[0].onmessage?.({ data: { id: 1, frameEnd: 256, current: [.2, .1], held: [.3, .3] } });
      await expect(read).resolves.toEqual({ frameEnd: 256, current: [.2, .1], held: [.3, .3] });
      bus!.resetHeld();
      expect(graph.base("bed", "gain")).toBe(.5);
      expect(ports[0].postMessage).toHaveBeenLastCalledWith("reset");
      const retiring = output!.read();
      graph.dispose();
      await expect(retiring).resolves.toBeUndefined();
      for (const port of ports) {
        expect(port.postMessage).toHaveBeenLastCalledWith("close");
        expect(port.close).toHaveBeenCalledTimes(1);
      }
    } finally {
      graph.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("uses immutable bus identity across a renamed graph key and refuses a retired destination after recreation", () => {
    const audio = mockAudio();
    const experience = { experienceId: "book" };
    const scene = { ...experience, sceneId: "sound-lab" };
    const endpoint = busAddress(scene, "witnessed-bed");
    const send = { from: busAddress(scene, "source"), to: endpoint, tap: "post", amount: 1 } as const;
    const experienceGraph = applySound({ modules: { bed: { module: "bus" } }, links: [] }, {
      ...audio, busScope: experience, busIdentities: new Map([["bed", "witnessed-bed"]]),
    });
    const buildScene = (localKey: string, identity: string, solo: boolean) => applySound({
      modules: { source: { module: "bus" }, [localKey]: { module: "bus", values: { solo } } }, links: [],
    }, { ...audio, busScope: scene, busIdentities: new Map([[localKey, identity]]), busSends: [send] });

    const sceneGraph = buildScene("bed", "witnessed-bed", true);
    expect(sceneGraph.busAddress("bed")).toBe(endpoint);
    expect(sceneGraph.busEligible(endpoint)).toBe(true);
    expect(sceneGraph.unresolvedBusSends).toEqual([]);
    expect(experienceGraph.busAddress("bed")).toBe(busAddress(experience, "witnessed-bed"));
    expect(experienceGraph.busEligible(endpoint)).toBeUndefined();
    const previousVisit = sceneGraph.live.get("bed");
    sceneGraph.dispose();

    const renamed = buildScene("rest", "witnessed-bed", true);
    expect(renamed.busAddress("rest")).toBe(endpoint);
    expect(renamed.busEligible(endpoint)).toBe(true);
    expect(renamed.unresolvedBusSends).toEqual([]);
    expect(renamed.live.get("rest")).toBeDefined();
    expect(renamed.live.get("rest")).not.toBe(previousVisit);
    renamed.dispose();

    const replacement = buildScene("bed", "new-bed", false);
    expect(replacement.busAddress("bed")).toBe(busAddress(scene, "new-bed"));
    expect(replacement.busEligible(endpoint)).toBeUndefined();
    expect(replacement.unresolvedBusSends).toEqual([send]);
    expect(experienceGraph.busEligible(busAddress(experience, "witnessed-bed"))).toBe(true);
    replacement.dispose();
    experienceGraph.dispose();
  });

  it("addresses authored buses by their stored id: same name and key in both scopes, rename, namesake recreation (#434 amendment, #435)", () => {
    const audio = mockAudio();
    const experience = { experienceId: "book" };
    const scene = { ...experience, sceneId: "sound-lab" };
    const experienceSound: SoundData = { modules: { Bed: { module: "bus", id: "bus-bedexperience" } }, links: [] };
    const sceneSound = (key: string, id: string, solo: boolean): SoundData => ({
      modules: { source: { module: "bus", id: "bus-source" }, [key]: { module: "bus", id, values: { solo } } }, links: [],
    });
    const endpoint = busAddress(scene, "bus-bedscene");
    const send = { from: busAddress(scene, "bus-source"), to: endpoint, tap: "post", amount: 1 } as const;
    const build = (sound: SoundData) => applySound(sound, { ...audio, busScope: scene, busIdentities: soundBusIdentities(sound), busSends: [send] });

    const experienceGraph = applySound(experienceSound, { ...audio, busScope: experience, busIdentities: soundBusIdentities(experienceSound) });
    const authored = sceneSound("Bed", "bus-bedscene", true);
    const sceneGraph = build(authored);
    // Same label, same local key: each owner addresses its own bus
    expect(sceneGraph.busAddress("Bed")).toBe(endpoint);
    expect(experienceGraph.busAddress("Bed")).toBe(busAddress(experience, "bus-bedexperience"));
    expect(sceneGraph.busEligible(endpoint)).toBe(true);
    expect(sceneGraph.unresolvedBusSends).toEqual([]);
    sceneGraph.dispose();

    // Rename: the key changes, the stored id goes with the module
    const { Bed, ...rest } = authored.modules;
    const renamed = build({ ...authored, modules: { ...rest, Rest: Bed } });
    expect(renamed.busAddress("Rest")).toBe(endpoint);
    expect(renamed.busEligible(endpoint)).toBe(true);
    expect(renamed.unresolvedBusSends).toEqual([]);
    renamed.dispose();

    // Deleted and made again under the old name: a fresh id, so the old send finds nothing and nothing inherits the solo
    const fresh = newBusId();
    expect(fresh).toMatch(BUS_ID_PATTERN);
    expect(fresh).not.toBe("bus-bedscene");
    const recreated = build(sceneSound("Bed", fresh, false));
    expect(recreated.busAddress("Bed")).toBe(busAddress(scene, fresh));
    expect(recreated.busEligible(endpoint)).toBeUndefined();
    expect(recreated.unresolvedBusSends).toEqual([send]);
    expect(experienceGraph.busEligible(busAddress(experience, "bus-bedexperience"))).toBe(true);
    recreated.dispose();

    // A draft without ids behaves as before: the key is the address
    const legacy = applySound({ modules: { Bed: { module: "bus" } }, links: [] }, { ...audio, busScope: scene, busIdentities: soundBusIdentities({ modules: { Bed: { module: "bus" } }, links: [] }) });
    expect(legacy.busAddress("Bed")).toBe(busAddress(scene, "Bed"));
    legacy.dispose();
    experienceGraph.dispose();
  });

  it("shares bus eligibility with strips and gates the main route and both send taps independently of the fader", () => {
    const audio = mockAudio();
    const busScope = { experienceId: "book", sceneId: "sound-lab" };
    const address = (id: string) => busAddress(busScope, id);
    const retired = busAddress({ experienceId: "book" }, "pre");
    const missing = { from: address("keys"), to: retired, tap: "pre", amount: .75 } as const;
    const graph = applySound({
      modules: {
        keys: { module: "bus", values: { gain: .5, pan: -1, solo: true } },
        pre: { module: "bus" }, post: { module: "bus" }, sibling: { module: "bus" },
      },
      links: ["keys", "pre", "post", "sibling"].map(at => ({ from: { at, item: "out" }, to: { at: "master", item: "in" } })),
    }, {
      ...audio, busScope,
      busSends: [
        { from: address("keys"), to: address("pre"), tap: "pre", amount: .25 },
        { from: address("keys"), to: address("post"), tap: "post", amount: .75 },
        missing,
      ],
    });
    // The session output is allocated before the channels, and the sends after the shared Master.
    const [sessionOutput, keyGate, keyFader, preGate, , postGate, , siblingGate, , , preSend, postSend] = audio.gains;
    const [keyPan] = audio.panners;
    try {
      expect(keyGate.connect).toHaveBeenCalledExactlyOnceWith(keyPan);
      expect(keyPan.connect.mock.calls).toEqual([[keyFader], [preSend]]);
      expect(keyFader.connect.mock.calls).toEqual([[sessionOutput], [postSend]]);
      expect(preSend.connect).toHaveBeenCalledExactlyOnceWith(preGate);
      expect(postSend.connect).toHaveBeenCalledExactlyOnceWith(postGate);
      expect([preSend.gain.value, postSend.gain.value]).toEqual([.25, .75]);
      expect([keyFader.gain.value, keyPan.pan.value, siblingGate.gain.value]).toEqual([.5, -1, 0]);
      expect(graph.unresolvedBusSends).toEqual([missing]);
      expect(graph.busEligible(retired)).toBeUndefined();
      for (const id of ["keys", "pre", "post"]) expect(graph.busEligible(address(id))).toBe(true);
      expect(graph.busEligible(address("sibling"))).toBe(false);

      graph.tune("keys", { mute: true, pan: 1 });
      graph.tick(.01);
      expect(graph.busEligible(address("keys"))).toBe(false);
      expect(graph.busEligible(address("pre"))).toBe(true);
      expect(keyGate.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, .02);
      expect(keyFader.gain.setTargetAtTime).toHaveBeenLastCalledWith(.5, 0, .02);
      expect(keyPan.pan.setTargetAtTime).toHaveBeenLastCalledWith(1, 0, .02);

      graph.tune("keys", {}, ["solo", "pan"]);
      expect(graph.busEligible(address("keys"))).toBe(false);
      expect(graph.busEligible(address("sibling"))).toBe(true);
      expect(siblingGate.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 0, .02);
      graph.tick(.01);
      expect(keyPan.pan.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, .02);
      expect(graph.base("keys", "gain")).toBe(.5);
    } finally {
      graph.dispose();
    }
    expect(keyPan.disconnect.mock.calls).toEqual([[preSend], []]);
    expect(keyFader.disconnect.mock.calls).toEqual([[postSend], []]);
    expect(preSend.disconnect).toHaveBeenCalledTimes(1);
    expect(postSend.disconnect).toHaveBeenCalledTimes(1);
  });

  it("hears a placement's inner bus on the path of the strip it feeds, with any solo – no strip of its own to show (#435 × #430)", () => {
    const audio = mockAudio();
    const busScope = { experienceId: "book", sceneId: "sound-lab" };
    const address = (id: string) => busAddress(busScope, id);
    /** The factory Sama's shape: voices summed on its own bus `sama~sum`, its output into `into` (a strip or the scene's bus) */
    const build = (into: string, solo: string) => applySound({
      modules: {
        "sama~voice": { module: "sampler" }, "sama~sum": { module: "bus" }, page: { module: "bus" },
        pad: { module: "bus", values: { solo: solo === "pad" } }, claw: { module: "bus", values: { solo: solo === "claw" } },
      },
      compounds: { sama: { members: ["sama~voice", "sama~sum"], interface: { out: { at: "sama~sum", item: "out" } },
        instrument: { id: "factory:osct:sama-instrument", revision: 1, name: "Sama", output: "out", controls: {} } } },
      links: [
        { from: { at: "sama~voice", item: "out" }, to: { at: "sama~sum", item: "in" } },
        { from: { at: "sama", item: "out" }, to: { at: into, item: "in" } },
        ...["pad", "claw"].map(at => ({ from: { at, item: "out" }, to: { at: "page", item: "in" } })),
        { from: { at: "page", item: "out" }, to: { at: "master", item: "in" } },
      ],
    }, { ...audio, busScope });
    const heard = (into: string, solo: string) => {
      const graph = build(into, solo);
      try { return { sama: graph.busEligible(address("sama~sum")), pad: graph.busEligible(address("pad")) }; } finally { graph.dispose(); }
    };
    // Into a strip: soloing that strip hears it, soloing another dims the strip and the placement with it
    expect(heard("pad", "pad")).toEqual({ sama: true, pad: true });
    expect(heard("pad", "claw")).toEqual({ sama: false, pad: false });
    // Straight into the scene's bus (the review's case: Sama and Claw soloed, the placed Sama silent): heard as the
    // scene's bus is – the same as a direct source the Mix lists under the scene
    expect(heard("page", "claw").sama).toBe(true);
    expect(heard("page", "").sama).toBe(true);
    const graph = build("pad", "claw");
    try {
      graph.tune("claw", {}, ["solo"]);
      expect(graph.busEligible(address("sama~sum"))).toBe(true);
    } finally { graph.dispose(); }
  });

  it("recalls sparse presets by picker, control slot and rule with one placement's isolated own values", () => {
    const instrument = { kind: "project", id: "sampler" } as const;
    const doc = (id: string, values: Record<string, number>, target: LibraryDocumentRef = instrument): SoundPresetDocument =>
      ({ ref: { kind: "project", id }, version: 1, definition: { name: id, instrument: target, values } });
    const a = doc("A", { pitch: 12, pan: .6 });
    const b = doc("B", { length: .3 });
    const foreign = doc("Foreign", { pitch: 24 }, { kind: "project", id: "different" });
    const missing = { ref: { kind: "project", id: "A" }, version: 2 } as const;
    const pin = ({ ref, version }: SoundPresetRef): SoundPresetRef => ({ ref, version });
    const group = (at: string, pitch: number) => ({
      members: [at], interface: {
        out: { at, item: "out" }, pitch: { at, item: "pitch" }, pan: { at, item: "pan" }, length: { at, item: "length" },
      },
      instrument: { id: instrument.id, revision: 1, name: "Sampler", output: "out",
        controls: { pitch: { label: "Pitch", default: -8 }, pan: { label: "Pan", default: 0 }, length: { label: "Length", default: .7 } },
        values: { pitch }, presetChoices: [pin(a), pin(b), pin(foreign), pin(missing)], },
    });
    const data: SoundData = {
      modules: {
        first: { module: "sampler", values: { pitch: 3, pan: 0, length: .7 } },
        second: { module: "sampler", values: { pitch: 17, pan: 0, length: .7 } },
        choose: { module: "macro" },
      },
      compounds: { instrumentOne: group("first", 3), instrumentTwo: group("second", 17) },
      presets: [a, b, foreign],
      links: [{ from: { at: "choose", item: "out" }, to: { at: "instrumentOne", item: "@preset" }, range: [0, 4] }],
    };
    const chosen = [a, b, a, null].reduce<SoundData>((sound, next, index) => {
      const result = selectSoundPreset(sound, "instrumentOne", next && pin(next)).sound;
      expect(result.modules.first.values).toEqual([
        { pitch: 12, pan: .6, length: .7 }, { pitch: -8, pan: 0, length: .3 },
        { pitch: 12, pan: .6, length: .7 }, { pitch: 3, pan: 0, length: .7 },
      ][index]);
      expect(result.compounds?.instrumentOne.instrument?.values).toEqual({ pitch: 3 });
      expect(result.modules.second).toBe(data.modules.second);
      return result;
    }, data);
    const drift = doc("Saved before the edit", { pitch: 42, removedControl: .3, length: .4 });
    const afterEdit = selectSoundPreset({ ...data, presets: [drift] }, "instrumentOne", pin(drift));
    expect(afterEdit.sound.modules.first.values).toEqual({ pitch: -8, pan: 0, length: .4 });
    expect(afterEdit.diagnostics.join(" ")).toMatch(/obsolete control removedControl.*incompatible value for Pitch \(pitch\)/);
    const errors: string[] = [];
    const sound = applySound(JSON.parse(JSON.stringify(chosen)), { ...mockAudio(), presetDiagnostic: message => errors.push(message) });
    const read = () => ["pitch", "pan", "length"].map(item => sound.read("first", item));
    const rules = readRules(rulesData([a, b, a, foreign, missing, null].map(next => ({
      on: "selectSoundPreset", when: null, do: [
        { action: "@preset", at: "instrumentOne", preset: next && pin(next) },
        { action: "emit", event: "selectedSoundPreset" },
      ],
    }))));
    const logic = applyLogic(rules, { home: "experience", node: () => ({ missing: "unused" }), recallPreset: sound.recallPreset });
    const heard: Array<Array<number | undefined>> = [];
    const stop = runtimeApi("test").events.on("selectedSoundPreset", () => heard.push(read()));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const [slot, expected] of [[.25, [12, .6, .7]], [.5, [-8, 0, .3]], [.25, [12, .6, .7]],
        [.75, [12, .6, .7]], [1, [12, .6, .7]], [0, [3, 0, .7]]] as const) {
        sound.tune("choose", { value: slot });
        sound.tick(.01);
        sound.tick(.01);
        expect(read()).toEqual(expected);
        expect(sound.read("second", "pitch")).toBe(17);
      }
      expect(errors.join(" ")).toMatch(/different instrument.*missing preset/);
      for (let i = 0; i < rules.length; i++) runRuleByHand({ home: "experience" }, i);
      expect(heard).toEqual([[12, .6, .7], [-8, 0, .3], [12, .6, .7], [3, 0, .7]]);
      expect(sound.read("second", "pitch")).toBe(17);
    } finally {
      error.mockRestore();
      stop();
      logic.dispose();
      sound.dispose();
    }
  });
  it("runs the installed book's oscillator and removes its factory on uninstall", () => {
    const render = () => {
      const graph = applySound({ modules: { osc: { module: "portableOsc" } }, links: [] }, mockAudio());
      graph.tick(.1);
      const value = graph.live.get("osc")?.values.out;
      graph.dispose();
      return value;
    };
    const install = (owner: string, output: number) => installPlugin(owner, { register(api) {
      api.registerSoundModule("portableOsc", {
        description: "Test oscillator", interface: { out: { signal: "control", direction: "out" } },
      }, ({ live }) => ({ tick() { live.values.out = output; }, dispose() {} }));
    } });
    try {
      install("testOsc", -.875);
      expect(render()).toBe(-.875);
      expect(() => install("otherSource", .4)).toThrow("already registered");
      expect(render()).toBe(-.875);
      install("testOsc", .3125);
      expect(render()).toBe(.3125);
    } finally {
      uninstallPlugin("testOsc");
    }
    expect(render()).toBeUndefined();
  });

  it("reads optional display telemetry without adding a sound port or replacing ordinary controls", () => {
    installPlugin("readDisplay", { register(api) {
      api.registerSoundModule("displayTest", {
        description: "Read-only display", interface: { gain: { signal: "control", default: .75 } },
      }, () => ({ read: name => name === "cursor" || name === "gain" ? .25 : undefined, dispose() {} }));
    } });
    const graph = applySound({ modules: { example: { module: "displayTest" } }, links: [] }, mockAudio());
    try {
      expect(graph.read("example", "cursor")).toBe(.25);
      expect(graph.read("example", "gain")).toBe(.75);
      expect(graph.read("example", "missing")).toBeUndefined();
      expect(graph.live.get("example")?.values).not.toHaveProperty("cursor");
    } finally {
      graph.dispose();
      uninstallPlugin("readDisplay");
    }
  });

  it.each(["graph", "placed"])("reads modulated Stick coordinates for a %s module, including a held zero", kind => {
    const placed = kind === "placed";
    const at = placed ? "target/0" : "joystick";
    const stick: SoundModuleData = { module: "stick", values: { x: .5, y: -.25 } };
    const graph = applySound({
      modules: { lfo: { module: "lfo", values: { amp: 0, offset: -.5 } }, ...(!placed ? { [at]: stick } : {}) },
      links: [{ from: { at: "lfo", item: "out" }, to: { at, item: "x" }, depth: 1 }],
    }, { ...mockAudio(), page: placed, nodes: placed ? new Map([[at, stick]]) : undefined });
    try {
      graph.tick(.01);
      graph.tick(.01);
      expect(graph.read(at, "x")).toBe(0);
      expect(graph.read(at, "y")).toBe(-.25);
      expect(graph.base(at, "x")).toBe(.5);

      graph.hold();
      graph.tune("lfo", { offset: .25 });
      graph.tick(.01);
      expect(graph.read(at, "x")).toBe(0);
      graph.resume();
      graph.tick(.01);
      graph.tick(.01);
      expect(graph.read(at, "x")).toBe(.75);
      expect(graph.read(at, "outX")).toBe(.75);
    } finally { graph.dispose(); }
    expect(graph.read(at, "x")).toBeUndefined();
  });

  it("sums, clamps and limits one-input controls", () => {
    expect(inletValue({ signal: "control", min: -1, max: 1 }, .5, [.2, .4])).toBe(1);
    expect(inletValue({ signal: "control", accepts: "one" }, .4, [.1, .3])).toBe(.5);
    expect(lfoWave("sine", .25, 0)).toBe(1);
    expect(lfoWave("square", .75, 0)).toBe(-1);
    expect(lfoWave("saw", .25, 0)).toBe(-.5);
    expect(lfoWave("random", 0, .12)).toBe(.12);
  });

  it("reads a waveform and peak from an audio port on demand", () => {
    const audio = mockAudio();
    const graph = applySound({modules:{amp:{module:"vca"}},links:[]}, audio);
    const frame = new Float32Array(256);
    audio.signal(-0.75);
    expect(graph.read("amp", "out", frame)).toBe(0.75);
    expect(frame[32]).toBe(-0.75);
    graph.dispose();
  });

  it("ducks a sampler and releases it when the voice quiets", () => {
    const audio = mockAudio();
    const sound = applySound({
      modules: { voice: { module: "follower" }, duck: { module: "vca" } },
      links: [{ from: { at: "voice", item: "out" }, to: { at: "duck", item: "gain" }, depth: -.8 }],
    }, audio);
    audio.signal(.25);
    for (let i = 0; i < 20; i++) sound.tick(.01);
    expect(sound.live.get("duck")?.values.gain).toBeCloseTo(.2);
    audio.signal(0);
    for (let i = 0; i < 50; i++) sound.tick(.01);
    expect(sound.live.get("duck")?.values.gain).toBeGreaterThan(.95);
    sound.dispose();
    expect(sound.live.size).toBe(0);
  });

  it.each([
    ["linear", .2], ["ease-in", .04], ["ease-out", .36],
  ] as const)("preserves zero and the positive LFO half-cycle at sampler Start with %s", (curve, expected) => {
    const graph = applySound({
      modules: { lfo: { module: "lfo", values: { amp: 0, offset: 0 } }, claw: { module: "sampler" } },
      links: [{ from: { at: "lfo", item: "out" }, to: { at: "claw", item: "start" }, depth: 1, curve }],
    }, mockAudio());
    try {
      for (const [source, start] of [[0, 0], [.2, expected], [-.2, 0]]) {
        graph.tune("lfo", { offset: source });
        graph.tick(.01);
        graph.tick(.01);
        expect(graph.read("claw", "start")).toBeCloseTo(start);
      }
    } finally { graph.dispose(); }
  });
  it("eases either polarity around rest and keeps an explicit range anchored at its endpoints", () => {
    const source = { signal: "control", min: -2, max: 1 } as const;
    const target = { signal: "control", min: 0, max: 1 } as const;
    const wire = { from: { at: "cross", item: "out" }, to: { at: "claw", item: "start" }, curve: "ease-in" } as const;
    const signed = controlMapping(wire, source, target, false);
    expect([signed(-2), signed(-1), signed(0), signed(.5), signed(1)]).toEqual([-2, -.5, 0, .25, 1]);
    const ranged = controlMapping({ ...wire, range: [1, 0], depth: .5 }, source, target, false);
    expect([ranged(-2), ranged(-.5), ranged(1)]).toEqual([.5, .375, 0]);
  });
  it("resumes following frequency when the editor removes the rate override", () => {
    const graph = applySound({ modules: { oscillator: { module: "lfo", values: { freq: 2, rate: 3 } } }, links: [] }, mockAudio());
    try {
      graph.tick(.01);
      expect(graph.read("oscillator", "rate")).toBe(3);
      graph.tune("oscillator", { freq: 2 }, ["rate"]);
      graph.tick(.01);
      expect(graph.read("oscillator", "rate")).toBe(2);
      graph.tune("oscillator", { freq: 1 });
      graph.tick(.01);
      expect(graph.read("oscillator", "rate")).toBe(1);
    } finally { graph.dispose(); }
  });

  it("maps one macro through a compound to a gain and a numeric plugin hook", () => {
    const audio = mockAudio(), update = vi.fn();
    const graph = applySound({
      modules:{dial:{module:"macro",values:{value:.5}},duck:{module:"vca",values:{gain:0}}},
      compounds:{mix:{members:["dial"],interface:{level:{at:"dial",item:"out"}}}},
      links:[
        {from:{at:"mix",item:"level"},to:{at:"duck",item:"gain"},range:[0,1],curve:"ease-in"},
        {from:{at:"mix",item:"level"},to:{at:"target@params",item:"spin.speed"},range:[0,100]},
      ],
    },{...audio,parameters:new Map([["target@params",{items:{"spin.speed":{signal:"control",min:0,max:100,default:0}, independent:{signal:"control",default:3,min:0,max:8}},update}]])});
    graph.tick(.01); graph.tick(.01);
    expect(graph.live.get("duck")?.values.gain).toBe(.25);
    expect(update).toHaveBeenLastCalledWith({"spin.speed":50});
    graph.dispose();
  });

  it("uses frequency as the base of an unpatched rate inlet", () => {
    const audio = mockAudio();
    const graph = applySound({modules:{osc:{module:"lfo",values:{freq:2}}},links:[]},audio);
    audio.advance(.125);
    graph.tick(.125);
    expect(graph.live.get("osc")?.values.out).toBeCloseTo(.6);
    expect(graph.live.get("osc")?.values.rate).toBe(2);
    graph.dispose();
  });

  it("holds phase and resumes the sample at its previous playhead", async () => {
    const audio = mockAudio();
    const sound = applySound({
      modules: { cross: { module: "lfo" }, claw: { module: "sampler", values: { sample: "/tide.wav" } } },
      links: [],
    }, { ...audio, page: true });
    await Promise.resolve();
    sound.fire("claw", "trigger");
    audio.advance(.25);
    sound.tick(.25);
    const before = sound.live.get("cross")?.values.out;
    sound.hold();
    audio.advance(.25);
    sound.tick(.25);
    sound.fire("claw", "trigger");
    expect(sound.live.get("cross")?.values.out).toBe(before);
    expect(audio.voices).toHaveLength(1);
    sound.resume();
    expect(audio.voices[1].start.mock.calls[0].slice(0, 2)).toEqual([.5, .25]);
    audio.advance(.25);
    sound.tick(.25);
    expect(sound.live.get("cross")?.values.out).not.toBe(before);
    sound.dispose();
    expect(audio.voices[1].stop).toHaveBeenCalled();
  });
});


it("reads stand-alone onset before ordinary delivery without replaying immediate taps", async () => {
  const audio = mockAudio();
  const notify = vi.fn();
  let wire: ScheduledSubscription;
  let immediate: () => void;
  const transport = new SoundTransport(audio.context, (_, covered) => {
    if (!covered.has(wire)) immediate();
    notify();
  });
  const graph = applySound({
    modules: { cue: { module: "sampler", values: { sample: "hit" } } },
    links: [{ from: { event: "beat" }, to: { at: "cue", item: "trigger" } }],
  }, {
    ...audio,
    listen(_event, fire, prepare, sounded) {
      immediate = fire;
      wire = { matches: () => true, prepare: event => prepare!(event.frame), sounded };
      return Object.assign(transport.subscribe(wire), { renderedFrame: () => transport.renderedFrame(wire) });
    },
  });
  try {
    await Promise.resolve();
    transport.enqueue({ ordinal: 1, event: "beat", frame: 1024 });
    transport.cancel(1);
    transport.enqueue({ ordinal: 2, event: "beat", frame: 3072 });
    expect(graph.read("cue", "trigger")).toBe(0);
    audio.advance(3200 / 48000);
    expect(graph.onset("cue", "trigger")).toBe(3072 / 48000);
    expect(graph.read("cue", "trigger")).toBeGreaterThan(0);
    expect(notify).not.toHaveBeenCalled();
    graph.fire("cue", "trigger");
    graph.fire("cue", "trigger");
    audio.advance(384 / 48000);
    transport.refill();
    expect(notify).toHaveBeenCalledOnce();
    expect(audio.voices).toHaveLength(4);
    expect(graph.onset("cue", "trigger")).toBe(3200 / 48000);
    expect(audio.voices.slice(1).map(voice => voice.start.mock.calls[0][0])).toEqual([3072 / 48000, 3200 / 48000, 3200 / 48000]);
  } finally {
    transport.dispose();
    graph.dispose();
  }
});

describe("sampler spatial routing", () => {
  const patch = {
    modules: {
      claw: { module: "sampler", values: { sample: "cue" } },
      duck: { module: "vca" },
    },
    links: [
      { from: { at: "claw", item: "out" }, to: { at: "duck", item: "in" } },
      { from: { at: "claw", item: "out" }, to: { at: "master", item: "in" } },
      { from: { at: "duck", item: "out" }, to: { at: "page", item: "in" } },
    ],
  };

  it("replaces the selected sampler's dry wires only and disposes its renderer at graph close", async () => {
    const audio = mockAudio();
    const output = audio.context.createGain();
    const dispose = vi.fn();
    const updatePoses = vi.fn();
    const createRenderer = vi.fn((context: AudioContext, tap: SpatialAudioTap) => {
      expect(context).toBe(audio.context);
      expect(tap.output).toMatchObject({ channelCount: 2, channelCountMode: "explicit", channelInterpretation: "discrete" });
      return { output, dispose, updatePoses };
    });
    const sample = async () => ({ ...await audio.sample(), numberOfChannels: 2 }) as AudioBuffer;
    const graph = applySound(patch, {
      ...audio, sample, page: true,
      spatialAudio: new Map([["claw", { createRenderer, readPoses: () => null }]]),
    });
    graph.fire("claw", "trigger");
    await sample(); // Let the pending decode and trigger run.
    expect(createRenderer).toHaveBeenCalledOnce();
    expect(updatePoses).toHaveBeenCalledOnce();
    expect(audio.voices).toHaveLength(1);
    expect(output.connect).toHaveBeenCalledTimes(2);
    expect(audio.panners[0].connect).not.toHaveBeenCalled();

    graph.dispose();
    expect(output.disconnect).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledOnce();
    graph.tick(0.1);
    graph.dispose();
    expect(updatePoses).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("keeps the ordinary outlet wires and ignores an abandoned decode after teardown", async () => {
    const audio = mockAudio();
    const ordinary = applySound(patch, { ...audio, page: true });
    expect(audio.panners[0].connect).toHaveBeenCalledTimes(2);
    ordinary.dispose();

    const createRenderer = vi.fn();
    let resolve!: (buffer: AudioBuffer) => void;
    const pending = new Promise<AudioBuffer>(ready => { resolve = ready; });
    const spatial = applySound(patch, {
      ...audio, sample: () => pending, page: true,
      spatialAudio: new Map([["claw", { createRenderer, readPoses: () => null }]]),
    });
    spatial.fire("claw", "trigger");
    spatial.dispose();
    resolve(await audio.sample());
    await pending;
    expect(createRenderer).not.toHaveBeenCalled();
    expect(audio.voices).toHaveLength(0);
  });
});

describe("the Spatial insert (#478)", () => {
  // The factory bundle's own source: it registers `spatial` and drives whatever host the graph hands it
  const host = () => {
    const renderers: { tap: SpatialAudioTap; output: AudioNode; dispose: ReturnType<typeof vi.fn>; updatePoses: ReturnType<typeof vi.fn> }[] = [];
    const node = () => ({ connect: vi.fn(), disconnect: vi.fn() }) as unknown as AudioNode;
    const widths: number[] = [];
    const spatialHost = vi.fn((_at: string) => ({
      createRenderer: (tap: SpatialAudioTap) => {
        const renderer = { tap, output: node(), dispose: vi.fn(), updatePoses: vi.fn() };
        renderers.push(renderer);
        return renderer;
      },
      setWidthMetres: (width: number) => widths.push(width),
      readPoses: () => null,
    }));
    return { renderers, widths, spatialHost };
  };
  const place = (from: string) => ({
    modules: {
      claw: { module: "sampler", values: { sample: "cue" } },
      tone: { module: "vca" },
      room: { module: "bus" },
    },
    links: [
      { from: { at: from, item: "out" }, to: { at: "screen/2.0", item: "in" } },
      { from: { at: "screen/2.0", item: "out" }, to: { at: "room", item: "in" } },
      { from: { at: "room", item: "out" }, to: { at: "master", item: "in" } },
    ],
  });
  const nodes = new Map([["screen/2.0", { module: "spatial", values: { width: .3 } }]]);
  const install = () => installPlugin("spatial", { register: spatialPlugin });

  it("takes a sampler's channel-preserving tap instead of its panned output, keeps stereo for the renderer and tears down", async () => {
    install();
    try {
      const audio = mockAudio();
      const { renderers, widths, spatialHost } = host();
      const sample = async () => ({ ...await audio.sample(), numberOfChannels: 2 }) as AudioBuffer;
      const graph = applySound(place("claw"), { ...audio, sample, page: true, nodes, spatialHost });
      expect(spatialHost).toHaveBeenCalledExactlyOnceWith("screen/2.0");
      expect(widths).toEqual([.3]);
      // its own input is one renderer (mono, one point source); the sampler adds its tap once decoded
      expect(renderers.map(r => r.tap.channelCount)).toEqual([1]);
      graph.fire("claw", "trigger");
      await sample();
      await sample();
      expect(renderers.map(r => r.tap.channelCount)).toEqual([1, 2]);
      // #438's request queue: the play queued before the decode starts after the tap was handed over – its voice feeds the tap
      expect(audio.voices).toHaveLength(1);
      expect(audio.voices[0].start).toHaveBeenCalled();
      expect(renderers[1].tap.output).toMatchObject({ channelCount: 2, channelInterpretation: "discrete" });
      // the sampler's panner (its ordinary output) is wired nowhere: the insert has the tap
      expect(audio.panners[0].connect).not.toHaveBeenCalled();
      graph.tick(.016);
      expect(renderers.every(r => r.updatePoses.mock.calls.length >= 2)).toBe(true);
      graph.dispose();
      expect(renderers.every(r => r.dispose.mock.calls.length === 1 && (r.output.disconnect as ReturnType<typeof vi.fn>).mock.calls.length)).toBe(true);
    } finally {
      uninstallPlugin("spatial");
    }
  });

  it("takes any other source as it is (one point source) and passes it dry off a scene node", () => {
    install();
    try {
      const audio = mockAudio();
      const { renderers, spatialHost } = host();
      const graph = applySound(place("tone"), { ...audio, page: true, nodes, spatialHost });
      expect(renderers.map(r => r.tap.channelCount)).toEqual([1]);
      const input = renderers[0].tap.output;
      expect(audio.gains.some(gain => gain.connect.mock.calls.some(([to]) => to === input))).toBe(true);
      graph.dispose();
      // in the scene's graph (no node, no host): a plain pass-through
      const loose = host();
      const dry = applySound({ modules: { spatial: { module: "spatial" } }, links: [] }, { ...mockAudio(), spatialHost: loose.spatialHost });
      expect(loose.spatialHost).not.toHaveBeenCalled();
      dry.dispose();
    } finally {
      uninstallPlugin("spatial");
    }
  });
});

it("dispatches direct transport through the mounted provider and visit, including nested placed aliases", () => {
  const calls: string[] = [];
  const spec: ProviderSpec = {
    description: "Direct transport proof", interface: { start: { signal: "event" }, end: { signal: "event" } },
    transport: { play: "start", stop: "end" },
  };
  installPlugin("transportProof", { register(api) {
    api.registerSoundModule("transportProof", spec, ({ id }) => ({
      fire(item) { calls.push(id + "." + item); }, dispose() {},
    }));
  } });
  const placement = { module: "transportProof" };
  const compounds = {
    inner: { members: ["posterA/0.2"], interface: { onset: { at: "posterA/0.2", item: "start" } } },
    outer: { members: ["inner"], interface: { go: { at: "inner", item: "onset" } } },
  };
  const compoundTransport = new Map([["outer", { play: "go", stop: "go" }]]);
  const scene = applySound({ modules: { bed: placement }, compounds, links: [] }, {
    ...mockAudio(), compoundTransport, nodes: new Map([["posterA/0.2", placement], ["posterB/0.2", placement]]),
  });
  const experience = applySound({ modules: { bed: placement }, links: [] }, mockAudio());
  const bus = new DirectSoundTransport();
  const visits = new ReaderVisits();
  visits.enter("A");
  const book = bus.mountExperience(experience);
  const visit = bus.mountScene(scene, visits);
  let registered = true;
  const call = visit.bind(() => registered);
  try {
    expect(transportInlet({ compounds, compoundTransport, provider: at => at === "posterA/0.2" ? spec : undefined },
      "outer", "play", "scene:outer")).toEqual({ at: "posterA/0.2", item: "start" });
    call("play", "scene:outer");
    call("stop", "posterB/0.2");
    call("play", "experience:bed");
    expect(scene.live.get("bed")!.fired).toEqual({});
    expect(() => call("stop", "scene:outer")).toThrow(/stop scene:outer.*posterA.*start/);
    expect(() => call("play", "posterC")).toThrow(/posterC/);
    expect(() => call("play", "wrong:bed")).toThrow(/invalid sound address/);
    registered = false;
    expect(() => call("play", "experience:bed")).toThrow(/retired caller/);
    registered = true;
    const next = bus.mountScene(scene, visits);
    visit.retire();
    expect(() => call("play", "experience:bed")).toThrow(/retired caller/);
    next.bind(() => true)("play", "bed");
    expect(calls).toEqual(["posterA/0.2.start", "posterB/0.2.end", "bed.start", "bed.start"]);
    next.retire();
  } finally {
    visits.dispose();
    book.retire();
    scene.dispose();
    experience.dispose();
    uninstallPlugin("transportProof");
  }
});

it("refuses invalid provider capabilities and broken aliases during author validation", () => {
  const spec: ProviderSpec = {
    description: "Test provider", interface: {
      start: { signal: "event" }, output: { signal: "event", direction: "out" }, rate: { signal: "control" },
    },
  };
  const ports = { provider: (at: string) => at === "leaf" ? spec : undefined };
  for (const item of [undefined, "missing", "output", "rate"]) {
    spec.transport = item ? { play: item } : {};
    expect(() => transportInlet(ports, "leaf", "play", "scene:leaf")).toThrow(/play scene:leaf/);
  }
  spec.transport = { play: "start" };
  const compoundTransport = new Map([["loop", { play: "go" }]]);
  for (const [members, target] of [[["loop"], "loop"], [[], "leaf"]] as const) {
    const compounds = { loop: { members: [...members], interface: { go: { at: target, item: "go" } } } };
    expect(() => transportInlet({ ...ports, compoundTransport, compounds }, "loop", "play", "scene:loop"))
      .toThrow(/invalid compound alias/);
  }
});

it("runs a candidate scene rule and mounted component through the same active graph", () => {
  const visits = new ReaderVisits();
  const calls: string[] = [];
  const spec: ProviderSpec = {
    description: "One-shot", transport: { play: "strike" }, interface: { strike: { signal: "event" } },
  };
  let destination = "scene:first";
  let componentSound: ReturnType<typeof scopedSound> | undefined;
  installPlugin("consumerProof", { register(api) {
    api.registerSoundModule("candidateBell", spec, ({ id }) => ({ fire(item) { calls.push(id + "." + item); }, dispose() {} }));
    api.registerSoundModule("legacyBell", { description: "Legacy", interface: spec.interface },
      () => ({ fire() { calls.push("legacy"); }, dispose() {} }));
    api.registerComponent("bellPlayer", { description: "Fixture callback", params: {} }, context => {
      componentSound = (context as typeof context & { sound: ReturnType<typeof scopedSound> }).sound;
      return { onTap() { componentSound!.play(destination); } };
    });
  } });
  visits.enter("A");
  const graph = applySound({ modules: { first: { module: "candidateBell" }, second: { module: "candidateBell" },
    old: { module: "legacyBell" } }, links: [] }, mockAudio());
  const owner = new DirectSoundTransport().mountScene(graph, visits);
  const object = new Group();
  const parts = applyComponents({ object, placed: object, children: [], target: {
    id: "poster", entryId: "entry", sceneId: "A", imageSrc: "",
  }, node: { type: "group", assets: [], components: [{ type: "bellPlayer" }] } }, owner).parts;
  const node = vi.fn(() => ({}));
  const logic = applyLogic([{ on: "audition", when: null, do: [{ action: "sound", op: "play", address: "scene:first" }] }],
    { home: "scene", sceneId: "A", node, sound: scopedSound(owner.bind(() => true)) });
  const events = runtimeApi("fixture").events;
  const unexpected = vi.fn();
  const off = events.on("strike", unexpected);
  const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    events.emit("audition");
    expect(calls).toEqual(["first.strike"]);
    parts[0].onTap?.();
    expect(calls).toEqual(["first.strike", "first.strike"]);
    expect(node).not.toHaveBeenCalled();
    expect(unexpected).not.toHaveBeenCalled();
    destination = "scene:old";
    expect(() => parts[0].onTap?.()).toThrow(/play scene:old: no declared play inlet/);
    expect(() => componentSound!.stop("scene:first")).toThrow(/no declared stop inlet/);
    logic.tune([{ on: "audition", when: null, do: [{ action: "sound", op: "play", address: destination }] }]);
    events.emit("audition");
    expect(String(diagnostic.mock.lastCall?.[1])).toContain("play scene:old");
    visits.enter("B");
    visits.enter("A");
    destination = "scene:first";
    expect(() => parts[0].onTap?.()).toThrow(/retired caller/);
    events.emit("audition");
    expect(String(diagnostic.mock.lastCall?.[1])).toContain("retired caller");
    expect(calls).toHaveLength(2);
    expect(graph.live.get("second")!.fired).toEqual({});
  } finally {
    diagnostic.mockRestore(); off(); logic.dispose(); parts.forEach(part => part.dispose?.());
    owner.retire(); visits.dispose(); graph.dispose(); uninstallPlugin("consumerProof");
  }
});
