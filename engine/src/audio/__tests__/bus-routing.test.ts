import { describe, expect, it } from "vitest";
import { busAddress, resolveBusEligibility } from "../bus-routing";
import type { BusAddress, BusRoute, RoutingBus } from "../bus-routing";

const experience = { experienceId: "book" };
const scene = { ...experience, sceneId: "sound-lab" };
const keys = busAddress(scene, "bed");
const otherFeeder = busAddress(experience, "bed");
const fx = busAddress(experience, "fx");
const drums = busAddress(scene, "drums");
const kit = busAddress(scene, "kit");
const sibling = busAddress(experience, "sibling");
const master = busAddress(experience, "master");
const addresses = [keys, otherFeeder, fx, drums, kit, sibling, master];

const routes: readonly BusRoute[] = [
  { from: keys, to: fx },
  { from: otherFeeder, to: fx },
  { from: fx, to: master },
  { from: drums, to: kit },
  { from: kit, to: master },
  { from: sibling, to: master },
];

function busStates(solos: readonly BusAddress[], mutes: readonly BusAddress[]): RoutingBus[] {
  return addresses.map((address) => ({ address, solo: solos.includes(address), mute: mutes.includes(address) }));
}

function eligible(buses: readonly RoutingBus[], edges = routes): BusAddress[] {
  return [...resolveBusEligibility(buses, edges)].filter(([, heard]) => heard).map(([address]) => address);
}

describe("resolveBusEligibility", () => {
  it("defaults to eligible and applies explicit mute without changing authored state", () => {
    expect(eligible(addresses.map((address) => ({ address })))).toEqual(addresses);
    const buses = busStates([], [fx]);
    expect(eligible(buses)).toEqual([keys, otherFeeder, drums, kit, sibling, master]);
    expect(buses).toEqual(busStates([], [fx]));
  });

  it("keeps a soloed sender's return and excludes the return's other feeder and Master's siblings", () => {
    expect(eligible(busStates([keys], []))).toEqual([keys, fx, master]);
  });

  it("keeps the feeders of a soloed return or folder", () => {
    expect(eligible(busStates([fx], []))).toEqual([keys, otherFeeder, fx, master]);
    expect(eligible(busStates([kit], []))).toEqual([drums, kit, master]);
  });

  it("unions solo paths, honors mute at the feeder or return and restores eligibility when solos clear", () => {
    expect(eligible(busStates([keys, kit], []))).toEqual([keys, fx, drums, kit, master]);
    expect(eligible(busStates([fx, kit], [keys]))).toEqual([otherFeeder, fx, drums, kit, master]);
    expect(eligible(busStates([keys, kit], [fx]))).toEqual([keys, drums, kit, master]);
    expect(eligible(busStates([kit], [kit]))).toEqual([drums, master]);
    expect(eligible(busStates([], [fx]))).toEqual([keys, otherFeeder, drums, kit, sibling, master]);
  });

  it("recomputes after rerouting and terminates on cycles and duplicate routes", () => {
    const rerouted = routes.filter((route) => route.from !== keys);
    rerouted.push({ from: keys, to: kit }, { from: keys, to: kit }, { from: kit, to: keys });
    expect(eligible(busStates([keys], []))).toEqual([keys, fx, master]);
    expect(eligible(busStates([keys], []), rerouted)).toEqual([keys, drums, kit, master]);
  });

  it("hears a placement's inner bus on the path of the strip it feeds: solo that strip → heard, another → not (#435 × #430)", () => {
    const sum = busAddress(scene, "sama~sum");
    const reverb = busAddress(scene, "sama~reverb");
    const pad = busAddress(scene, "pad");
    const claw = busAddress(scene, "claw");
    const page = busAddress(scene, "page");
    const placement: RoutingBus[] = [{ address: sum, inner: true }, { address: reverb, inner: true }];
    const strips = (solo: BusAddress | null, mute: BusAddress[] = []): RoutingBus[] => [
      ...placement.map(bus => ({ ...bus, mute: mute.includes(bus.address) })),
      ...[pad, claw, page].map(address => ({ address, solo: address === solo, mute: mute.includes(address) })),
    ];
    const graph: BusRoute[] = [{ from: sum, to: reverb }, { from: reverb, to: pad }, { from: pad, to: page }, { from: claw, to: page }];
    const heard = (buses: RoutingBus[], edges = graph) => resolveBusEligibility(buses, edges);
    expect(heard(strips(pad)).get(sum)).toBe(true);
    expect(heard(strips(pad)).get(reverb)).toBe(true);
    // Another strip soloed: the strip it feeds is dimmed, so is the placement – the same rule as the Mix's
    expect(heard(strips(claw)).get(pad)).toBe(false);
    expect(heard(strips(claw)).get(sum)).toBe(false);
    expect(heard(strips(null)).get(sum)).toBe(true);
    // Its own mute still holds; a mute of the strip it feeds silences it with the strip
    expect(heard(strips(pad, [sum])).get(sum)).toBe(false);
    // Straight into the scene's bus (no strip of its own between): heard wherever the scene's bus is
    const direct: BusRoute[] = [{ from: sum, to: reverb }, { from: reverb, to: page }, { from: claw, to: page }];
    expect(heard(strips(claw), direct).get(sum)).toBe(true);
    // Feeding no strip at all (straight to Master, a module): heard like a direct source
    expect(heard(strips(claw), [{ from: sum, to: reverb }]).get(sum)).toBe(true);
    // An inner bus's own solo is not a solo of the Mix
    expect(heard([{ address: sum, inner: true, solo: true }, { address: claw }], []).get(claw)).toBe(true);
  });

  it("discards routes through unknown endpoints and leaves a retired address unresolved", () => {
    const replacement = busAddress(scene, "bed-2");
    const buses = busStates([fx], []).filter((bus) => bus.address !== keys);
    buses.push({ address: replacement });
    const result = resolveBusEligibility(buses, [...routes, { from: replacement, to: keys }]);
    expect(result.has(keys)).toBe(false);
    expect(result.get(otherFeeder)).toBe(true);
    expect(result.get(replacement)).toBe(false);
  });
});

it("keys bus identity by its authored experience and scene, independently of object identity or delimiters", () => {
  expect(busAddress({ experienceId: "book", sceneId: "sound-lab" }, "bed")).toBe(keys);
  expect(otherFeeder).not.toBe(keys);
  expect(busAddress({ experienceId: "another-book", sceneId: "sound-lab" }, "bed")).not.toBe(keys);
  expect(busAddress({ experienceId: "a:b", sceneId: "c" }, "d")).not.toBe(
    busAddress({ experienceId: "a", sceneId: "b:c" }, "d"),
  );
});
