import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Object3D, Vector3 } from "three";
import type { SoundData, SoundPore } from "@shared/types/sound";
import { SIGNAL_STYLES } from "../../utils/signal-styles";
import { SoundTransport } from "../../audio/transport";
import { soundHoses } from "../sound-hoses";
import type { SoundNode } from "../sound-nodes";
import type { SoundReadout } from "../sound-pulses";

// Three modules on one page: an LFO whose out pore feeds the sampler's pitch pore (a hose), a sampler with a trigger pore,
// and an oscillator without pores (its pulse sits on its node).
const node = (address: string, module: string, pores: SoundPore[]): SoundNode =>
  ({ address, target: "p", path: address.split("/")[1], data: {}, module: { type: "sound", module }, pores }) as unknown as SoundNode;
const nodes = [
  node("p/0", "lfo", [{ item: "out", point: [0, 0, 0], radius: .05 }]),
  node("p/1", "sampler", [{ item: "pitch", point: [0, 0, 0], radius: .05 }, { item: "trigger", point: [0, .2, 0], radius: .05 }]),
  node("p/2", "osc", []),
];
const data: SoundData = { modules: {}, links: [{ from: { at: "p/0", item: "out" }, to: { at: "p/1", item: "pitch" } }] };

function stage(reducedMotion = false) {
  const scene = new Group();
  const objects = new Map<string, Object3D>();
  nodes.forEach((n, i) => {
    const object = new Group();
    object.position.set(i, 0, 0);
    object.add(new Mesh(new BoxGeometry(.2, .2, .2), new MeshBasicMaterial()));
    scene.add(object);
    objects.set(n.address, object);
  });
  scene.updateMatrixWorld(true);
  const onsets = new Map<string, number>();
  const sound: SoundReadout = { live: new Map(), onset: (at, item) => onsets.get(at + "." + item) };
  const hoses = soundHoses(scene, nodes, data, { reducedMotion });
  const frame = (now: number, dt = 1 / 60) => hoses.update(n => objects.get(n.address), sound, dt, now);
  const rings = () => scene.children.filter((c): c is Mesh => c.name === "Sound pulse" && c.visible);
  const flash = scene.getObjectByName("Sound hose")!.getObjectByName("Sound hose pulse")! as Mesh;
  const shell = (scene.getObjectByName("Sound hose")!.children[0] as Mesh).material as MeshBasicMaterial;
  return { scene, hoses, onsets, sound, frame, rings, flash, shell };
}

describe("a pulse when a sound module fires (#385)", () => {
  it("shows one ring on the fired item's pore at the audio onset, in the event colour, growing and fading out", () => {
    const { onsets, frame, rings, hoses } = stage();
    frame(.5);
    expect(rings()).toHaveLength(0);
    // A trigger scheduled for 1.0 s: fired carries the onset ahead of time – nothing until the audio reaches it
    onsets.set("p/1.trigger", 1);
    frame(.99);
    expect(rings()).toHaveLength(0);
    frame(1.02);
    expect(rings()).toHaveLength(1);
    expect(hoses.pulses.active).toBe(1);
    const [ring] = rings();
    expect(ring.position.toArray().map(v => +v.toFixed(3))).toEqual([1, .2, 0]);
    const material = ring.material as MeshBasicMaterial;
    expect("#" + material.color.getHexString()).toBe(SIGNAL_STYLES.event.night);
    const early = { scale: ring.scale.x, opacity: material.opacity };
    frame(1.2);
    expect(ring.scale.x).toBeGreaterThan(early.scale);
    expect(material.opacity).toBeLessThan(early.opacity);
    frame(1.31);
    expect(rings()).toHaveLength(0);
  });

  it("puts a module without pores on its node, and lights the hose of a firing source along its length", () => {
    const { onsets, frame, rings, flash } = stage();
    onsets.set("p/2.trigger", 1);
    frame(1.05);
    expect(rings().map(r => r.position.toArray().map(v => +v.toFixed(3)))).toEqual([[2, 0, 0]]);
    expect(flash.visible).toBe(false);
    onsets.set("p/0.retrigger", 2);
    frame(2.03);
    expect(flash.visible).toBe(true);
    const first = flash.position.z;
    frame(2.2);
    expect(flash.position.z).toBeGreaterThan(first);
    frame(2.31);
    expect(flash.visible).toBe(false);
  });

  it("draws nothing while idle or while the clock is held", () => {
    const { scene, onsets, frame, rings, flash } = stage();
    const children = scene.children.length;
    for (let t = 0; t < 1; t += .1) frame(t);
    expect(rings()).toHaveLength(0);
    expect(flash.visible).toBe(false);
    onsets.set("p/1.trigger", 1);
    frame(1.05, 0);
    expect(rings()).toHaveLength(0);
    frame(1.06);
    expect(rings()).toHaveLength(1);
    expect(scene.children.length).toBe(children);
  });

  it("brightens in place under reduced motion: the ring keeps its size, no light travels, the hose brightens", () => {
    const { onsets, frame, rings, flash, shell } = stage(true);
    onsets.set("p/0.retrigger", 1);
    frame(1.02);
    const [ring] = rings();
    const size = ring.scale.x, opacity = (ring.material as MeshBasicMaterial).opacity;
    expect(flash.visible).toBe(false);
    expect(shell.opacity).toBeGreaterThan(.9);
    frame(1.2);
    expect(ring.scale.x).toBe(size);
    expect((ring.material as MeshBasicMaterial).opacity).toBeLessThan(opacity);
    expect(flash.visible).toBe(false);
    frame(1.4);
    expect(rings()).toHaveLength(0);
    expect(shell.opacity).toBeCloseTo(.66);
  });

  // The onset readback of the predictable transport (#450): a batch that plays pulses at its onset frame, a rejected
  // batch (#475) never reports one – so it never pulses.
  it("follows the transport's onset readback: an accepted batch pulses at its onset, a rejected one never", () => {
    const clock = { currentTime: 0, sampleRate: 48000 };
    const rejected = vi.fn();
    const transport = new SoundTransport(clock, vi.fn(), { guardFrames: 512, clock: () => 0, rejected });
    let ready = true;
    const wire = (decide: () => boolean) => ({
      matches: () => true, sounded: vi.fn(),
      prepare: vi.fn(() => decide() ? { cancel: vi.fn() } : undefined),
    });
    const a = wire(() => true), b = wire(() => ready);
    transport.subscribe(a); transport.subscribe(b);
    const { sound, frame, rings } = stage();
    sound.onset = (at, item) => {
      if (at !== "p/1" || item !== "trigger") return;
      // As the graph's onset(): the rendered readback before delivery, the sounded receipt after it
      const frames = [transport.renderedFrame(a), ...a.sounded.mock.calls.map(call => call[0] as number)].filter(f => f !== undefined);
      return frames.length ? Math.max(...frames) / clock.sampleRate : undefined;
    };
    const at = (frames: number) => { clock.currentTime = frames / clock.sampleRate; transport.refill(); frame(clock.currentTime); };
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 48000 });
      at(47000);
      expect(rings()).toHaveLength(0);
      at(48100);
      expect(rings()).toHaveLength(1);
      expect(rejected).not.toHaveBeenCalled();
      at(48000 + 48000 * .31);
      expect(rings()).toHaveLength(0);

      ready = false;
      transport.enqueue({ ordinal: 2, event: "beat", frame: 96000 });
      for (let f = 90000; f < 96000 + 48000 * .3; f += 800) { at(f); expect(rings()).toHaveLength(0); }
      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ ordinal: 2 }), "declined", undefined);
    } finally { transport.dispose(); }
  });

  it("lays the ring at the pore's world place when the model is scaled and moved", () => {
    const { scene, onsets, frame, rings } = stage();
    const sampler = scene.children[1];
    sampler.position.set(0, 1, 0);
    sampler.scale.setScalar(2);
    scene.updateMatrixWorld(true);
    onsets.set("p/1.trigger", 1);
    frame(1.01);
    expect(rings()[0].position.distanceTo(new Vector3(0, 1.4, 0))).toBeLessThan(1e-6);
  });
});
