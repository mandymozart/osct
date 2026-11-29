import { expect, it, vi } from "vitest";
import { readRules, rulesData, rulesProblems } from "@shared/types/behaviour";
import { ReaderVisits, type SoundOwner } from "../reader-visits";
import { runtimeApi } from "../plugin-runtime";

vi.mock("../../content/game-config", () => ({
  getScene: () => ({ logic: { rules: [{ on: "soundCue", do: [{ sound: { play: "scene:bed" } }, { sound: { stop: "experience:bed" } }] }] } }),
  getExperience: () => ({ logic: { rules: [{ on: "bookCue", do: { sound: { play: "experience:bed" } } }] } }),
  getVariableTypes: () => new Map(), getTargets: () => [], getAssets: () => [], getPlugins: () => [], getPasses: () => [], getScenes: () => [],
}));

it("reads, writes and checks a rule's sound action (schema 7.0, #438)", () => {
  const raw = [{ on: "targetTapped", do: [{ sound: { play: "scene:posterA/0" } }, { sound: { stop: " experience:bed " } }] }];
  const rules = readRules(raw);
  expect(rules[0].do).toEqual([{ action: "sound", op: "play", address: "scene:posterA/0" }, { action: "sound", op: "stop", address: "experience:bed" }]);
  expect(rulesData(rules)[0].do).toEqual([{ sound: { play: "scene:posterA/0" } }, { sound: { stop: "experience:bed" } }]);
  expect(rulesProblems(raw, "logic.rules", "scene")).toEqual([]);
  for (const bad of [{ play: "bed" }, { pause: "scene:bed" }, { play: "scene:bed", stop: "scene:bed" }, "scene:bed"]) {
    expect(rulesProblems([{ on: "targetTapped", do: { sound: bad } }], "logic.rules", "scene").join()).toMatch(/\.sound:/);
  }
  expect(readRules([{ on: "tap", do: { sound: { play: "nowhere" } } }])[0].do).toEqual([]);
});

it("hands a rule's sound action to the bound owner with its caller's liveness, never deferred", () => {
  const visits = new ReaderVisits();
  const { events } = runtimeApi("ruleSoundProof");
  const calls: Array<[boolean, string, string, () => boolean]> = [];
  const owner: SoundOwner = (experience, op, address, live) => { calls.push([experience, op, address, live]); };
  const error = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    visits.enter("A");
    events.emit("soundCue");
    expect(calls).toEqual([]); // no owner bound: a diagnostic, not a deferred play
    const unbind = visits.bindSound(owner);
    events.emit("soundCue");
    events.emit("bookCue");
    expect(calls.map(([experience, op, address]) => [experience, op, address])).toEqual([
      [false, "play", "scene:bed"], [false, "stop", "experience:bed"], [true, "play", "experience:bed"],
    ]);
    expect(calls.every(([, , , live]) => live())).toBe(true);
    visits.enter("B");
    expect(calls.slice(0, 2).map(([, , , live]) => live())).toEqual([false, false]); // the scene rule's visit is over
    expect(calls[2][3]()).toBe(true); // the experience's rule lives across scenes
    unbind();
    events.emit("bookCue");
    expect(calls).toHaveLength(3);
    visits.dispose();
    expect(calls[2][3]()).toBe(false);
  } finally {
    error.mockRestore();
    visits.dispose();
  }
});
