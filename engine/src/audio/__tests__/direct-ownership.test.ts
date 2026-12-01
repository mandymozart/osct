import { expect, it, vi } from "vitest";
import type { EntityData } from "@shared/types/game-config";
import { ReaderVisits } from "../../scene/reader-visits";
import { installPlugin, registrationLifetime, uninstallPlugin, type PluginApi } from "../../scene/plugins";
import { DirectSoundTransport, scopedSound } from "../direct-transport";
import { witnessedAddress } from "../placed-sound-address";

it("rejects an old registration or visit even for an experience address, preserving the experience voice", () => {
  const visits = new ReaderVisits();
  const transport = new DirectSoundTransport();
  const voices = new Set<string>();
  const book = transport.mountExperience({ direct(at, op) { if (op === "play") voices.add(at); else voices.delete(at); } });
  const graph = { direct: vi.fn() };
  let registration!: PluginApi;
  const register = () => installPlugin("voiceProof", { register(api) {
    registration = api;
    expect(() => scopedSound().play("experience:bed")).toThrow(/no bound owner/);
  } });
  try {
    register();
    const live = registrationLifetime("voiceProof", registration);
    const bookApi = scopedSound(book.bind(live));
    visits.enter("A");
    const first = scopedSound(transport.mountScene(graph, visits).bind(live));
    bookApi.play("bed");
    first.play("scene:clip");
    visits.enter("B");
    visits.enter("A");
    for (const at of ["scene:clip", "experience:bed"]) expect(() => first.stop(at)).toThrow(/retired caller/);
    expect(voices.has("bed")).toBe(true);
    expect(graph.direct).toHaveBeenCalledTimes(1);
    const owner = transport.mountScene(graph, visits);
    const fresh = scopedSound(owner.bind(live));
    fresh.play("clip");
    expect(graph.direct).toHaveBeenCalledTimes(2);
    expect(() => installPlugin("voiceProof", { register() { throw Error("bad replacement"); } })).toThrow();
    expect(live()).toBe(true);
    register();
    expect(() => fresh.stop("experience:bed")).toThrow(/retired caller/);
    const replaced = scopedSound(owner.bind(registrationLifetime("voiceProof", registration)));
    replaced.stop("experience:bed");
    expect(voices.size).toBe(0);
    uninstallPlugin("voiceProof");
    expect(() => replaced.play("clip")).toThrow(/retired caller/);
  } finally {
    visits.dispose();
    book.retire();
    uninstallPlugin("voiceProof");
  }
});

it("resolves reordered identical siblings by ID inside their own placement, refusing missing or duplicated witnesses", () => {
  const node = (id: string): EntityData => ({ id, type: "group", assets: [], components: [{ type: "sound", module: "sampler" }] });
  const tree: EntityData = { id: "root", type: "group", assets: [], children: [node("one"), node("two")] };
  const placements = new Map([["posterA", tree], ["posterB", tree]]);
  expect(witnessedAddress(placements, "posterA", "one")).toBe("scene:posterA/0");
  tree.children!.reverse();
  expect(witnessedAddress(placements, "posterA", "one")).toBe("scene:posterA/1");
  expect(witnessedAddress(placements, "posterB", "one")).toBe("scene:posterB/1");
  tree.children![1] = node("replacement");
  expect(() => witnessedAddress(placements, "posterA", "one")).toThrow(/found 0/);
  tree.children!.push(node("two"));
  expect(() => witnessedAddress(placements, "posterA", "two")).toThrow(/found 2/);
});
