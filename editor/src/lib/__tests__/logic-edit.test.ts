import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ scene: [] as unknown[][], logic: [] as unknown[][], variables: [] as unknown[][] }));
vi.mock("../api", async original => ({
  ...(await original<typeof import("../api")>()),
  putScene: vi.fn(async (...args: unknown[]) => { calls.scene.push(args); return { scene: args[2] }; }),
  putExperienceLogic: vi.fn(async (...args: unknown[]) => { calls.logic.push(args); return { logic: args[1] }; }),
  putExperienceVariables: vi.fn(async (...args: unknown[]) => { calls.variables.push(args); return { variables: null }; }),
}));

import type { Scene } from "@engine/types";
import type { SoundData } from "@shared/types/sound";
import { putScene } from "../api";
import { autosave } from "../autosave.svelte";
import { content } from "../content.svelte";
import { logicEdit, logicIssues } from "../logic-edit.svelte";
import { declarationProblems, parseDefault, renamed, retyped, variableRows, withDeclaration, withoutDeclaration } from "../variables-edit";

describe("the variables editor (#334 B7)", () => {
  it("lists the declared variables, then the inferred ones with where their type comes from", () => {
    const types = new Map([
      ["tries", { type: "integer" as const, scope: "stage" as const, default: 0, from: "experience.variables.tries" }],
      ["mood", { type: "string" as const, from: "scenes[0].logic.rules[0].do[0]" }],
    ]);
    expect(variableRows({ tries: { type: "integer", scope: "stage", default: 0 } }, types)).toEqual([
      { name: "tries", type: "integer", scope: "stage", default: 0, declared: true, from: "experience.variables.tries" },
      { name: "mood", type: "string", declared: false, from: "scenes[0].logic.rules[0].do[0]" },
    ]);
  });

  it("reads a default by the type and refuses one of another type", () => {
    expect(parseDefault("integer", "3")).toEqual({ value: 3 });
    expect(parseDefault("integer", "2.5")).toEqual({ problem: "a whole number – the variable is an integer" });
    expect(parseDefault("boolean", "yes")).toEqual({ problem: "true or false" });
    expect(parseDefault("string", "calm")).toEqual({ value: "calm" });
    expect(parseDefault("number", "")).toEqual({ value: undefined });
  });

  it("adds, renames, retypes and removes declarations, keeping their order", () => {
    let d = withDeclaration(null, "tries", { type: "integer", default: 2 });
    d = withDeclaration(d, "mood", { type: "string", scope: "experience" });
    expect(Object.keys(renamed(d, "tries", "turns"))).toEqual(["turns", "mood"]);
    expect(retyped(d.tries, "number")).toEqual({ type: "number", default: 2 });
    expect(retyped(d.tries, "boolean")).toEqual({ type: "boolean" });
    expect(withoutDeclaration(withoutDeclaration(d, "tries"), "mood")).toBeNull();
  });

  it("names what keeps a save off (B8): a bad name, a default of another type", () => {
    expect(declarationProblems({ tries: { type: "integer", default: 1 } })).toEqual([]);
    expect(declarationProblems({ "two words": { type: "integer" } })[0]).toMatch(/no variable name/);
    expect(declarationProblems({ tries: { type: "integer", default: "x" } } as never)).toEqual(['tries.default: "x" is no integer']);
  });
});

describe("saving a scene's and the experience's rules and the variables (#334)", () => {
  beforeEach(() => {
    calls.scene.length = 0;
    calls.logic.length = 0;
    calls.variables.length = 0;
    content.experienceId = "demo";
    content.experienceLogic = { rules: [], canvas: { notes: [{ id: "n", text: "keep me", x: 0, y: 0 }] } };
    content.experienceVariables = null;
    content.scenes = [{ id: "door", targets: [], entries: [] } as unknown as Scene];
    logicEdit.enter("reset");
    logicEdit.enter("demo");
    logicEdit.onsaved = vi.fn(async () => {});
  });

  it("the variables go out with PUT …/variables – none left removes the field", async () => {
    const onsaved = vi.fn(async () => {});
    logicEdit.onsaved = onsaved;
    logicEdit.setVariables({ tries: { type: "integer", default: 0 } });
    expect(logicEdit.declared()).toEqual({ tries: { type: "integer", default: 0 } });
    await autosave.flush();
    expect(calls.variables).toEqual([["demo", { tries: { type: "integer", default: 0 } }]]);
    expect(onsaved).toHaveBeenCalledWith("demo");
    // Saved: the store reads the draft again
    expect(logicEdit.variables).toBeUndefined();
    logicEdit.setVariables(null);
    await autosave.flush();
    expect(calls.variables[1]).toEqual(["demo", null]);
  });

  it("the experience's rules go out with PUT …/logic, keeping the draft's canvas", async () => {
    logicEdit.setExperience([{ on: "sceneChanged", when: "visits > 1", do: [{ action: "goto", address: "scene:end" }] }]);
    await autosave.flush();
    expect(calls.logic).toEqual([["demo", {
      rules: [{ on: "sceneChanged", when: "visits > 1", do: { goto: "scene:end" } }],
      canvas: { notes: [{ id: "n", text: "keep me", x: 0, y: 0 }] },
    }]]);
  });

  it("a scene's rules go out with PUT …/scenes/{sid} { logic } – an empty list without a canvas removes it", async () => {
    logicEdit.setScene("door", [{ on: "doorOpened", when: null, do: [{ action: "show", node: "target:door/hint" }] }]);
    expect(logicEdit.sceneRules("door")).toHaveLength(1);
    await autosave.flush();
    expect(calls.scene).toEqual([["demo", "door", { logic: { rules: [{ on: "doorOpened", do: { show: "target:door/hint" } }] } }]]);
    logicEdit.setScene("door", []);
    await autosave.flush();
    expect(calls.scene[1]).toEqual(["demo", "door", { logic: null }]);
  });

  it("rules that are not complete (a goto without its scene) are held, not sent", async () => {
    const incomplete = [{ on: "doorOpened", when: null, do: [{ action: "goto" as const, address: "" }] }];
    expect(logicIssues(incomplete, "scene")[0]).toMatch(/^rule 1 – do\.goto: expected an address/);
    logicEdit.setScene("door", incomplete);
    await autosave.flush();
    expect(calls.scene).toEqual([]);
    expect(autosave.status).toMatchObject({ state: "held" });
    logicEdit.setScene("door", []);
    await autosave.flush();
    expect(calls.scene).toHaveLength(1);
  });
  const sound = (gain: number): SoundData => ({ modules: { amp: { module: "vca", values: { gain } } }, links: [] });
  const canvas = { positions: { "sound:amp": { x: 64, y: 96 } } };

  it.each(["scene", "experience"] as const)("keeps a %s card's values and placement across a coalesced PUT without refreshing the stage", async home => {
    const scene = home === "scene" ? "door" : undefined;
    logicEdit.setSound(scene, sound(0.4));
    logicEdit.setCanvas(scene ? { doc: "scene", scene, canvas } : { doc: "experience", canvas });
    await autosave.flush();
    expect(logicEdit.onsaved).not.toHaveBeenCalled();
    const saved = scene ? content.scene(scene)?.logic : content.experienceLogic;
    expect(saved).toEqual({ rules: [], canvas, sound: sound(0.4) });
    expect(logicEdit.sound(scene)).toEqual(sound(0.4));
  });

  it("retains new settings when the previous PUT finishes and takes the final response as the baseline", async () => {
    let release!: () => void;
    vi.mocked(putScene).mockImplementationOnce(async (_id, scene, body) => {
      await new Promise<void>(done => { release = done; });
      return { scene: { id: scene, label: scene, surfaces: [], logic: body.logic! }, cleared: { entries: [], targets: [] } };
    });
    logicEdit.setSound("door", sound(0.2));
    const first = autosave.flush();
    await vi.waitFor(() => expect(release).toBeDefined());
    logicEdit.setSound("door", sound(0.7));
    logicEdit.setCanvas({ doc: "scene", scene: "door", canvas });
    release();
    await first;
    expect(logicEdit.sound("door")).toEqual(sound(0.7));
    await autosave.flush();
    expect(content.scene("door")?.logic).toEqual({ rules: [], canvas, sound: sound(0.7) });
    expect(logicEdit.onsaved).not.toHaveBeenCalled();
  });

  it("a placement after a rule edit preserves its rebuild, and an incomplete experience rule holds the whole document", async () => {
    logicEdit.setScene("door", [{ on: "doorOpened", when: null, do: [{ action: "show", node: "target:door/hint" }] }]);
    logicEdit.setCanvas({ doc: "scene", scene: "door", canvas });
    await autosave.flush();
    expect(logicEdit.onsaved).toHaveBeenCalledWith("demo", "door");
    logicEdit.setExperience([{ on: "", when: null, do: [] }]);
    logicEdit.setCanvas({ doc: "experience", canvas });
    await autosave.flush();
    expect(calls.logic).toHaveLength(0);
    expect(autosave.status.state).toBe("held");
    logicEdit.setExperience([]);
    await autosave.flush();
  });

  it("writes a queued edit to its original experience after navigation without changing the current experience", async () => {
    logicEdit.setSound("door", sound(0.3));
    logicEdit.enter("next");
    content.experienceId = "next";
    await autosave.flush();
    expect(calls.scene[0]).toMatchObject(["demo", "door", { logic: { sound: sound(0.3) } }]);
    expect(content.scene("door")?.logic).toBeUndefined();
    expect(logicEdit.onsaved).not.toHaveBeenCalled();
  });

});
